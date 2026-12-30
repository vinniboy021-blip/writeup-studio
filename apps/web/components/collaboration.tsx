// SPDX-License-Identifier: MIT
'use client';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { date, items, mutate, type Row } from '../lib/api';
import { Button, ErrorBox, Field, ResourceSelect, useData } from './ui';
export function CollaborationPanel({ writeup, onChanged }: { writeup: Row; onChanged?: () => void }) {
  const [body, setBody] = useState(''),
    [section, setSection] = useState(''),
    [reviewer, setReviewer] = useState(''),
    [comment, setComment] = useState(''),
    [error, setError] = useState<unknown>();
  const comments = useData('/writeups/' + writeup.id + '/comments?page_size=100'),
    reviews = useData('/writeups/' + writeup.id + '/reviews?page_size=100'),
    me = useData('/auth/me');
  const client = useQueryClient();
  async function refresh() {
    await client.invalidateQueries();
    onChanged?.();
  }
  async function createComment(e: FormEvent) {
    e.preventDefault();
    try {
      await mutate('/writeups/' + writeup.id + '/comments', 'POST', { body, section_id: section || null });
      setBody('');
      await refresh();
    } catch (err) {
      setError(err);
    }
  }
  async function decide(id: string, decision: string) {
    try {
      await mutate('/reviews/' + id + '/decision', 'POST', { decision, comment });
      setComment('');
      await refresh();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <section className="panel collaboration-panel">
      <h2>Colaboração e revisão</h2>
      <ErrorBox error={error || comments.error || reviews.error} />
      <form className="form-grid" onSubmit={createComment}>
        <Field label="Comentário">
          <textarea required maxLength={20000} rows={3} value={body} onChange={e => setBody(e.target.value)} />
        </Field>
        <Field label="Seção (opcional)">
          <select value={section} onChange={e => setSection(e.target.value)}>
            <option value="">Documento inteiro</option>
            {writeup.document.sections.map((s: Row) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </Field>
        <Button>Comentar</Button>
      </form>
      <div className="stack">
        {items(comments.data).map(c => (
          <article className={'comment ' + (c.resolved_at ? 'resolved' : '')} key={c.id}>
            <p>{c.body}</p>
            <small>
              {date(c.created_at)} · {c.author_id}
              {c.resolved_at ? ' · Resolvido' : ''}
            </small>
            <Button
              onClick={async () => {
                try {
                  await mutate('/comments/' + c.id, 'PATCH', { resolved: !c.resolved_at });
                  await refresh();
                } catch (e) {
                  setError(e);
                }
              }}
            >
              {c.resolved_at ? 'Reabrir' : 'Resolver'}
            </Button>
          </article>
        ))}
      </div>
      <h3>Revisão da versão {writeup.version}</h3>
      <form
        className="form-grid"
        onSubmit={async e => {
          e.preventDefault();
          try {
            await mutate('/writeups/' + writeup.id + '/reviews', 'POST', { reviewer_id: reviewer, comment });
            setComment('');
            await refresh();
          } catch (err) {
            setError(err);
          }
        }}
      >
        <ResourceSelect path="/users?page_size=100" label="Revisor da equipe" value={reviewer} onChange={setReviewer} />
        <Field label="Mensagem da revisão / decisão">
          <textarea maxLength={20000} value={comment} onChange={e => setComment(e.target.value)} />
        </Field>
        <Button disabled={!reviewer || reviewer === me.data?.user.id}>Solicitar revisão</Button>
      </form>
      <p className="muted">
        O revisor precisa ter acesso ao documento e ser diferente do autor da versão. Alterações invalidam a aprovação
        anterior.
      </p>
      {items(reviews.data).map(r => (
        <article className="review-row" key={r.id}>
          <div>
            <strong>
              Versão {r.version} · {r.status}
            </strong>
            <p>{r.comment}</p>
            <small>{date(r.created_at)}</small>
          </div>
          {r.status === 'pending' && r.reviewer_id === me.data?.user.id && (
            <div className="actions">
              <Button variant="primary" onClick={() => decide(r.id, 'approved')}>
                Aprovar
              </Button>
              <Button onClick={() => decide(r.id, 'changes_requested')}>Solicitar ajustes</Button>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
