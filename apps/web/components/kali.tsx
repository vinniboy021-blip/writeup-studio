// SPDX-License-Identifier: MIT
'use client';
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { date, mutate, type Row } from '../lib/api';
import { Button, ErrorBox, Field, Loading, ResourceSelect, useData } from './ui';
export function KaliWorkspace({ onOpenEvidence }: { onOpenEvidence: (id: string) => void }) {
  const status = useData('/kali/status');
  const [tool, setTool] = useState('artifact_hash'),
    [evidence, setEvidence] = useState(''),
    [team, setTeam] = useState(''),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [result, setResult] = useState<Row>();
  const client = useQueryClient();
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const row = await mutate('/kali/run', 'POST', {
        tool,
        arguments: {},
        evidence_id: tool === 'system_info' ? null : evidence,
        team_id: tool === 'system_info' ? team || null : null,
        confirm,
      });
      setResult(row);
      setConfirm(false);
      await client.invalidateQueries();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  const enabled = status.data?.enabled && status.data?.connected;
  return (
    <>
      <div className="toolbar">
        <p className="notice">
          {status.isPending
            ? 'Verificando conexão…'
            : status.data?.connected
              ? 'Conectado ao laboratório configurado'
              : status.data?.enabled
                ? 'Servidor MCP indisponível'
                : 'Kali MCP desabilitado pela operação'}
        </p>
        <Button onClick={() => status.refetch()}>Verificar conexão</Button>
      </div>
      <ErrorBox error={status.error || error} />
      {status.isPending ? (
        <Loading />
      ) : (
        <form className="panel form-grid" onSubmit={submit}>
          <Field label="Ferramenta aprovada">
            <select
              disabled={!enabled}
              value={tool}
              onChange={e => {
                setTool(e.target.value);
                setConfirm(false);
              }}
            >
              <option value="" disabled>
                Selecione uma ferramenta
              </option>
              {(status.data?.tools || []).map((r: Row) => (
                <option key={r.name} value={r.name}>
                  {r.name} · {r.description}
                </option>
              ))}
            </select>
          </Field>
          {tool === 'system_info' ? (
            <ResourceSelect
              path="/teams"
              label="Equipe do laboratório (gestor ou administrador)"
              value={team}
              onChange={setTeam}
            />
          ) : (
            <ResourceSelect
              path="/evidences?page_size=100"
              label="Evidência autorizada"
              value={evidence}
              onChange={value => {
                setEvidence(value);
                setConfirm(false);
              }}
            />
          )}
          <p className="muted">
            O servidor envia somente o artefato selecionado. A saída real é armazenada como nova evidência com hash,
            horário e proveniência.
          </p>
          <label className="checkbox consent">
            <input
              type="checkbox"
              required
              disabled={!enabled}
              checked={confirm}
              onChange={e => setConfirm(e.target.checked)}
            />
            Confirmo a execução desta ferramenta sobre o artefato selecionado no laboratório autorizado.
          </label>
          <Button
            variant="primary"
            disabled={!enabled || !tool || !confirm || busy || (tool !== 'system_info' && !evidence)}
          >
            {busy ? 'Executando…' : 'Executar e guardar resultado'}
          </Button>
        </form>
      )}
      {result && (
        <article className="panel">
          <div className="toolbar">
            <h2>Resultado registrado</h2>
            <Button onClick={() => onOpenEvidence(result.evidence_id)}>Abrir evidência</Button>
          </div>
          <dl className="metadata">
            <dt>SHA-256</dt>
            <dd className="hash">{result.sha256}</dd>
            <dt>Início</dt>
            <dd>{date(result.started_at)}</dd>
            <dt>Término</dt>
            <dd>{date(result.finished_at)}</dd>
            <dt>Código de saída</dt>
            <dd>{result.exit_code ?? 'Não informado pelo servidor'}</dd>
          </dl>
          <h3>Saída padrão</h3>
          <pre className="json-block">{result.stdout || JSON.stringify(result.result, null, 2)}</pre>
          {result.stderr && (
            <>
              <h3>Saída de erro</h3>
              <pre>{result.stderr}</pre>
            </>
          )}
          <h3>Proveniência</h3>
          <pre className="json-block">{JSON.stringify(result.provenance, null, 2)}</pre>
        </article>
      )}
    </>
  );
}
