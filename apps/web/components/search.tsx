// SPDX-License-Identifier: MIT
'use client';
import { useState, type FormEvent } from 'react';
import { date, items, query, type Row } from '../lib/api';
import { Button, ErrorBox, Field, Loading, Pager, ResourceSelect, Table, useData } from './ui';
const labels: Record<string, string> = {
  competition: 'Competição',
  challenge: 'Desafio',
  writeup: 'Writeup',
  evidence: 'Evidência',
};
const routes: Record<string, string> = {
  competition: 'competitions',
  challenge: 'challenges',
  writeup: 'writeups',
  evidence: 'evidences',
};
export function SearchWorkspace({
  open,
  library = false,
}: {
  open: (page: string, id?: string) => void;
  library?: boolean;
}) {
  const [values, setValues] = useState<Record<string, string>>({
      q: '',
      category: '',
      tags: '',
      author_id: '',
      tool: '',
      language: '',
      date_from: '',
      date_to: '',
      sort: 'recent',
    }),
    [filters, setFilters] = useState(values),
    [page, setPage] = useState(1);
  const data = useData(
    '/search?' +
      query({
        ...filters,
        page,
        page_size: 20,
        date_from: filters.date_from ? filters.date_from + 'T00:00:00Z' : undefined,
        date_to: filters.date_to ? filters.date_to + 'T23:59:59Z' : undefined,
      }),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setFilters({ ...values });
  }
  const change = (key: string, value: string) => setValues({ ...values, [key]: value });
  return (
    <>
      <p className="muted">
        {library
          ? 'Biblioteca de documentos, desafios e evidências acessíveis.'
          : 'Pesquise conteúdo e combine filtros. Somente recursos autorizados aparecem nos resultados.'}
      </p>
      <form className="panel search-form" onSubmit={submit}>
        <Field label="Texto de pesquisa">
          <input
            autoFocus={!library}
            type="search"
            maxLength={300}
            value={values.q}
            onChange={e => change('q', e.target.value)}
          />
        </Field>
        <div className="form-grid">
          <Field label="Categoria">
            <input value={values.category} onChange={e => change('category', e.target.value)} />
          </Field>
          <Field label="Tags (separadas por vírgula)">
            <input value={values.tags} onChange={e => change('tags', e.target.value)} />
          </Field>
          <ResourceSelect
            path="/users?page_size=100"
            label="Autor"
            value={values.author_id}
            onChange={v => change('author_id', v)}
          />
          <Field label="Ferramenta">
            <input value={values.tool} onChange={e => change('tool', e.target.value)} />
          </Field>
          <Field label="Linguagem">
            <input value={values.language} onChange={e => change('language', e.target.value)} />
          </Field>
          <Field label="Data inicial (UTC)">
            <input type="date" value={values.date_from} onChange={e => change('date_from', e.target.value)} />
          </Field>
          <Field label="Data final (UTC)">
            <input type="date" value={values.date_to} onChange={e => change('date_to', e.target.value)} />
          </Field>
          <Field label="Ordenação">
            <select value={values.sort} onChange={e => change('sort', e.target.value)}>
              <option value="recent">Mais recentes</option>
              <option value="oldest">Mais antigos</option>
              <option value="name">Nome</option>
            </select>
          </Field>
        </div>
        <Button variant="primary">Pesquisar</Button>
      </form>
      <ErrorBox error={data.error} />
      {data.isPending ? (
        <Loading />
      ) : (
        <Table
          rows={items(data.data)}
          columns={[
            { key: 'type', label: 'Tipo', render: r => labels[r.type] || r.type },
            { key: 'title', label: 'Nome' },
            { key: 'created_at', label: 'Data', render: r => date(r.created_at) },
          ]}
          onOpen={(row: Row) => open(routes[row.type] || 'writeups', row.id)}
        />
      )}
      <Pager page={page} total={data.data?.total || 0} onChange={setPage} />
    </>
  );
}
