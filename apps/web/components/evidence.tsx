// SPDX-License-Identifier: MIT
'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { API, ApiError, api, date, download, items, mutate, query, type Row } from '../lib/api';
import { AnnotationEditor } from './annotation';
import { Button, Empty, ErrorBox, Field, Loading, Modal, Pager, ResourceSelect, Table, useData } from './ui';

const accepted = '.png,.jpg,.jpeg,.webp,.gif,.txt,.json,.csv,.log,.pcap,.pcapng,.pdf,.zip';
const mimeByExtension: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  txt: 'text/plain',
  log: 'text/plain',
  json: 'application/json',
  csv: 'text/csv',
  pcap: 'application/vnd.tcpdump.pcap',
  pcapng: 'application/x-pcapng',
  pdf: 'application/pdf',
  zip: 'application/zip',
};
function bytes(value: number) {
  return value < 1024
    ? `${value} B`
    : value < 1024 * 1024
      ? `${(value / 1024).toFixed(1)} KiB`
      : `${(value / (1024 * 1024)).toFixed(1)} MiB`;
}
function tags(value: string) {
  return [
    ...new Set(
      value
        .split(',')
        .map(s => s.trim())
        .filter(Boolean),
    ),
  ];
}
function captureInput(value?: string) {
  return value ? new Date(value).toISOString().slice(0, 16) : '';
}
function capturedISO(value: string) {
  return value ? new Date(value + ':00Z').toISOString() : null;
}

export function useAuthenticatedBlob(path: string, enabled = true) {
  const [url, setURL] = useState(''),
    [error, setError] = useState<unknown>(),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!enabled || !path) {
      setURL('');
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    let blobURL = '';
    setURL('');
    setLoading(true);
    setError(undefined);
    fetch(API + path, { credentials: 'include', signal: controller.signal })
      .then(async response => {
        if (!response.ok) {
          const data = await response.json().catch(() => ({ detail: response.statusText }));
          throw new ApiError(
            response.status,
            typeof data.detail === 'string' ? data.detail : data.error?.message || 'Arquivo indisponível',
          );
        }
        return response.blob();
      })
      .then(blob => {
        if (controller.signal.aborted) return;
        blobURL = URL.createObjectURL(blob);
        setURL(blobURL);
        setLoading(false);
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setError(error);
          setLoading(false);
        }
      });
    return () => {
      controller.abort();
      if (blobURL) URL.revokeObjectURL(blobURL);
    };
  }, [path, enabled]);
  return { url, error, loading };
}
export function EvidenceImage({
  evidence,
  thumbnail = false,
  versionId,
}: {
  evidence: Row;
  thumbnail?: boolean;
  versionId?: string;
}) {
  const visual = String(evidence.mime_type).startsWith('image/');
  const path =
    `/evidences/${evidence.id}` +
    (versionId ? `/versions/${versionId}/download` : thumbnail ? '/thumbnail' : '/download');
  const blob = useAuthenticatedBlob(path, visual);
  if (!visual)
    return (
      <div className="file-preview" aria-label={`Arquivo ${evidence.mime_type}`}>
        <span>{evidence.extension?.toUpperCase() || 'ARQUIVO'}</span>
        <small>{bytes(evidence.size || 0)}</small>
      </div>
    );
  return (
    <div className="evidence-preview">
      {blob.loading ? (
        <Loading />
      ) : blob.url ? (
        <img src={blob.url} alt={evidence.description || evidence.name} loading="lazy" />
      ) : null}
      <ErrorBox error={blob.error} />
    </div>
  );
}

export function EvidenceWorkspace({ initialId, onOpen }: { initialId?: string; onOpen?: (id: string) => void }) {
  const [selected, setSelected] = useState(initialId || ''),
    [page, setPage] = useState(1),
    [mode, setMode] = useState<'gallery' | 'list'>('gallery');
  const [q, setQ] = useState(''),
    [tag, setTag] = useState(''),
    [team, setTeam] = useState(''),
    [challenge, setChallenge] = useState(''),
    [mime, setMime] = useState(''),
    [sort, setSort] = useState('newest');
  const [upload, setUpload] = useState<File[] | null>(null),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [comparison, setComparison] = useState<string[]>([]),
    [showComparison, setShowComparison] = useState(false);
  const client = useQueryClient(),
    dragging = useRef('');
  const path =
    '/evidences?' +
    query({ page, page_size: 24, q, tag, team_id: team, challenge_id: challenge, mime_type: mime, sort });
  const data = useData(path);
  const rows = items(data.data);
  useEffect(() => {
    if (initialId) setSelected(initialId);
  }, [initialId]);
  function open(id: string) {
    setSelected(id);
    onOpen?.(id);
  }
  function filter(set: (value: string) => void, value: string) {
    set(value);
    setPage(1);
  }
  function compare(id: string) {
    setComparison(previous => (previous.includes(id) ? previous.filter(v => v !== id) : [...previous.slice(-1), id]));
  }
  async function reorder(source: string, target: string) {
    if (sort !== 'manual' || source === target) return;
    const order = [...rows];
    const sourceIndex = order.findIndex(r => r.id === source),
      targetIndex = order.findIndex(r => r.id === target);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const [moved] = order.splice(sourceIndex, 1);
    order.splice(targetIndex, 0, moved);
    setBusy(true);
    setError(undefined);
    try {
      for (let index = 0; index < order.length; index++) {
        const row = order[index],
          rank = (page - 1) * 24 + index;
        if (row.metadata?.manual_order !== rank)
          await mutate('/evidences/' + row.id, 'PATCH', {
            expected_version: row.version,
            metadata: { ...row.metadata, manual_order: rank },
          });
      }
    } catch (e) {
      setError(e);
    } finally {
      await client.invalidateQueries();
      setBusy(false);
    }
  }
  if (selected) return <EvidenceDetail id={selected} onBack={() => setSelected('')} />;
  return (
    <>
      <div className="toolbar">
        <div className="actions">
          <Button variant="primary" onClick={() => setUpload([])}>
            + Enviar evidências
          </Button>
          <Button variant={mode === 'gallery' ? 'active' : ''} onClick={() => setMode('gallery')}>
            Galeria
          </Button>
          <Button variant={mode === 'list' ? 'active' : ''} onClick={() => setMode('list')}>
            Lista
          </Button>
          <Button disabled={comparison.length !== 2} onClick={() => setShowComparison(true)}>
            Comparar {comparison.length}/2
          </Button>
        </div>
      </div>
      <div className="filter-grid">
        <Field label="Pesquisar evidências">
          <input
            value={q}
            onChange={e => filter(setQ, e.target.value)}
            placeholder="Nome, descrição ou origem"
            maxLength={300}
          />
        </Field>
        <Field label="Tag">
          <input value={tag} onChange={e => filter(setTag, e.target.value)} maxLength={80} />
        </Field>
        <ResourceSelect
          path="/teams?page_size=100"
          label="Filtrar equipe"
          value={team}
          onChange={v => {
            filter(setTeam, v);
            setChallenge('');
          }}
        />
        <ResourceSelect
          path={'/challenges?' + query({ team_id: team, page_size: 100 })}
          label="Filtrar desafio"
          value={challenge}
          onChange={v => filter(setChallenge, v)}
        />
        <Field label="Tipo de arquivo">
          <select value={mime} onChange={e => filter(setMime, e.target.value)}>
            <option value="">Todos os tipos</option>
            {Object.entries(mimeByExtension)
              .filter(([ext]) => ext !== 'jpeg' && ext !== 'log')
              .map(([ext, m]) => (
                <option key={ext} value={m}>
                  {ext.toUpperCase()}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Ordenação">
          <select value={sort} onChange={e => filter(setSort, e.target.value)}>
            <option value="newest">Recebidas recentemente</option>
            <option value="oldest">Recebidas primeiro</option>
            <option value="name">Nome</option>
            <option value="manual">Manual (arraste as evidências)</option>
          </select>
        </Field>
      </div>
      <ErrorBox error={error || data.error} />
      <div
        className="evidence-dropzone"
        onDragOver={e => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault();
        }}
        onDrop={e => {
          if (e.dataTransfer.files.length) {
            e.preventDefault();
            setUpload(Array.from(e.dataTransfer.files));
          }
        }}
      >
        {data.isPending ? (
          <Loading />
        ) : !rows.length ? (
          <Empty>Envie um arquivo ou arraste evidências para esta área.</Empty>
        ) : mode === 'gallery' ? (
          <div className="evidence-grid">
            {rows.map((row, index) => (
              <article
                key={row.id}
                className="panel evidence-card"
                draggable={sort === 'manual' && !busy}
                onDragStart={e => {
                  dragging.current = row.id;
                  e.dataTransfer.setData('application/ctf-evidence-id', row.id);
                }}
                onDragOver={e => {
                  if (sort === 'manual' && e.dataTransfer.types.includes('application/ctf-evidence-id'))
                    e.preventDefault();
                }}
                onDrop={e => {
                  if (e.dataTransfer.types.includes('application/ctf-evidence-id')) {
                    e.preventDefault();
                    void reorder(e.dataTransfer.getData('application/ctf-evidence-id'), row.id);
                  }
                }}
              >
                <button
                  className="evidence-open"
                  onClick={() => open(row.id)}
                  aria-label={`Abrir evidência ${row.name}`}
                >
                  <EvidenceImage evidence={row} thumbnail />
                  <strong>{row.name}</strong>
                </button>
                <p className="muted">
                  {bytes(row.size)} · v{row.version} · {row.visibility === 'team' ? 'Equipe' : 'Privada'}
                </p>
                <p className="muted">Recebida: {date(row.received_at)}</p>
                <div className="tags">
                  {row.tags?.map((t: string) => (
                    <span key={t}>{t}</span>
                  ))}
                </div>
                <label className="checkbox">
                  <input type="checkbox" checked={comparison.includes(row.id)} onChange={() => compare(row.id)} />
                  Comparar
                </label>
                {sort === 'manual' && (
                  <div className="actions">
                    <Button
                      aria-label={`Mover ${row.name} para cima`}
                      disabled={!index || busy}
                      onClick={() => reorder(row.id, rows[index - 1].id)}
                    >
                      ↑
                    </Button>
                    <Button
                      aria-label={`Mover ${row.name} para baixo`}
                      disabled={index === rows.length - 1 || busy}
                      onClick={() => reorder(row.id, rows[index + 1].id)}
                    >
                      ↓
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <Table
            rows={rows}
            columns={[
              { key: 'name', label: 'Nome' },
              { key: 'mime_type', label: 'Tipo' },
              { key: 'size', label: 'Tamanho', render: r => bytes(r.size) },
              { key: 'received_at', label: 'Recebido pelo servidor', render: r => date(r.received_at) },
              { key: 'captured_at', label: 'Captura declarada', render: r => date(r.captured_at) },
              { key: 'version', label: 'Versão' },
              {
                key: 'compare',
                label: 'Comparação',
                render: r => (
                  <input
                    type="checkbox"
                    aria-label={`Comparar ${r.name}`}
                    checked={comparison.includes(r.id)}
                    onChange={() => compare(r.id)}
                  />
                ),
              },
              {
                key: 'order',
                label: 'Ordem',
                render: r =>
                  sort === 'manual' ? (
                    <div className="actions">
                      <Button
                        disabled={rows.indexOf(r) === 0 || busy}
                        aria-label={`Mover ${r.name} para cima`}
                        onClick={() => reorder(r.id, rows[rows.indexOf(r) - 1].id)}
                      >
                        ↑
                      </Button>
                      <Button
                        disabled={rows.indexOf(r) === rows.length - 1 || busy}
                        aria-label={`Mover ${r.name} para baixo`}
                        onClick={() => reorder(r.id, rows[rows.indexOf(r) + 1].id)}
                      >
                        ↓
                      </Button>
                    </div>
                  ) : null,
              },
            ]}
            onOpen={r => open(r.id)}
          />
        )}
      </div>
      <Pager page={page} total={data.data?.total || 0} pageSize={24} onChange={setPage} />
      <p className="muted">
        Arquivos originais ficam protegidos. Captura declarada e recebimento pelo servidor são registrados
        separadamente.
      </p>
      {upload !== null && (
        <UploadEvidence
          files={upload}
          onClose={() => setUpload(null)}
          onComplete={async () => {
            await client.invalidateQueries();
            setUpload(null);
          }}
        />
      )}
      {showComparison && comparison.length === 2 && (
        <Modal title="Comparar evidências" onClose={() => setShowComparison(false)}>
          <div className="evidence-comparison">
            {comparison.map(id => (
              <ComparisonEvidence key={id} id={id} />
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

function UploadEvidence({
  files: initialFiles,
  onClose,
  onComplete,
}: {
  files: File[];
  onClose: () => void;
  onComplete: () => Promise<void>;
}) {
  const [files, setFiles] = useState(initialFiles),
    [form, setForm] = useState({
      description: '',
      origin: '',
      captured_at: '',
      tags: '',
      team_id: '',
      challenge_id: '',
      visibility: 'private',
    }),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState('');
  const put = (key: keyof typeof form, value: string) => setForm(previous => ({ ...previous, [key]: value }));
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    let done = 0;
    try {
      if (!files.length) throw new Error('Selecione pelo menos um arquivo.');
      for (const file of files) {
        setStatus(`Enviando ${done + 1}/${files.length}: ${file.name}`);
        const body = new FormData();
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        body.set(
          'file',
          new File([file], file.name, { type: mimeByExtension[ext] || file.type || 'application/octet-stream' }),
        );
        body.set('description', form.description);
        body.set('origin', form.origin);
        body.set('tags', JSON.stringify(tags(form.tags)));
        body.set('visibility', form.visibility);
        if (form.team_id) body.set('team_id', form.team_id);
        if (form.challenge_id) body.set('challenge_id', form.challenge_id);
        if (form.captured_at) body.set('captured_at', capturedISO(form.captured_at)!);
        await api('/evidences', { method: 'POST', body });
        done++;
      }
      await onComplete();
    } catch (e) {
      setFiles(previous => previous.slice(done));
      setError(e);
      setStatus(done ? `${done} arquivo(s) recebido(s). Os restantes continuam selecionados.` : '');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="Enviar evidências"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form className="form-grid" onSubmit={submit}>
        <div
          className="evidence-dropzone"
          onDragOver={e => e.preventDefault()}
          onDrop={e => {
            e.preventDefault();
            if (!busy) setFiles(Array.from(e.dataTransfer.files));
          }}
        >
          <Field label="Arquivos (arraste ou selecione)">
            <input
              type="file"
              multiple
              accept={accepted}
              disabled={busy}
              onChange={e => setFiles(Array.from(e.target.files || []))}
            />
          </Field>
          {files.map((f, index) => (
            <p key={index}>
              {f.name} <small>{bytes(f.size)}</small>
            </p>
          ))}
        </div>
        <Field label="Origem da evidência">
          <input
            required
            maxLength={1000}
            value={form.origin}
            onChange={e => put('origin', e.target.value)}
            placeholder="Ex.: captura da VM do laboratório, console local"
          />
        </Field>
        <Field label="Descrição">
          <textarea maxLength={10000} value={form.description} onChange={e => put('description', e.target.value)} />
        </Field>
        <Field label="Horário de captura declarado (UTC, se conhecido)">
          <input type="datetime-local" value={form.captured_at} onChange={e => put('captured_at', e.target.value)} />
        </Field>
        <Field label="Tags (separadas por vírgula)">
          <input value={form.tags} onChange={e => put('tags', e.target.value)} />
        </Field>
        <ResourceSelect
          path="/teams?page_size=100"
          label="Equipe"
          value={form.team_id}
          onChange={value => {
            put('team_id', value);
            put('challenge_id', '');
            if (!value) put('visibility', 'private');
          }}
        />
        <ResourceSelect
          path={'/challenges?' + query({ team_id: form.team_id, page_size: 100 })}
          label="Desafio relacionado"
          value={form.challenge_id}
          onChange={value => put('challenge_id', value)}
        />
        <Field label="Visibilidade">
          <select value={form.visibility} onChange={e => put('visibility', e.target.value)}>
            <option value="private">Privada</option>
            <option value="team" disabled={!form.team_id}>
              Equipe
            </option>
          </select>
        </Field>
        <ErrorBox error={error} />
        <p role="status">{status}</p>
        <Button variant="primary" disabled={busy || !files.length}>
          {busy ? 'Enviando…' : 'Enviar e preservar originais'}
        </Button>
        <p className="muted">
          ZIP depende da política da instalação. O horário de recebimento, o tipo real e o SHA-256 são registrados pelo
          servidor.
        </p>
      </form>
    </Modal>
  );
}

function EvidenceDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const data = useData('/evidences/' + id),
    versions = useData(`/evidences/${id}/versions?page_size=100`),
    [tab, setTab] = useState('view'),
    [editing, setEditing] = useState(false),
    [error, setError] = useState<unknown>(),
    [compareVersion, setCompareVersion] = useState('');
  const client = useQueryClient(),
    row = data.data;
  const blob = useAuthenticatedBlob(
    `/evidences/${id}/download`,
    tab === 'annotate' && !!row && row.mime_type?.startsWith('image/'),
  );
  const versionRows = items(versions.data).filter(r => r.kind !== 'thumbnail');
  async function refresh() {
    await client.invalidateQueries();
    await data.refetch();
    await versions.refetch();
  }
  async function remove() {
    if (!row || !confirm('Excluir a evidência? Os originais serão preservados conforme a política de retenção.'))
      return;
    try {
      await mutate(`/evidences/${id}?expected_version=${row.version}`, 'DELETE');
      await client.invalidateQueries();
      onBack();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <>
      <div className="toolbar">
        <Button onClick={onBack}>← Galeria</Button>
        {row && (
          <div className="actions">
            <Button onClick={() => download(`/evidences/${id}/download`)}>Baixar original</Button>
            <Button onClick={() => setEditing(true)}>Editar metadados</Button>
            <Button variant="danger" onClick={remove}>
              Excluir
            </Button>
          </div>
        )}
      </div>
      <ErrorBox error={error || data.error} />
      {data.isPending ? (
        <Loading />
      ) : row ? (
        <>
          <div className="panel">
            <h2>{row.name}</h2>
            <p>{row.description}</p>
            <div className="evidence-facts">
              <span>
                <strong>Captura declarada:</strong> {date(row.captured_at)}
              </span>
              <span>
                <strong>Recebimento pelo servidor:</strong> {date(row.received_at)}
              </span>
              <span>
                <strong>Origem:</strong> {row.origin || 'Não informada'}
              </span>
              <span>
                <strong>Tipo:</strong> {row.mime_type}
              </span>
              <span>
                <strong>Tamanho:</strong> {bytes(row.size)}
              </span>
              <span>
                <strong>Versão:</strong> {row.version}
              </span>
              <span>
                <strong>Visibilidade:</strong> {row.visibility === 'team' ? 'Equipe' : 'Privada'}
              </span>
            </div>
            <p className="hash">
              <strong>SHA-256 original:</strong> <code>{row.sha256}</code>
            </p>
            <div className="tags">
              {row.tags?.map((tag: string) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          </div>
          <div className="tabs" role="tablist" aria-label="Evidência">
            {[
              ['view', 'Visualizar'],
              ['annotate', 'Anotar'],
              ['versions', 'Versões e comparação'],
              ['timeline', 'Timeline'],
              ['link', 'Vincular a writeup'],
            ]
              .filter(([key]) => key !== 'annotate' || row.mime_type.startsWith('image/'))
              .map(([key, label]) => (
                <Button
                  key={key}
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  variant={tab === key ? 'active' : ''}
                >
                  {label}
                </Button>
              ))}
          </div>
          {tab === 'view' && (
            <div className="panel">
              {row.mime_type.startsWith('image/') ? (
                <EvidenceImage evidence={row} />
              ) : (
                <>
                  <EvidenceImage evidence={row} />
                  <TextEvidence evidence={row} />
                  <p className="muted">
                    PDF, capturas de rede e arquivos compactados ficam disponíveis para download autenticado.
                  </p>
                </>
              )}
            </div>
          )}
          {tab === 'annotate' && (
            <div className="panel">
              <ErrorBox error={blob.error} />
              {blob.loading ? (
                <Loading />
              ) : blob.url ? (
                <AnnotationEditor key={row.id} evidence={row} originalURL={blob.url} onSaved={refresh} />
              ) : null}
            </div>
          )}
          {tab === 'versions' && (
            <div className="panel">
              <ErrorBox error={versions.error} />
              <Table
                rows={versionRows}
                columns={[
                  { key: 'version', label: 'Versão' },
                  { key: 'kind', label: 'Tipo', render: r => (r.kind === 'original' ? 'Original' : 'Anotada') },
                  { key: 'created_at', label: 'Criação (servidor)', render: r => date(r.created_at) },
                  { key: 'sha256', label: 'SHA-256', render: r => <code className="hash">{r.sha256}</code> },
                  {
                    key: 'download',
                    label: 'Arquivo',
                    render: r => (
                      <Button onClick={() => download(`/evidences/${id}/versions/${r.id}/download`)}>
                        Baixar versão {r.version}
                      </Button>
                    ),
                  },
                ]}
                onOpen={r => setCompareVersion(r.id)}
              />
              {row.mime_type.startsWith('image/') && versionRows.some(r => r.kind === 'annotated') && (
                <>
                  <Field label="Comparar original com versão">
                    <select value={compareVersion} onChange={e => setCompareVersion(e.target.value)}>
                      <option value="">Selecione uma versão anotada</option>
                      {versionRows
                        .filter(r => r.kind === 'annotated')
                        .map(r => (
                          <option key={r.id} value={r.id}>
                            Versão {r.version} · {date(r.created_at)}
                          </option>
                        ))}
                    </select>
                  </Field>
                  {compareVersion && (
                    <div className="evidence-comparison">
                      <div>
                        <h3>Original imutável</h3>
                        <EvidenceImage evidence={row} />
                      </div>
                      <div>
                        <h3>Versão derivada</h3>
                        <EvidenceImage evidence={row} versionId={compareVersion} />
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          {tab === 'timeline' && <Timeline evidenceId={id} />}
          {tab === 'link' && <LinkEvidence evidence={row} onSaved={refresh} />}
          {editing && (
            <MetadataForm
              evidence={row}
              onClose={() => setEditing(false)}
              onSaved={async () => {
                await refresh();
                setEditing(false);
              }}
            />
          )}
        </>
      ) : null}
    </>
  );
}

function TextEvidence({ evidence }: { evidence: Row }) {
  const [text, setText] = useState(''),
    [error, setError] = useState<unknown>();
  const allowed =
    ['text/plain', 'text/csv', 'application/json'].includes(evidence.mime_type) && evidence.size <= 512 * 1024;
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    fetch(`${API}/evidences/${evidence.id}/download`, { credentials: 'include', signal: controller.signal })
      .then(async r => {
        if (!r.ok) throw new Error('Não foi possível carregar a evidência.');
        return r.text();
      })
      .then(setText)
      .catch(e => {
        if (!controller.signal.aborted) setError(e);
      });
    return () => controller.abort();
  }, [allowed, evidence.id]);
  return allowed ? (
    <>
      <ErrorBox error={error} />
      <pre className="evidence-text">{text}</pre>
    </>
  ) : null;
}

function MetadataForm({
  evidence,
  onClose,
  onSaved,
}: {
  evidence: Row;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState({
    name: evidence.name,
    description: evidence.description,
    origin: evidence.origin,
    captured_at: captureInput(evidence.captured_at),
    tags: (evidence.tags || []).join(', '),
    metadata: JSON.stringify(evidence.metadata || {}, null, 2),
    visibility: evidence.visibility,
  });
  const [version, setVersion] = useState(evidence.version),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [conflict, setConflict] = useState(false),
    [remote, setRemote] = useState<Row | null>(null);
  const put = (key: keyof typeof form, value: string) => setForm(previous => ({ ...previous, [key]: value }));
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const metadata = JSON.parse(form.metadata);
      if (!metadata || Array.isArray(metadata) || typeof metadata !== 'object')
        throw new Error('Metadados devem ser um objeto JSON.');
      await mutate('/evidences/' + evidence.id, 'PATCH', {
        expected_version: version,
        name: form.name,
        description: form.description,
        origin: form.origin,
        captured_at: capturedISO(form.captured_at),
        tags: tags(form.tags),
        metadata,
        visibility: form.visibility,
      });
      await onSaved();
    } catch (e) {
      setError(e);
      if (e instanceof ApiError && e.status === 409) {
        setConflict(true);
        setRemote(await api('/evidences/' + evidence.id).catch(() => null));
      }
    } finally {
      setBusy(false);
    }
  }
  function rebase(load: boolean) {
    if (!remote) return;
    if (load)
      setForm({
        name: remote.name,
        description: remote.description,
        origin: remote.origin,
        captured_at: captureInput(remote.captured_at),
        tags: (remote.tags || []).join(', '),
        metadata: JSON.stringify(remote.metadata || {}, null, 2),
        visibility: remote.visibility,
      });
    setVersion(remote.version);
    setConflict(false);
    setError(undefined);
  }
  return (
    <Modal title="Editar metadados" onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <Field label="Nome">
          <input required maxLength={240} value={form.name} onChange={e => put('name', e.target.value)} />
        </Field>
        <Field label="Descrição">
          <textarea maxLength={10000} value={form.description} onChange={e => put('description', e.target.value)} />
        </Field>
        <Field label="Origem">
          <input maxLength={1000} value={form.origin} onChange={e => put('origin', e.target.value)} />
        </Field>
        <Field label="Captura declarada (UTC)">
          <input type="datetime-local" value={form.captured_at} onChange={e => put('captured_at', e.target.value)} />
        </Field>
        <Field label="Tags (separadas por vírgula)">
          <input value={form.tags} onChange={e => put('tags', e.target.value)} />
        </Field>
        <Field label="Visibilidade">
          <select value={form.visibility} onChange={e => put('visibility', e.target.value)}>
            <option value="private">Privada</option>
            <option value="team" disabled={!evidence.team_id}>
              Equipe
            </option>
          </select>
        </Field>
        <Field label="Metadados JSON">
          <textarea rows={6} value={form.metadata} onChange={e => put('metadata', e.target.value)} />
        </Field>
        <p className="muted">Dimensões, tamanho, tipo e hash do original permanecem protegidos.</p>
        <ErrorBox error={error} />
        {conflict && (
          <div className="conflict" role="alert">
            <p>Houve alteração concorrente. Seus valores foram preservados.</p>
            {remote && (
              <>
                <p>
                  Servidor: {remote.name} · v{remote.version} · {date(remote.updated_at)}
                </p>
                <Button type="button" onClick={() => rebase(true)}>
                  Carregar dados do servidor
                </Button>
                <Button type="button" onClick={() => rebase(false)}>
                  Manter meus dados e revisar
                </Button>
              </>
            )}
          </div>
        )}
        <Button variant="primary" disabled={busy || conflict}>
          {busy ? 'Salvando…' : `Salvar versão ${version + 1}`}
        </Button>
      </form>
    </Modal>
  );
}

function ComparisonEvidence({ id }: { id: string }) {
  const data = useData('/evidences/' + id);
  if (data.isPending) return <Loading />;
  const row = data.data;
  return (
    <article>
      <ErrorBox error={data.error} />
      {row && (
        <>
          <h3>{row.name}</h3>
          <EvidenceImage evidence={row} />
          <p>Captura declarada: {date(row.captured_at)}</p>
          <p>Recebida pelo servidor: {date(row.received_at)}</p>
          <p>Origem: {row.origin || '—'}</p>
          <code className="hash">{row.sha256}</code>
        </>
      )}
    </article>
  );
}

function LinkEvidence({ evidence, onSaved }: { evidence: Row; onSaved: () => Promise<unknown> }) {
  const [writeup, setWriteup] = useState(''),
    [section, setSection] = useState(''),
    [position, setPosition] = useState(0),
    [error, setError] = useState<unknown>(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const doc = useData('/writeups/' + writeup, !!writeup);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await mutate(`/writeups/${writeup}/evidences`, 'POST', {
        evidence_id: evidence.id,
        section_id: section || null,
        position,
      });
      setMessage('Evidência vinculada. O writeup recebeu uma nova revisão.');
      await onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="panel">
      <h3>Associar ao documento</h3>
      <form className="form-grid" onSubmit={submit}>
        <ResourceSelect
          path={'/writeups?' + query({ team_id: evidence.team_id, page_size: 100 })}
          label="Writeup"
          value={writeup}
          onChange={id => {
            setWriteup(id);
            setSection('');
            setMessage('');
          }}
        />
        <Field label="Seção específica">
          <select value={section} onChange={e => setSection(e.target.value)}>
            <option value="">Documento inteiro</option>
            {doc.data?.document?.sections.map((s: Row) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Posição">
          <input
            type="number"
            min={0}
            max={10000}
            value={position}
            onChange={e => setPosition(Number(e.target.value))}
          />
        </Field>
        <ErrorBox error={error || doc.error} />
        {message && <p role="status">{message}</p>}
        <Button variant="primary" disabled={!writeup || busy}>
          {busy ? 'Vinculando…' : 'Vincular evidência'}
        </Button>
      </form>
    </article>
  );
}

const eventLabels: Record<string, string> = {
  upload: 'Upload recebido',
  annotation: 'Anotações salvas',
  version_created: 'Versão derivada criada',
  metadata_updated: 'Metadados alterados',
  inclusion: 'Incluída no writeup',
  association: 'Associada ao documento',
  association_removed: 'Associação removida',
  publication: 'Incluída em publicação',
  deleted: 'Excluída do workspace',
};
export function Timeline({ evidenceId, writeupId }: { evidenceId?: string; writeupId?: string } = {}) {
  const [page, setPage] = useState(1),
    [filter, setFilter] = useState(''),
    [document, setDocument] = useState('');
  const path =
    '/timeline?' + query({ evidence_id: evidenceId || filter, writeup_id: writeupId || document, page, page_size: 30 });
  const data = useData(path);
  return (
    <section className="panel">
      <h2>Timeline de evidências</h2>
      {!evidenceId && !writeupId && (
        <div className="filter-grid">
          <ResourceSelect
            path="/evidences?page_size=100"
            label="Evidência"
            value={filter}
            onChange={id => {
              setFilter(id);
              setPage(1);
            }}
          />
          <ResourceSelect
            path="/writeups?page_size=100"
            label="Writeup"
            value={document}
            onChange={id => {
              setDocument(id);
              setPage(1);
            }}
          />
        </div>
      )}
      <ErrorBox error={data.error} />
      {data.isPending ? (
        <Loading />
      ) : !items(data.data).length ? (
        <Empty>Nenhum evento registrado.</Empty>
      ) : (
        <ol className="timeline-list">
          {items(data.data).map((event: Row) => (
            <li key={event.id}>
              <div>
                <strong>{eventLabels[event.event_type] || event.event_type}</strong>
                <time dateTime={event.created_at}>{date(event.created_at)} · registrado pelo servidor</time>
              </div>
              <p className="muted">
                Evidência <code>{event.evidence_id}</code> · autor <code>{event.actor_id}</code>
              </p>
              {event.details?.captured_at_declared && (
                <p>Captura declarada: {date(event.details.captured_at_declared)}</p>
              )}
              {event.details?.received_at_server && (
                <p>Recebimento pelo servidor: {date(event.details.received_at_server)}</p>
              )}
              {event.details?.version && <p>Versão {event.details.version}</p>}
              {event.details?.sha256 && <code className="hash">SHA-256: {event.details.sha256}</code>}
              {event.details?.fields && <p>Campos: {event.details.fields.join(', ')}</p>}
              {event.details?.writeup_id && (
                <p>
                  Writeup: <code>{event.details.writeup_id}</code>
                  {event.details.section_id && (
                    <>
                      {' '}
                      · seção <code>{event.details.section_id}</code>
                    </>
                  )}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
      <Pager page={page} total={data.data?.total || 0} pageSize={30} onChange={setPage} />
      <p className="muted">
        Eventos usam o horário recebido pelo servidor. A captura é uma informação declarada pelo autor e pode ser
        anterior ao upload.
      </p>
    </section>
  );
}
