// SPDX-License-Identifier: MIT
'use client';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, date, items, mutate, query, type Row, type User } from '../lib/api';
import { Button, ErrorBox, Field, Loading, Modal, Pager, ResourceSelect, Table, useData } from './ui';
const roles = [
  ['manager', 'Gestor'],
  ['editor', 'Editor'],
  ['reviewer', 'Revisor'],
  ['viewer', 'Visualizador'],
];
export function Teams({ user }: { user: User }) {
  const [page, setPage] = useState(1),
    [selected, setSelected] = useState<Row | null | undefined>(),
    [error, setError] = useState<unknown>(),
    [token, setToken] = useState(''),
    [preview, setPreview] = useState<Row | null>(null);
  const data = useData('/teams?page=' + page + '&page_size=20');
  const client = useQueryClient();
  async function accept(e: FormEvent) {
    e.preventDefault();
    try {
      await mutate('/teams/invites/accept', 'POST', { token });
      setToken('');
      setPreview(null);
      await client.invalidateQueries();
    } catch (err) {
      setError(err);
    }
  }
  async function previewInvite() {
    setError(undefined);
    setPreview(null);
    try {
      setPreview(await api('/teams/invites/preview?' + query({ token })));
    } catch (err) {
      setError(err);
    }
  }
  return (
    <>
      <div className="toolbar">
        <p className="muted">Gerencie participação e permissões verificadas no servidor.</p>
        <Button variant="primary" onClick={() => setSelected(null)}>
          + Nova equipe
        </Button>
      </div>
      <ErrorBox error={error || data.error} />
      {data.isPending ? (
        <Loading />
      ) : (
        <Table
          rows={items(data.data)}
          columns={[
            { key: 'name', label: 'Equipe' },
            { key: 'description', label: 'Descrição' },
          ]}
          onOpen={setSelected}
        />
      )}
      <Pager page={page} total={data.data?.total || 0} onChange={setPage} />
      <form className="panel inline-form" onSubmit={accept}>
        <Field label="Token do convite recebido">
          <input required minLength={20} maxLength={200} value={token} onChange={e => setToken(e.target.value)} />
        </Field>
        <Button type="button" disabled={token.length < 20} onClick={() => void previewInvite()}>
          Pré-visualizar
        </Button>
        <Button>Aceitar convite</Button>
      </form>
      {preview && (
        <p className="notice" role="status">
          Convite para a equipe <strong>{preview.team_name}</strong> como <strong>{preview.role}</strong>, válido até{' '}
          {date(preview.expires_at)}.
        </p>
      )}
      {selected !== undefined && <TeamDetails row={selected} user={user} onClose={() => setSelected(undefined)} />}
    </>
  );
}
function TeamDetails({ row, user, onClose }: { row: Row | null; user: User; onClose: () => void }) {
  const [name, setName] = useState(row?.name || ''),
    [description, setDescription] = useState(row?.description || ''),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [invite, setInvite] = useState(''),
    [email, setEmail] = useState(''),
    [role, setRole] = useState('viewer'),
    [member, setMember] = useState('');
  const client = useQueryClient();
  const members = useData('/teams/' + row?.id + '/members', !!row);
  const list = items(members.data);
  const canManage =
    !row || row.owner_id === user.id || user.is_admin || list.some(m => m.user_id === user.id && m.role === 'manager');
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await mutate('/teams' + (row ? '/' + row.id : ''), row ? 'PATCH' : 'POST', { name, description });
      await client.invalidateQueries();
      if (!row) onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  async function updateMember(id: string, next: string) {
    try {
      await mutate(
        '/teams/' + row?.id + '/members/' + id,
        next ? 'PATCH' : 'DELETE',
        next ? { role: next } : undefined,
      );
      await client.invalidateQueries();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <Modal title={row ? 'Equipe ' + row.name : 'Nova equipe'} onClose={onClose}>
      <form className="form-grid" onSubmit={save}>
        <Field label="Nome">
          <input
            required
            minLength={2}
            maxLength={160}
            disabled={!canManage}
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </Field>
        <Field label="Descrição">
          <textarea disabled={!canManage} value={description} onChange={e => setDescription(e.target.value)} />
        </Field>
        {canManage && (
          <Button variant="primary" disabled={busy}>
            Salvar equipe
          </Button>
        )}
      </form>
      <ErrorBox error={error || members.error} />
      {row && (
        <>
          <h3>Membros e papéis</h3>
          {members.isPending ? (
            <Loading />
          ) : (
            <div className="stack">
              {list.map(m => (
                <div className="member-row panel" key={m.user_id}>
                  <div>
                    <strong>{m.user.name}</strong>
                    <p className="muted">{m.user.email}</p>
                  </div>
                  <Field label="Papel">
                    <select
                      aria-label={'Papel de ' + m.user.name}
                      disabled={!canManage}
                      value={m.role}
                      onChange={e => updateMember(m.user_id, e.target.value)}
                    >
                      {roles.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {canManage && (
                    <Button
                      variant="danger"
                      onClick={() => {
                        if (confirm('Remover membro da equipe?')) void updateMember(m.user_id, '');
                      }}
                    >
                      Remover
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
          {canManage && (
            <>
              <h3>Adicionar usuário conhecido</h3>
              <div className="inline-form">
                <ResourceSelect path="/users?page_size=100" label="Usuário" value={member} onChange={setMember} />
                <Field label="Papel de acesso">
                  <select value={role} onChange={e => setRole(e.target.value)}>
                    {roles.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>
                <Button
                  disabled={!member}
                  onClick={async () => {
                    try {
                      await mutate('/teams/' + row.id + '/members', 'POST', { user_id: member, role });
                      setMember('');
                      await client.invalidateQueries();
                    } catch (e) {
                      setError(e);
                    }
                  }}
                >
                  Adicionar membro
                </Button>
              </div>
              <form
                className="inline-form"
                onSubmit={async e => {
                  e.preventDefault();
                  try {
                    const result = await mutate('/teams/' + row.id + '/invites', 'POST', { email, role });
                    setInvite(result.token);
                    setEmail('');
                  } catch (err) {
                    setError(err);
                  }
                }}
              >
                <Field label="Email do convidado">
                  <input type="email" required value={email} onChange={e => setEmail(e.target.value)} />
                </Field>
                <Button>Gerar convite</Button>
              </form>
              {invite && (
                <div className="notice">
                  <p>
                    Envie este token ao convidado por um canal privado. Ele deve entrar com o email convidado para
                    aceitar.
                  </p>
                  <Field label="Token de convite">
                    <input readOnly value={invite} onFocus={e => e.target.select()} />
                  </Field>
                </div>
              )}
            </>
          )}
        </>
      )}
    </Modal>
  );
}
