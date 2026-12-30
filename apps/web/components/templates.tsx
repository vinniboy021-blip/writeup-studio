// SPDX-License-Identifier: MIT
'use client';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, date, items, mutate, type Row } from '../lib/api';
import { Button, ErrorBox, Field, Loading, Modal, Pager, ResourceSelect, Table, useData } from './ui';
const documentSchema = z
  .object({
    schema_version: z.literal(1),
    sections: z
      .array(
        z
          .object({
            id: z.string().min(1).max(100),
            title: z.string().min(1).max(200),
            markdown: z.string().max(200000),
          })
          .strict(),
      )
      .max(100),
  })
  .strict()
  .refine(d => new Set(d.sections.map(s => s.id)).size === d.sections.length, 'IDs das seções precisam ser únicos');
export function Templates() {
  const [page, setPage] = useState(1),
    [selected, setSelected] = useState<Row | null | undefined>(),
    [error, setError] = useState<unknown>();
  const data = useData('/templates?page=' + page + '&page_size=20');
  const client = useQueryClient();
  async function importFile(file?: File) {
    if (!file) return;
    try {
      if (file.size > 2_000_000) throw new Error('Template excede 2 MB');
      const value = JSON.parse(await file.text());
      documentSchema.parse(value.document);
      await mutate('/templates/import', 'POST', value);
      await client.invalidateQueries();
    } catch (e) {
      setError(e);
    }
  }
  async function exportFile(row: Row) {
    try {
      const data = await api('/templates/' + row.id + '/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'template-' + row.name + '.json';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e);
    }
  }
  return (
    <>
      <div className="toolbar">
        <Field label="Importar template JSON">
          <input
            type="file"
            accept="application/json,.json"
            onChange={e => {
              void importFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </Field>
        <Button variant="primary" onClick={() => setSelected(null)}>
          + Novo template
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
            { key: 'description', label: 'Descrição' },
            { key: 'version', label: 'Versão' },
            {
              key: 'export',
              label: 'Arquivo',
              render: r => <Button onClick={() => exportFile(r)}>Exportar JSON</Button>,
            },
          ]}
          onOpen={setSelected}
        />
      )}
      <Pager page={page} total={data.data?.total || 0} onChange={setPage} />
      {selected !== undefined && <TemplateForm row={selected} onClose={() => setSelected(undefined)} />}
    </>
  );
}
function TemplateForm({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const [name, setName] = useState(row?.name || ''),
    [description, setDescription] = useState(row?.description || ''),
    [team, setTeam] = useState(''),
    [document, setDocument] = useState(
      JSON.stringify(
        row?.document || { schema_version: 1, sections: [{ id: 'objetivo', title: 'Objetivo', markdown: '' }] },
        null,
        2,
      ),
    ),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false);
  const revisions = useData('/templates/' + row?.id + '/revisions', !!row);
  const client = useQueryClient();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const parsed = documentSchema.parse(JSON.parse(document));
      const body = row
        ? { name, description, document: parsed, expected_version: row.version }
        : { name, description, document: parsed, team_id: team || null };
      await mutate('/templates' + (row ? '/' + row.id : ''), row ? 'PATCH' : 'POST', body);
      await client.invalidateQueries();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={row ? 'Editar template' : 'Novo template'} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <Field label="Nome">
          <input required maxLength={180} value={name} onChange={e => setName(e.target.value)} />
        </Field>
        <Field label="Descrição">
          <textarea value={description} onChange={e => setDescription(e.target.value)} />
        </Field>
        {!row && <ResourceSelect path="/teams" label="Equipe" value={team} onChange={setTeam} />}
        <Field label="Documento canônico JSON v1">
          <textarea
            className="code-input"
            rows={16}
            value={document}
            onChange={e => setDocument(e.target.value)}
            spellCheck={false}
          />
        </Field>
        <ErrorBox error={error} />
        <Button variant="primary" disabled={busy}>
          Salvar template
        </Button>
      </form>
      {row && (
        <section>
          <h3>Histórico de versões</h3>
          <ErrorBox error={revisions.error} />
          <Table
            rows={items(revisions.data)}
            columns={[
              { key: 'version', label: 'Versão' },
              { key: 'created_at', label: 'Data', render: r => date(r.created_at) },
              {
                key: 'load',
                label: 'Documento',
                render: r => (
                  <Button onClick={() => setDocument(JSON.stringify(r.document, null, 2))}>
                    Carregar no formulário
                  </Button>
                ),
              },
            ]}
          />
        </section>
      )}
    </Modal>
  );
}
