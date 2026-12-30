// SPDX-License-Identifier: MIT
'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, date, items, mutate, type Row } from '../lib/api';
import { Markdown } from './markdown';
import { Button, ErrorBox, Field, Loading, Modal, Pager, ResourceSelect, Table, useData } from './ui';
const tasks = [
  ['structure_notes', 'Estruturar notas'],
  ['organize_logs', 'Organizar logs'],
  ['suggest_sections', 'Sugerir seções'],
  ['explain_commands', 'Explicar comandos fornecidos'],
  ['summarize_evidence', 'Resumir evidências'],
  ['relate_evidence', 'Relacionar evidências'],
  ['documentation_gaps', 'Encontrar lacunas'],
  ['improve_writing', 'Melhorar redação'],
  ['executive_summary', 'Resumo executivo'],
  ['suggest_references', 'Sugerir referências'],
  ['compare_versions', 'Comparar versões'],
  ['review_consistency', 'Revisar coerência'],
  ['draft_report', 'Rascunho de relatório'],
  ['ask_evidence', 'Consultar evidências'],
];
export function Assistant() {
  const providers = useData('/ai/providers'),
    evidences = useData('/evidences?page_size=100&page=1');
  const [evFilter, setEvFilter] = useState('');
  const [page, setPage] = useState(1),
    [task, setTask] = useState('structure_notes'),
    [notes, setNotes] = useState(''),
    [writeup, setWriteup] = useState(''),
    [provider, setProvider] = useState('ollama'),
    [consent, setConsent] = useState(false),
    [ids, setIds] = useState<string[]>([]),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState('');
  const jobs = useQuery({
    queryKey: ['ai/jobs', page],
    queryFn: () => api('/ai/jobs?page=' + page + '&page_size=20'),
    refetchInterval: q => (items(q.state.data).some(j => ['queued', 'running'].includes(j.status)) ? 2500 : false),
  });
  const client = useQueryClient();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const row = await mutate('/ai/jobs', 'POST', {
        task,
        notes,
        writeup_id: writeup || null,
        evidence_ids: ids,
        provider,
        external_consent: provider === 'external' && consent,
      });
      setSelected(row.id);
      await client.invalidateQueries();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  const enabled = providers.data?.enabled;
  return (
    <>
      <ErrorBox error={providers.error || evidences.error || error || jobs.error} />
      <p className="notice">
        {enabled
          ? 'IA habilitada. Resultados exigem revisão humana e não são publicados automaticamente.'
          : 'IA desabilitada pela operação. Editor, evidências, colaboração e exportações continuam disponíveis.'}
      </p>
      <form className="panel form-grid" onSubmit={submit}>
        <Field label="Tarefa">
          <select disabled={!enabled} value={task} onChange={e => setTask(e.target.value)}>
            {tasks.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Provedor">
          <select
            disabled={!enabled}
            value={provider}
            onChange={e => {
              setProvider(e.target.value);
              setConsent(false);
            }}
          >
            {(providers.data?.providers || []).map((p: Row) => (
              <option key={p.name} value={p.name} disabled={!p.enabled}>
                {p.name}
                {p.local ? ' · local' : ' · externo'}
              </option>
            ))}
          </select>
        </Field>
        <ResourceSelect
          path="/writeups?page_size=100"
          label="Writeup autorizado (opcional)"
          value={writeup}
          onChange={setWriteup}
        />
        <Field label="Notas reais / pergunta">
          <textarea
            rows={8}
            maxLength={100000}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Cole notas e comandos que realmente foram executados, com contexto e origem."
          />
        </Field>
        <fieldset>
          <legend>Evidências autorizadas</legend>
          <input
            type="search"
            placeholder="Filtrar evidências…"
            value={evFilter}
            onChange={e => setEvFilter(e.target.value)}
            style={{ width: '100%', marginBottom: '0.5rem' }}
          />
          {items(evidences.data)
            .filter(
              (r: Row) =>
                !evFilter ||
                r.name?.toLowerCase().includes(evFilter.toLowerCase()) ||
                r.origin?.toLowerCase().includes(evFilter.toLowerCase()),
            )
            .map((r: Row) => (
              <label className="checkbox" key={r.id}>
                <input
                  type="checkbox"
                  checked={ids.includes(r.id)}
                  onChange={e => setIds(e.target.checked ? [...ids, r.id] : ids.filter(id => id !== r.id))}
                />
                {r.name} · {r.origin}
              </label>
            ))}
        </fieldset>
        {provider === 'external' && (
          <label className="checkbox consent">
            <input required type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
            Autorizo o envio destas notas e fontes selecionadas ao provedor externo configurado.
          </label>
        )}
        <Button variant="primary" disabled={!enabled || busy || (!notes && !writeup && !ids.length)}>
          {busy ? 'Enviando…' : 'Criar tarefa'}
        </Button>
      </form>
      <h2>Tarefas</h2>
      <Table
        rows={items(jobs.data)}
        columns={[
          { key: 'task', label: 'Tarefa', render: r => tasks.find(([t]) => t === r.task)?.[1] || r.task },
          { key: 'provider', label: 'Provedor' },
          { key: 'status', label: 'Estado' },
          { key: 'created_at', label: 'Data', render: r => date(r.created_at) },
        ]}
        onOpen={r => setSelected(r.id)}
      />
      <Pager page={page} total={jobs.data?.total || 0} onChange={setPage} />
      {selected && <AIResult id={selected} onClose={() => setSelected('')} />}
    </>
  );
}
function AIResult({ id, onClose }: { id: string; onClose: () => void }) {
  const [error, setError] = useState<unknown>();
  const client = useQueryClient();
  const job = useQuery({
    queryKey: ['ai/job', id],
    queryFn: () => api('/ai/jobs/' + id),
    refetchInterval: q => (['queued', 'running'].includes(q.state.data?.status) ? 2000 : false),
  });
  const result = job.data?.output_data;
  return (
    <Modal title="Resultado da tarefa de IA" onClose={onClose}>
      <ErrorBox error={error || job.error || job.data?.error} />
      {job.isPending ? (
        <Loading />
      ) : (
        <>
          <p>
            Estado: <strong>{job.data?.status}</strong> · Revisão humana obrigatória
          </p>
          {['queued', 'running'].includes(job.data?.status) && (
            <Button
              onClick={async () => {
                try {
                  await mutate('/ai/jobs/' + id + '/cancel', 'POST');
                  await client.invalidateQueries();
                } catch (e) {
                  setError(e);
                }
              }}
            >
              Cancelar tarefa
            </Button>
          )}
          {result && (
            <>
              <h3>Fatos observados</h3>
              <pre className="json-block">{JSON.stringify(result.facts, null, 2)}</pre>
              <h3>Inferências e hipóteses</h3>
              <pre className="json-block">{JSON.stringify(result.inferences, null, 2)}</pre>
              <h3>Proveniência</h3>
              <pre className="json-block">{JSON.stringify(result.provenance, null, 2)}</pre>
              <h3>Rascunho para revisão</h3>
              <Markdown
                value={typeof result.draft === 'string' ? result.draft : JSON.stringify(result.draft, null, 2)}
              />
            </>
          )}
        </>
      )}
    </Modal>
  );
}
