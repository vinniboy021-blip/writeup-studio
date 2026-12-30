// SPDX-License-Identifier: MIT
'use client';
import { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ApiError, mutate, setCsrf, type User } from '../lib/api';
import { Button, Field, ErrorBox } from './ui';

const schema = z.object({
  email: z.email('Informe um email válido'),
  password: z.string().min(12, 'Use pelo menos 12 caracteres').max(128),
  name: z.string().max(120),
  invite_token: z.string().max(200),
  totp_code: z.string().max(32),
});

const FEED = [
  { tag: 'SOLVED', cat: 'Web', text: 'SQL Injection via Union — 500 pts' },
  { tag: 'UPLOAD', cat: 'EVD', text: 'Screenshot do servidor comprometido' },
  { tag: 'NOTE', cat: 'REC', text: 'CVE-2024-21413 confirmado no alvo' },
  { tag: 'SOLVED', cat: 'Pwn', text: 'Buffer overflow ret2libc — 400 pts' },
  { tag: 'REVIEW', cat: 'DOC', text: 'Writeup enviado para revisão da equipe' },
  { tag: 'UPLOAD', cat: 'EVD', text: 'Dump de memória · 2.1 MB · SHA-256 ok' },
  { tag: 'NOTE', cat: 'REC', text: 'Enum: portas 22 80 443 8080 abertas' },
  { tag: 'SOLVED', cat: 'Crypto', text: 'RSA weak prime factorization — 300 pts' },
  { tag: 'REVIEW', cat: 'DOC', text: 'Writeup aprovado · publicação pendente' },
  { tag: 'UPLOAD', cat: 'EVD', text: 'Captura de tráfego · pcap 890 KB' },
  { tag: 'SOLVED', cat: 'Forensics', text: 'Steganografia LSB em PNG — 200 pts' },
  { tag: 'NOTE', cat: 'REC', text: 'Flag formato ctf{...} confirmado em /flag' },
];

export function Auth({ onSession }: { onSession: (user: User) => void }) {
  const [register, setRegister] = useState(false),
    [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState<unknown>();
  const [feed, setFeed] = useState(FEED.slice(0, 5));

  useEffect(() => {
    let i = 4;
    const t = setInterval(() => {
      i = (i + 1) % FEED.length;
      setFeed(prev => [FEED[i], ...prev].slice(0, 6));
    }, 2400);
    return () => clearInterval(t);
  }, []);

  const {
    register: field,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '', name: '', invite_token: '', totp_code: '' },
  });

  const submit = handleSubmit(async values => {
    setError(undefined);
    try {
      const data = await mutate(
        '/auth/' + (register ? 'register' : 'login'),
        'POST',
        register
          ? {
              email: values.email,
              password: values.password,
              name: values.name,
              invite_token: values.invite_token.trim() || undefined,
            }
          : {
              email: values.email,
              password: values.password,
              ...(values.totp_code.trim() ? { totp_code: values.totp_code.trim() } : {}),
            },
      );
      setCsrf(data.csrf_token);
      onSession(data.user);
    } catch (e) {
      if (!register && e instanceof ApiError && e.detail?.error?.code === 'totp_required') {
        setNeedTotp(true);
        setError(undefined);
        return;
      }
      setError(e);
    }
  });

  return (
    <div className="auth-layout">
      {/* ── Painel esquerdo ── */}
      <aside className="auth-hero" aria-hidden="true">
        <div className="auth-hero-inner">
          <div className="auth-logo-row">
            <svg className="auth-logo-icon" width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <rect width="36" height="36" rx="9" fill="var(--accent)" fillOpacity=".15" />
              <path d="M9 13.5L18 8l9 5.5v9L18 28l-9-5.5v-9z" stroke="var(--accent)" strokeWidth="1.6" fill="none" />
              <path d="M18 8v20M9 13.5l9 5 9-5" stroke="var(--accent)" strokeWidth="1.6" />
              <circle cx="18" cy="18.5" r="2.5" fill="var(--accent)" />
            </svg>
            <span className="auth-logo-name">Writeup Studio</span>
          </div>

          <h1 className="auth-headline">
            Documente cada flag.
            <br />
            Prove cada passo.
          </h1>
          <p className="auth-subline">
            Organize competições, capture evidências e publique writeups com proveniência verificável.
          </p>

          <div className="auth-feed" aria-label="Atividade recente">
            {feed.map((entry, idx) => (
              <div
                key={idx}
                className={`auth-feed-row${idx === 0 ? ' auth-feed-new' : ''}`}
                style={{ opacity: Math.max(0.22, 1 - idx * 0.16) }}
              >
                <span className={`auth-feed-tag auth-tag-${entry.tag.toLowerCase()}`}>{entry.tag}</span>
                <span className="auth-feed-cat">{entry.cat}</span>
                <span className="auth-feed-text">{entry.text}</span>
              </div>
            ))}
          </div>

          <div className="auth-badges">
            <span>MIT · Open source</span>
            <span>Self hosted</span>
            <span>IA opcional</span>
          </div>
        </div>
      </aside>

      {/* ── Painel direito ── */}
      <div className="auth-panel">
        <form className="auth-form" onSubmit={submit} noValidate>
          <div className="auth-form-eyebrow">CTF WRITEUP STUDIO</div>
          <h2 className="auth-form-title">{register ? 'Criar conta' : 'Entrar'}</h2>

          {register && (
            <Field label="Nome">
              <input autoComplete="name" required placeholder="Seu nome" {...field('name')} />
            </Field>
          )}

          {register && (
            <Field label="Código de convite (se houver)">
              <input autoComplete="off" placeholder="Fornecido por um administrador" {...field('invite_token')} />
            </Field>
          )}

          <Field label="Email">
            <input type="email" autoComplete="email" placeholder="usuario@exemplo.com" {...field('email')} />
          </Field>
          {errors.email && (
            <p role="alert" className="auth-field-error">
              {errors.email.message}
            </p>
          )}

          <Field label="Senha">
            <input
              type="password"
              autoComplete={register ? 'new-password' : 'current-password'}
              placeholder={register ? 'Mínimo 12 caracteres' : '••••••••••••'}
              {...field('password')}
            />
          </Field>
          {errors.password && (
            <p role="alert" className="auth-field-error">
              {errors.password.message}
            </p>
          )}

          {needTotp && !register && (
            <Field label="Código de verificação (ou código de recuperação)">
              <input
                autoComplete="one-time-code"
                inputMode="numeric"
                autoFocus
                placeholder="000000"
                {...field('totp_code')}
              />
            </Field>
          )}

          <ErrorBox error={error} />

          <Button variant="primary" disabled={isSubmitting}>
            {isSubmitting ? 'Aguarde…' : register ? 'Criar conta' : 'Entrar'}
          </Button>

          <button type="button" className="auth-switch" onClick={() => setRegister(!register)}>
            {register ? 'Já tenho uma conta' : 'Criar uma conta'}
          </button>
        </form>
      </div>
    </div>
  );
}
