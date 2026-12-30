// SPDX-License-Identifier: MIT
'use client';
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, download, mutate, type Row } from '../lib/api';
import { Button, ErrorBox, Field } from './ui';
export function ExportPanel({ writeup, onChanged }: { writeup: Row; onChanged?: () => void }) {
  const [format, setFormat] = useState('markdown'),
    [theme, setTheme] = useState('light'),
    [brand, setBrand] = useState('Writeup Studio'),
    [header, setHeader] = useState(''),
    [footer, setFooter] = useState(''),
    [cover, setCover] = useState(true),
    [evidences, setEvidences] = useState(false),
    [originals, setOriginals] = useState(false),
    [job, setJob] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(),
    [visibility, setVisibility] = useState('private'),
    [confirmPublic, setConfirmPublic] = useState(false),
    [publication, setPublication] = useState<Row>();
  const client = useQueryClient();
  const status = useQuery({
    queryKey: ['export', job],
    queryFn: () => api('/exports/' + job),
    enabled: !!job,
    refetchInterval: q => (['queued', 'running'].includes(q.state.data?.status) ? 1500 : false),
  });
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const row = await mutate('/writeups/' + writeup.id + '/exports', 'POST', {
        format,
        theme,
        brand,
        header,
        footer,
        cover,
        include_evidences: evidences,
        include_originals: originals,
      });
      setJob(row.id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  async function publish(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const row = await mutate('/writeups/' + writeup.id + '/publish', 'POST', {
        visibility,
        expected_version: writeup.version,
        confirm_public: visibility === 'public' && confirmPublic,
        evidence_ids: [],
      });
      setPublication(row);
      setConfirmPublic(false);
      await client.invalidateQueries();
      onChanged?.();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel export-panel">
      <h2>Exportação e publicação</h2>
      <ErrorBox error={error || status.error || status.data?.error} />
      <form className="form-grid" onSubmit={submit}>
        <Field label="Formato">
          <select value={format} onChange={e => setFormat(e.target.value)}>
            {[
              ['markdown', 'Markdown'],
              ['html', 'HTML'],
              ['pdf', 'PDF'],
              ['json', 'JSON estruturado'],
            ].map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tema da exportação">
          <select value={theme} onChange={e => setTheme(e.target.value)}>
            <option value="light">Claro</option>
            <option value="dark">Escuro</option>
          </select>
        </Field>
        <Field label="Marca">
          <input maxLength={160} value={brand} onChange={e => setBrand(e.target.value)} />
        </Field>
        <Field label="Cabeçalho">
          <input maxLength={240} value={header} onChange={e => setHeader(e.target.value)} />
        </Field>
        <Field label="Rodapé">
          <input maxLength={240} value={footer} onChange={e => setFooter(e.target.value)} />
        </Field>
        <label className="checkbox">
          <input type="checkbox" checked={cover} onChange={e => setCover(e.target.checked)} />
          Incluir capa
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={evidences}
            onChange={e => {
              setEvidences(e.target.checked);
              if (!e.target.checked) setOriginals(false);
            }}
          />
          Incluir evidências associadas (versões anotadas)
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            disabled={!evidences}
            checked={originals}
            onChange={e => setOriginals(e.target.checked)}
          />
          Incluir originais integrais autorizados no arquivo exportado
        </label>
        <Button variant="primary" disabled={busy}>
          Gerar exportação
        </Button>
      </form>
      {job && (
        <div className="notice" role="status">
          <p>Exportação: {status.data?.status || 'Carregando…'}</p>
          {status.data?.status === 'completed' ? (
            <Button onClick={() => download('/exports/' + job + '/download')}>Baixar arquivo</Button>
          ) : (
            ['queued', 'running'].includes(status.data?.status) && (
              <Button
                onClick={async () => {
                  try {
                    await mutate('/exports/' + job + '/cancel', 'POST');
                    await status.refetch();
                  } catch (e) {
                    setError(e);
                  }
                }}
              >
                Cancelar exportação
              </Button>
            )
          )}
        </div>
      )}
      <hr />
      <form className="form-grid" onSubmit={publish}>
        <h3>Publicar snapshot revisado</h3>
        <p className="muted">
          A publicação exige aprovação válida da versão atual por outro revisor. O documento original permanece
          protegido.
        </p>
        <Field label="Visibilidade da publicação">
          <select
            value={visibility}
            onChange={e => {
              setVisibility(e.target.value);
              setConfirmPublic(false);
            }}
          >
            <option value="private">Privada</option>
            {writeup.team_id && <option value="team">Equipe</option>}
            <option value="public">Pública</option>
          </select>
        </Field>
        {visibility === 'public' && (
          <label className="checkbox consent">
            <input
              type="checkbox"
              required
              checked={confirmPublic}
              onChange={e => setConfirmPublic(e.target.checked)}
            />
            Revisei todo o texto e confirmo que pode ser publicado publicamente.
          </label>
        )}
        <Button disabled={busy || (visibility === 'public' && !confirmPublic)}>
          Publicar versão {writeup.version}
        </Button>
      </form>
      {publication && (
        <div className="notice">
          <p>
            Snapshot criado: {publication.visibility} · versão {publication.version}
          </p>
          {publication.visibility === 'public' ? (
            <a href={'/?publication=' + publication.id} target="_blank" rel="noopener noreferrer">
              Abrir publicação pública
            </a>
          ) : (
            <Button
              onClick={async () => {
                try {
                  const snapshot = await api('/publications/' + publication.id);
                  const blob = URL.createObjectURL(
                    new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }),
                  );
                  const a = document.createElement('a');
                  a.href = blob;
                  a.download = 'publicacao.json';
                  a.click();
                  URL.revokeObjectURL(blob);
                } catch (e) {
                  setError(e);
                }
              }}
            >
              Baixar snapshot privado JSON
            </Button>
          )}
          <Button
            variant="danger"
            onClick={async () => {
              try {
                await mutate('/publications/' + publication.id, 'DELETE');
                setPublication(undefined);
                await client.invalidateQueries();
              } catch (e) {
                setError(e);
              }
            }}
          >
            Revogar publicação
          </Button>
        </div>
      )}
    </section>
  );
}
