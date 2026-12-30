// SPDX-License-Identifier: MIT
'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, date, mutate, items, query, type Row } from '../lib/api';
import { Button, ErrorBox, Field, Loading, Modal, Pager, ResourceSelect, Table, useData } from './ui';
export function Dashboard({ open }: { open: (page: string) => void }) {
  const data = useData('/dashboard');
  if (data.isPending) return <Loading />;
  return (
    <>
      <ErrorBox error={data.error} />
      <div className="stats-grid">
        {[
          ['Competições', 'competitions'],
          ['Desafios', 'challenges'],
          ['Writeups concluídos', 'completed_writeups'],
          ['Em andamento', 'in_progress_writeups'],
          ['Evidências', 'evidences'],
        ].map(([label, key]) => (
          <article className="stat panel" key={key}>
            <p>{label}</p>
            <strong>{data.data?.[key] ?? 0}</strong>
          </article>
        ))}
      </div>
      <div className="two-columns">
        <article className="panel">
          <h2>Progresso por competição</h2>
          {(data.data?.competition_progress || []).map((row: Row) => (
            <div key={row.id || row.competition_id} className="progress-row">
              <span>{row.name || row.competition}</span>
              <progress max={row.total || row.challenges || 1} value={row.completed || row.solved || 0} />
              <small>
                {row.completed || row.solved || 0} / {row.total || row.challenges || 0}
              </small>
            </div>
          ))}
          <Button onClick={() => open('competitions')}>Organizar competições</Button>
        </article>
        <article className="panel">
          <h2>Atividade recente</h2>
          {(data.data?.recent_activity || []).slice(0, 10).map((r: Row) => (
            <div className="activity" key={r.id}>
              <strong>{r.action || r.event_type}</strong>
              <span>{date(r.created_at)}</span>
            </div>
          ))}
          <Button onClick={() => open('timeline')}>Ver timeline</Button>
        </article>
        <article className="panel">
          <h2>Categorias</h2>
          {(data.data?.category_stats || []).map((r: Row) => (
            <div className="activity" key={r.category}>
              <span>{r.category}</span>
              <strong>{r.count || r.total || 0}</strong>
            </div>
          ))}
        </article>
        <article className="panel">
          <h2>Seu próximo registro</h2>
          <p>Abra um documento, vincule evidências e solicite uma revisão antes de publicar.</p>
          <Button variant="primary" onClick={() => open('writeups')}>
            Abrir Writeup Studio
          </Button>
        </article>
      </div>
    </>
  );
}
export function Resources({ kind, initialId }: { kind: 'competitions' | 'challenges'; initialId?: string }) {
  const [page, setPage] = useState(1),
    [filter, setFilter] = useState(''),
    [selected, setSelected] = useState<Row | null | undefined>();
  const [error, setError] = useState<unknown>();
  const client = useQueryClient();
  const path = '/' + kind;
  const data = useData(path + '?' + query({ page, page_size: 20, q: filter }));
  const categories = useData('/categories');
  const [categoryName, setCategoryName] = useState('');
  useEffect(() => {
    setSelected(undefined);
    if (initialId) {
      let alive = true;
      api(path + '/' + initialId)
        .then(row => {
          if (alive) setSelected(row);
        })
        .catch(setError);
      return () => {
        alive = false;
      };
    }
  }, [path, initialId]);
  async function remove(row: Row) {
    if (!confirm('Excluir este registro? O histórico será preservado.')) return;
    try {
      await mutate(path + '/' + row.id + '?expected_version=' + row.version, 'DELETE');
      await client.invalidateQueries();
      setSelected(undefined);
    } catch (e) {
      setError(e);
    }
  }
  return (
    <>
      <div className="toolbar">
        <Field label="Filtrar por nome">
          <input
            value={filter}
            onChange={e => {
              setFilter(e.target.value);
              setPage(1);
            }}
          />
        </Field>
        <Button variant="primary" onClick={() => setSelected(null)}>
          + {kind === 'competitions' ? 'Nova competição' : 'Novo desafio'}
        </Button>
      </div>
      <ErrorBox error={error || data.error} />
      {data.isPending ? (
        <Loading />
      ) : (
        <Table
          rows={items(data.data)}
          columns={[
            { key: 'name', label: 'Nome' },
            {
              key: kind === 'competitions' ? 'platform' : 'category',
              label: kind === 'competitions' ? 'Plataforma' : 'Categoria',
            },
            { key: 'status', label: 'Status' },
            {
              key: kind === 'competitions' ? 'start_at' : 'points',
              label: kind === 'competitions' ? 'Início' : 'Pontos',
              render: r => (kind === 'competitions' ? date(r.start_at) : r.points),
            },
          ]}
          onOpen={setSelected}
        />
      )}
      <Pager page={page} total={data.data?.total || 0} onChange={setPage} />
      {kind === 'challenges' && (
        <form
          className="inline-form"
          onSubmit={async e => {
            e.preventDefault();
            try {
              await mutate('/categories', 'POST', { name: categoryName });
              setCategoryName('');
              await client.invalidateQueries();
            } catch (err) {
              setError(err);
            }
          }}
        >
          <Field label="Categoria personalizada">
            <input value={categoryName} onChange={e => setCategoryName(e.target.value)} required maxLength={80} />
          </Field>
          <Button>Adicionar categoria</Button>
        </form>
      )}
      {selected !== undefined && (
        <ResourceForm
          kind={kind}
          row={selected}
          categories={items(categories.data)}
          onClose={() => setSelected(undefined)}
          onDelete={remove}
        />
      )}
    </>
  );
}
function ResourceForm({
  kind,
  row,
  categories,
  onClose,
  onDelete,
}: {
  kind: string;
  row: Row | null;
  categories: Row[];
  onClose: () => void;
  onDelete: (row: Row) => void;
}) {
  const [form, setForm] = useState<Row>({
    ...row,
    name: row?.name || '',
    description: row?.description || '',
    status: row?.status || (kind === 'competitions' ? 'planned' : 'todo'),
    visibility: row?.visibility || 'private',
    team_id: row?.team_id || '',
    competition_id: row?.competition_id || '',
    category: row?.category || 'Web',
    difficulty: row?.difficulty || 'medium',
    points: row?.points || 0,
  });
  const [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const put = (key: string, value: unknown) => setForm({ ...form, [key]: value });
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const keys =
        kind === 'competitions'
          ? [
              'name',
              'description',
              'platform',
              'url',
              'start_at',
              'end_at',
              'status',
              'mode',
              'tags',
              'visibility',
              'team_id',
            ]
          : [
              'name',
              'description',
              'category',
              'difficulty',
              'points',
              'status',
              'references',
              'notes',
              'tags',
              'visibility',
              'team_id',
              'competition_id',
            ];
      const body: Row = {};
      keys.forEach(k => {
        if (form[k] !== undefined)
          body[k] = ['team_id', 'competition_id', 'start_at', 'end_at'].includes(k) ? form[k] || null : form[k];
      });
      if (row) body.expected_version = row.version;
      await mutate('/' + kind + (row ? '/' + row.id : ''), row ? 'PATCH' : 'POST', body);
      await client.invalidateQueries();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={row ? 'Editar registro' : 'Novo registro'} onClose={onClose}>
      <form onSubmit={submit} className="form-grid">
        <Field label="Nome">
          <input required maxLength={200} value={form.name} onChange={e => put('name', e.target.value)} />
        </Field>
        <Field label="Descrição">
          <textarea value={form.description} onChange={e => put('description', e.target.value)} />
        </Field>
        <ResourceSelect path="/teams" label="Equipe" value={form.team_id} onChange={v => put('team_id', v)} />
        <Field label="Visibilidade">
          <select value={form.visibility} onChange={e => put('visibility', e.target.value)}>
            <option value="private">Privado</option>
            <option value="team">Equipe</option>
          </select>
        </Field>
        <Field label="Status">
          <select value={form.status} onChange={e => put('status', e.target.value)}>
            {(kind === 'competitions'
              ? ['planned', 'active', 'completed', 'archived']
              : ['todo', 'in_progress', 'solved', 'blocked', 'archived']
            ).map(s => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        {kind === 'competitions' ? (
          <>
            <Field label="Plataforma">
              <input value={form.platform || ''} onChange={e => put('platform', e.target.value)} />
            </Field>
            <Field label="URL">
              <input type="url" value={form.url || ''} onChange={e => put('url', e.target.value)} />
            </Field>
            <Field label="Modalidade">
              <input value={form.mode || 'jeopardy'} onChange={e => put('mode', e.target.value)} />
            </Field>
            {(['start_at', 'end_at'] as const).map((key, i) => {
              const iso = (form[key] || '').slice(0, 16);
              const [datePart = '', timePart = ''] = (iso || '').split('T');
              const setDT = (d: string, t: string) => put(key, d ? d + 'T' + (t || '00:00') + ':00Z' : null);
              return (
                <Field key={key} label={i ? 'Término (UTC)' : 'Início (UTC)'}>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      type="date"
                      value={datePart}
                      onChange={e => setDT(e.target.value, timePart)}
                      style={{ flex: 2 }}
                    />
                    <input
                      type="time"
                      value={timePart}
                      onChange={e => setDT(datePart, e.target.value)}
                      style={{ flex: 1 }}
                      disabled={!datePart}
                    />
                  </div>
                </Field>
              );
            })}
          </>
        ) : (
          <>
            <ResourceSelect
              path="/competitions"
              label="Competição"
              value={form.competition_id}
              onChange={v => put('competition_id', v)}
            />
            <Field label="Categoria">
              <select value={form.category} onChange={e => put('category', e.target.value)}>
                {categories.map(c => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Dificuldade">
              <select value={form.difficulty} onChange={e => put('difficulty', e.target.value)}>
                {['easy', 'medium', 'hard', 'insane'].map(v => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </Field>
            <Field label="Pontos">
              <input type="number" min={0} value={form.points} onChange={e => put('points', Number(e.target.value))} />
            </Field>
            <Field label="Anotações">
              <textarea value={form.notes || ''} onChange={e => put('notes', e.target.value)} />
            </Field>
            <Field label="Referências (uma URL por linha)">
              <textarea
                value={(form.references || []).join('\n')}
                onChange={e => put('references', e.target.value.split('\n').filter(Boolean))}
              />
            </Field>
          </>
        )}
        <Field label="Tags (separadas por vírgula)">
          <input
            value={(form.tags || []).join(', ')}
            onChange={e =>
              put(
                'tags',
                e.target.value
                  .split(',')
                  .map(t => t.trim())
                  .filter(Boolean),
              )
            }
          />
        </Field>
        <ErrorBox error={error} />
        <div className="actions">
          <Button variant="primary" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar'}
          </Button>
          {row && (
            <Button type="button" variant="danger" onClick={() => onDelete(row)}>
              Excluir
            </Button>
          )}
        </div>
      </form>
      {row && kind === 'challenges' && <Assignments challenge={row} onSaved={onClose} />}
    </Modal>
  );
}
function Assignments({ challenge, onSaved }: { challenge: Row; onSaved: () => void }) {
  const [ids, setIds] = useState<string[]>(challenge.assignee_ids || []);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  async function save() {
    setBusy(true);
    try {
      await mutate('/challenges/' + challenge.id, 'PATCH', { assignee_ids: ids, expected_version: challenge.version });
      await client.invalidateQueries();
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h3>Responsáveis</h3>
      <ResourceSelect
        path="/users"
        label="Adicionar responsável"
        value=""
        onChange={v => {
          if (v && !ids.includes(v)) setIds([...ids, v]);
        }}
      />
      {ids.length > 0 && (
        <ul style={{ margin: '8px 0', paddingLeft: '1.2rem' }}>
          {ids.map(id => (
            <li key={id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <span>{id}</span>
              <button
                type="button"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--muted)' }}
                onClick={() => setIds(ids.filter(i => i !== id))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorBox error={error} />
      <Button onClick={save} disabled={busy}>
        {busy ? 'Salvando…' : 'Salvar responsáveis'}
      </Button>
    </section>
  );
}
