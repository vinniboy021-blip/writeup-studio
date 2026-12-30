// SPDX-License-Identifier: MIT
'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { date, items, mutate, setCsrf, type Row, type User } from '../lib/api';
import { Button, ErrorBox, Field, Loading, Modal, Pager, Table, useData } from './ui';
export function SettingsWorkspace({ user }: { user: User }) {
  const data = useData('/auth/sessions'),
    audit = useData('/audit?page_size=15');
  const [current, setCurrent] = useState(''),
    [password, setPassword] = useState(''),
    [error, setError] = useState<unknown>(),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const client = useQueryClient();
  async function change(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await mutate('/auth/password', 'POST', { current_password: current, new_password: password });
      setCsrf(result.csrf_token);
      setPassword('');
      setCurrent('');
      setNotice('Senha alterada. Outras sessões foram revogadas.');
      await client.invalidateQueries();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <TwoFactor initial={Boolean(user.totp_enabled)} />
      <article className="panel">
        <h2>Conta</h2>
        <p>
          {user.name} · {user.email}
        </p>
        <p className="muted">O tema pode ser alternado no menu lateral. Atalho Ctrl K abre a pesquisa.</p>
        <form className="form-grid" onSubmit={change}>
          <Field label="Senha atual">
            <input
              type="password"
              autoComplete="current-password"
              required
              value={current}
              onChange={e => setCurrent(e.target.value)}
            />
          </Field>
          <Field label="Nova senha">
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </Field>
          <Button variant="primary" disabled={busy}>
            Alterar senha
          </Button>
        </form>
        <ErrorBox error={error} />
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
      </article>
      <article className="panel">
        <h2>Sessões ativas</h2>
        <ErrorBox error={data.error} />
        <Button
          onClick={async () => {
            if (!confirm('Encerrar todas as outras sessões?')) return;
            try {
              await mutate('/auth/sessions', 'DELETE');
              setNotice('Outras sessões encerradas.');
              await client.invalidateQueries();
            } catch (e) {
              setError(e);
            }
          }}
        >
          Encerrar todas as outras sessões
        </Button>
        {data.isPending ? (
          <Loading />
        ) : (
          <Table
            rows={items(data.data)}
            columns={[
              { key: 'user_agent', label: 'Dispositivo' },
              { key: 'created_at', label: 'Início', render: r => date(r.created_at) },
              { key: 'expires_at', label: 'Expiração', render: r => date(r.expires_at) },
              {
                key: 'current',
                label: 'Ação',
                render: r =>
                  r.current ? (
                    <span className="badge">Sessão atual</span>
                  ) : (
                    <Button
                      onClick={async () => {
                        try {
                          await mutate('/auth/sessions/' + r.id, 'DELETE');
                          await client.invalidateQueries();
                        } catch (e) {
                          setError(e);
                        }
                      }}
                    >
                      Revogar
                    </Button>
                  ),
              },
            ]}
          />
        )}
      </article>
      <article className="panel">
        <h2>Minha auditoria recente</h2>
        <ErrorBox error={audit.error} />
        <Table
          rows={items(audit.data)}
          columns={[
            { key: 'action', label: 'Ação' },
            { key: 'entity_type', label: 'Recurso' },
            { key: 'created_at', label: 'Data', render: r => date(r.created_at) },
          ]}
        />
      </article>
    </div>
  );
}
export function Notifications({ onClose, open }: { onClose: () => void; open: (page: string, id?: string) => void }) {
  const [page, setPage] = useState(1),
    [error, setError] = useState<unknown>();
  const data = useData('/notifications?page=' + page + '&page_size=20');
  const client = useQueryClient();
  return (
    <Modal title="Notificações" onClose={onClose}>
      <ErrorBox error={error || data.error} />
      {data.isPending ? (
        <Loading />
      ) : (
        <div className="stack">
          {items(data.data).map(r => (
            <article className="panel" key={r.id}>
              <h3>{r.title}</h3>
              <p>{r.body}</p>
              <small>{date(r.created_at)}</small>
              <div className="actions">
                {r.entity_id && (
                  <Button
                    onClick={() => {
                      open('writeups', r.entity_id);
                      onClose();
                    }}
                  >
                    Abrir writeup
                  </Button>
                )}
                {!r.read_at && (
                  <Button
                    onClick={async () => {
                      try {
                        await mutate('/notifications/' + r.id, 'PATCH', { read: true });
                        await client.invalidateQueries();
                      } catch (e) {
                        setError(e);
                      }
                    }}
                  >
                    Marcar como lida
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      <Pager page={page} total={data.data?.total || 0} onChange={setPage} />
    </Modal>
  );
}
export function Administration() {
  const [tab, setTab] = useState('users'),
    [page, setPage] = useState(1),
    [error, setError] = useState<unknown>(),
    [notice, setNotice] = useState('');
  const users = useData('/admin/users?page=' + page + '&page_size=20'),
    settings = useData('/admin/settings'),
    audit = useData('/audit?page=' + page + '&page_size=20');
  const client = useQueryClient();
  async function updateUser(row: Row, key: string, value: boolean) {
    if (!confirm('Alterar permissões deste usuário?')) return;
    try {
      await mutate('/admin/users/' + row.id, 'PATCH', { [key]: value });
      await client.invalidateQueries();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Administração">
        {[
          ['users', 'Usuários'],
          ['invites', 'Convites'],
          ['settings', 'Políticas'],
          ['audit', 'Auditoria'],
        ].map(([value, label]) => (
          <Button
            key={value}
            role="tab"
            aria-selected={tab === value}
            onClick={() => {
              setTab(value);
              setPage(1);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      <ErrorBox error={error || users.error || settings.error || audit.error} />
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {tab === 'invites' ? (
        <AdminInvites />
      ) : tab === 'users' ? (
        <>
          <Table
            rows={items(users.data)}
            columns={[
              { key: 'name', label: 'Nome' },
              { key: 'email', label: 'Email' },
              {
                key: 'is_active',
                label: 'Conta',
                render: r => (
                  <Button onClick={() => updateUser(r, 'is_active', !r.is_active)}>
                    {r.is_active ? 'Desativar' : 'Ativar'}
                  </Button>
                ),
              },
              {
                key: 'is_admin',
                label: 'Administrador',
                render: r => (
                  <Button onClick={() => updateUser(r, 'is_admin', !r.is_admin)}>
                    {r.is_admin ? 'Remover papel' : 'Promover'}
                  </Button>
                ),
              },
            ]}
          />
          <Pager page={page} total={users.data?.total || 0} onChange={setPage} />
        </>
      ) : tab === 'audit' ? (
        <>
          <Table
            rows={items(audit.data)}
            columns={[
              { key: 'action', label: 'Ação' },
              { key: 'entity_type', label: 'Tipo' },
              { key: 'actor_id', label: 'Autor' },
              { key: 'created_at', label: 'Data', render: r => date(r.created_at) },
            ]}
          />
          <Pager page={page} total={audit.data?.total || 0} onChange={setPage} />
        </>
      ) : settings.data ? (
        <form
          className="panel form-grid"
          onSubmit={async e => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            try {
              await mutate('/admin/settings', 'PATCH', {
                registration_enabled: values.has('registration_enabled'),
                retention_days: Number(values.get('retention_days')),
                backup_rpo_hours: Number(values.get('backup_rpo_hours')),
                backup_rto_hours: Number(values.get('backup_rto_hours')),
              });
              setNotice('Políticas salvas. Os objetivos de backup dependem da operação e de testes de restauração.');
              await client.invalidateQueries();
            } catch (err) {
              setError(err);
            }
          }}
        >
          <label className="checkbox">
            <input type="checkbox" name="registration_enabled" defaultChecked={settings.data.registration_enabled} />
            Permitir cadastro
          </label>
          <Field label="Retenção (dias)">
            <input name="retention_days" type="number" min={1} required defaultValue={settings.data.retention_days} />
          </Field>
          <Field label="Objetivo RPO (horas)">
            <input
              name="backup_rpo_hours"
              type="number"
              min={1}
              required
              defaultValue={settings.data.backup_rpo_hours}
            />
          </Field>
          <Field label="Objetivo RTO (horas)">
            <input
              name="backup_rto_hours"
              type="number"
              min={1}
              required
              defaultValue={settings.data.backup_rto_hours}
            />
          </Field>
          <p className="muted">
            Provedores de IA, storage e integrações são configurados por variáveis de ambiente na implantação.
          </p>
          <Button variant="primary">Salvar políticas</Button>
        </form>
      ) : (
        <Loading />
      )}
    </>
  );
}

export function AdminInvites() {
  const [email, setEmail] = useState(''),
    [hours, setHours] = useState(48),
    [created, setCreated] = useState(''),
    [error, setError] = useState<unknown>(),
    [page, setPage] = useState(1),
    [busy, setBusy] = useState(false);
  const list = useData('/auth/admin/invites?page=' + page + '&page_size=20');
  const client = useQueryClient();
  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const row = await mutate('/auth/admin/invites', 'POST', { email: email.trim() || null, expires_hours: hours });
      setCreated(row.token);
      setEmail('');
      await client.invalidateQueries();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  async function revoke(row: Row) {
    if (!confirm('Revogar este convite?')) return;
    try {
      await mutate('/auth/admin/invites/' + row.id, 'DELETE');
      await client.invalidateQueries();
    } catch (err) {
      setError(err);
    }
  }
  const status = (r: Row) => (r.accepted_at ? 'Aceito' : new Date(r.expires_at) < new Date() ? 'Expirado' : 'Pendente');
  return (
    <>
      <form className="panel form-grid" onSubmit={create}>
        <Field label="E-mail do convidado (opcional)">
          <input
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="Vazio = qualquer e-mail"
          />
        </Field>
        <Field label="Validade (horas)">
          <input
            type="number"
            min={1}
            max={720}
            value={hours}
            onChange={e => setHours(Math.max(1, Math.min(720, Number(e.target.value) || 1)))}
          />
        </Field>
        <Button variant="primary" disabled={busy}>
          Gerar convite
        </Button>
      </form>
      {created && (
        <div className="notice" role="status">
          <p>Copie agora o código do convite; ele não será exibido novamente.</p>
          <Field label="Código do convite">
            <input readOnly value={created} onFocus={e => e.target.select()} />
          </Field>
        </div>
      )}
      <ErrorBox error={error || list.error} />
      {list.isPending ? (
        <Loading />
      ) : (
        <Table
          rows={items(list.data)}
          columns={[
            { key: 'email', label: 'E-mail', render: r => r.email || 'Qualquer' },
            { key: 'expires_at', label: 'Expira em', render: r => date(r.expires_at) },
            { key: 'status', label: 'Estado', render: r => status(r) },
            {
              key: 'action',
              label: 'Ação',
              render: r => (r.accepted_at ? null : <Button onClick={() => void revoke(r)}>Revogar</Button>),
            },
          ]}
        />
      )}
      <Pager page={page} total={list.data?.total || 0} onChange={setPage} />
    </>
  );
}

export function TwoFactor({ initial }: { initial: boolean }) {
  const me = useData('/auth/me');
  const client = useQueryClient();
  const [enabled, setEnabled] = useState(initial),
    [setup, setSetup] = useState<Row | null>(null),
    [code, setCode] = useState(''),
    [password, setPassword] = useState(''),
    [codes, setCodes] = useState<string[]>([]),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (me.data?.user) setEnabled(Boolean(me.data.user.totp_enabled));
  }, [me.data]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      await client.invalidateQueries({ queryKey: ['/auth/me'] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const start = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      setSetup(await mutate('/auth/2fa/setup', 'POST', { password }));
      setPassword('');
      setCode('');
    });
  };
  const enable = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      const r = await mutate('/auth/2fa/enable', 'POST', { code });
      setCodes(r.recovery_codes);
      setEnabled(true);
      setSetup(null);
      setCode('');
    });
  };
  const disable = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await mutate('/auth/2fa/disable', 'POST', { password, code });
      setEnabled(false);
      setCodes([]);
      setPassword('');
      setCode('');
    });
  };
  return (
    <article className="panel">
      <h2>Autenticação em duas etapas</h2>
      <ErrorBox error={error} />
      {codes.length > 0 && (
        <div className="notice" role="status">
          <p>
            Guarde estes códigos de recuperação em local seguro. Cada um funciona uma vez e não será exibido novamente.
          </p>
          <pre className="json-block">{codes.join('\n')}</pre>
        </div>
      )}
      {!enabled && !setup && (
        <form className="form-grid" onSubmit={start}>
          <p className="muted">
            Proteja sua conta com um aplicativo autenticador (TOTP). Confirme sua senha para começar.
          </p>
          <Field label="Senha">
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </Field>
          <Button variant="primary" disabled={busy}>
            Configurar
          </Button>
        </form>
      )}
      {!enabled && setup && (
        <form className="form-grid" onSubmit={enable}>
          <p>Cadastre este segredo no seu aplicativo autenticador (entrada manual, base32):</p>
          <Field label="Segredo">
            <input readOnly value={setup.secret} onFocus={e => e.target.select()} />
          </Field>
          <Field label="URI otpauth">
            <input readOnly value={setup.otpauth_uri} onFocus={e => e.target.select()} />
          </Field>
          <Field label="Código de 6 dígitos">
            <input
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={e => setCode(e.target.value)}
            />
          </Field>
          <Button variant="primary" disabled={busy}>
            Ativar
          </Button>
        </form>
      )}
      {enabled && (
        <form className="form-grid" onSubmit={disable}>
          <p>Ativada. Para desativar, confirme sua senha e um código.</p>
          <Field label="Senha">
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </Field>
          <Field label="Código atual ou de recuperação">
            <input required value={code} onChange={e => setCode(e.target.value)} />
          </Field>
          <Button disabled={busy}>Desativar</Button>
        </form>
      )}
    </article>
  );
}
