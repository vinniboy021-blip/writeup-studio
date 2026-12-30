// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminInvites, SettingsWorkspace } from './settings';
import { Teams } from './teams';
import { Auth } from './auth';
import { setCsrf } from '../lib/api';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, page_size: 20 });
const user = { id: 'u1', email: 'a@example.org', name: 'Ana', is_admin: true };
let calls: [string, RequestInit | undefined][];
function mount(node: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {node}
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  setCsrf('csrf-test');
  calls = [];
  vi.stubGlobal('confirm', () => true);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, options?: RequestInit) => {
      const url = String(input);
      calls.push([url, options]);
      if (url.startsWith('/api/v1/auth/admin/invites') && options?.method === 'POST')
        return json({ id: 'i1', token: 'TOKEN-ABC-123', email: null, expires_at: '2027-01-01T00:00:00Z' }, 201);
      if (url.startsWith('/api/v1/auth/admin/invites'))
        return json(page([{ id: 'i1', email: null, expires_at: '2999-01-01T00:00:00Z', accepted_at: null }]));
      if (url === '/api/v1/auth/sessions' && options?.method === 'DELETE')
        return json({ ok: true, kept_session_id: 's1' });
      if (url.startsWith('/api/v1/auth/sessions'))
        return json(
          page([
            {
              id: 's1',
              user_agent: 'x',
              created_at: '2026-01-01T00:00:00Z',
              expires_at: '2026-01-02T00:00:00Z',
              current: true,
            },
          ]),
        );
      if (url.startsWith('/api/v1/teams/invites/preview'))
        return json({
          team_id: 't1',
          team_name: 'Red Team',
          role: 'editor',
          expires_at: '2027-01-01T00:00:00Z',
          email: 'a@example.org',
        });
      if (url.startsWith('/api/v1/auth/register') || url.startsWith('/api/v1/auth/login'))
        return json({ user, csrf_token: 'c' });
      return json(page([]));
    }),
  );
});
describe('convites e sessões', () => {
  it('admin gera convite e mostra o código uma vez', async () => {
    mount(<AdminInvites />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Gerar convite' }));
    expect(await screen.findByDisplayValue('TOKEN-ABC-123')).toBeInTheDocument();
    const post = calls.find(([url, o]) => url === '/api/v1/auth/admin/invites' && o?.method === 'POST')!;
    expect(JSON.parse(String(post[1]?.body))).toEqual({ email: null, expires_hours: 48 });
    expect(new Headers(post[1]?.headers).get('X-CSRF-Token')).toBe('csrf-test');
  });
  it('encerra todas as outras sessões', async () => {
    mount(<SettingsWorkspace user={user} />);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Encerrar todas as outras sessões' }));
    await waitFor(() =>
      expect(calls.some(([url, o]) => url === '/api/v1/auth/sessions' && o?.method === 'DELETE')).toBe(true),
    );
  });
  it('pré-visualiza convite de equipe antes de aceitar', async () => {
    mount(<Teams user={user} />);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Token do convite recebido'), 'x'.repeat(24));
    await u.click(screen.getByRole('button', { name: 'Pré-visualizar' }));
    expect(await screen.findByText('Red Team')).toBeInTheDocument();
    expect(calls.some(([url]) => url.startsWith('/api/v1/teams/invites/preview?token='))).toBe(true);
    expect(calls.some(([url]) => url === '/api/v1/teams/invites/accept')).toBe(false);
  });
  it('registro envia o código de convite', async () => {
    mount(<Auth onSession={() => {}} />);
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Criar uma conta' }));
    await u.type(screen.getByLabelText('Nome'), 'Ana');
    await u.type(screen.getByLabelText('Email'), 'ana@example.org');
    await u.type(screen.getByLabelText('Senha'), 'Strong-password-123!');
    await u.type(screen.getByLabelText('Código de convite (se houver)'), '  INV-1  ');
    await u.click(screen.getByRole('button', { name: 'Criar conta' }));
    await waitFor(() => expect(calls.some(([url]) => url === '/api/v1/auth/register')).toBe(true));
    const post = calls.find(([url]) => url === '/api/v1/auth/register')!;
    expect(JSON.parse(String(post[1]?.body)).invite_token).toBe('INV-1');
    expect(Object.keys(JSON.parse(String(post[1]?.body))).sort()).toEqual([
      'email',
      'invite_token',
      'name',
      'password',
    ]);
  });
});

describe('autenticação em duas etapas', () => {
  it('login pede o código quando o servidor exige e reenvia com ele', async () => {
    let attempts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, options?: RequestInit) => {
        calls.push([String(input), options]);
        if (String(input) === '/api/v1/auth/login') {
          attempts++;
          const body = JSON.parse(String(options?.body));
          return body.totp_code
            ? json({ user, csrf_token: 'c' })
            : json({ error: { code: 'totp_required', message: 'Informe o código' } }, 401);
        }
        return json(page([]));
      }),
    );
    mount(<Auth onSession={() => {}} />);
    const u = userEvent.setup();
    await u.type(screen.getByLabelText('Email'), 'ana@example.org');
    await u.type(screen.getByLabelText('Senha'), 'Strong-password-123!');
    await u.click(screen.getByRole('button', { name: 'Entrar' }));
    const field = await screen.findByLabelText(/Código de verificação/);
    await u.type(field, '123456');
    await u.click(screen.getByRole('button', { name: 'Entrar' }));
    await waitFor(() => expect(attempts).toBe(2));
    const last = calls.filter(([url]) => url === '/api/v1/auth/login').pop()!;
    expect(JSON.parse(String(last[1]?.body)).totp_code).toBe('123456');
  });
  it('ativa 2FA e mostra os códigos de recuperação uma vez', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = String(input);
        if (url.endsWith('/2fa/setup'))
          return json({ secret: 'ABCDEF', otpauth_uri: 'otpauth://totp/x?secret=ABCDEF' });
        if (url.endsWith('/2fa/enable'))
          return json({ enabled: true, recovery_codes: ['aaaa-bbbb-cccc', 'dddd-eeee-ffff'] });
        return json(page([]));
      }),
    );
    mount(<SettingsWorkspace user={user} />);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Senha'), 'Strong-password-123!');
    await u.click(screen.getByRole('button', { name: 'Configurar' }));
    await u.type(await screen.findByLabelText('Código de 6 dígitos'), '123456');
    await u.click(screen.getByRole('button', { name: 'Ativar' }));
    expect(await screen.findByText(/aaaa-bbbb-cccc/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Desativar' })).toBeInTheDocument();
  });
});
