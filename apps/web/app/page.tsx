// SPDX-License-Identifier: MIT
'use client';
import { useCallback, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Trophy,
  Flag,
  FilePenLine,
  Images,
  History,
  Files,
  Library,
  Users,
  Bot,
  Search,
  Settings,
  Shield,
  Terminal,
  Bell,
  Menu,
  Sun,
  Moon,
  LogOut,
  X,
} from 'lucide-react';
import { api, ApiError, mutate, setCsrf, type Row, type User } from '../lib/api';
import { clearLocalDrafts } from '../lib/editor-document';
import { Auth } from '../components/auth';
import { Dashboard, Resources } from '../components/resources';
import { WriteupStudio } from '../components/editor';
import { EvidenceWorkspace, Timeline } from '../components/evidence';
import { Teams } from '../components/teams';
import { Templates } from '../components/templates';
import { SearchWorkspace } from '../components/search';
import { SettingsWorkspace, Administration, Notifications } from '../components/settings';
import { Assistant } from '../components/ai';
import { KaliWorkspace } from '../components/kali';
import { Markdown } from '../components/markdown';
import { Button, ErrorBox, Loading } from '../components/ui';

const pages = [
  ['dashboard', 'Dashboard', LayoutDashboard],
  ['competitions', 'Competições', Trophy],
  ['challenges', 'Desafios', Flag],
  ['writeups', 'Writeup Studio', FilePenLine],
  ['evidences', 'Evidências', Images],
  ['timeline', 'Timeline', History],
  ['templates', 'Templates', Files],
  ['library', 'Biblioteca', Library],
  ['teams', 'Times', Users],
  ['ai', 'IA Assistente', Bot],
  ['kali', 'Kali MCP', Terminal],
  ['search', 'Pesquisa', Search],
  ['settings', 'Configurações', Settings],
  ['admin', 'Administração', Shield],
] as const;
export default function Home() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 15000, retry: 1, refetchOnWindowFocus: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <Workspace />
    </QueryClientProvider>
  );
}
function Workspace() {
  const [user, setUser] = useState<User | null>(null),
    [checking, setChecking] = useState(true),
    [error, setError] = useState<unknown>(),
    [page, setPage] = useState('dashboard'),
    [recordId, setRecordId] = useState(''),
    [menu, setMenu] = useState(false),
    [notifications, setNotifications] = useState(false),
    [theme, setTheme] = useState('dark'),
    [notice, setNotice] = useState(''),
    [publication, setPublication] = useState<Row | null>(null);
  const client = useQueryClient();
  const open = useCallback((next: string, id = '') => {
    setPage(next);
    setRecordId(id);
    setMenu(false);
    window.history.replaceState(null, '', '#' + next + (id ? '/' + id : ''));
  }, []);
  useEffect(() => {
    const stored = localStorage.getItem('ctf-theme') || 'dark';
    setTheme(stored);
    document.documentElement.dataset.theme = stored;
    const hash = location.hash.slice(1).split('/');
    if (pages.some(([key]) => key === hash[0])) {
      setPage(hash[0]);
      setRecordId(hash[1] || '');
    }
    const params = new URLSearchParams(location.search);
    const publicId = params.get('publication');
    if (publicId) {
      api('/public/writeups/' + encodeURIComponent(publicId))
        .then(setPublication)
        .catch(setError)
        .finally(() => setChecking(false));
      return;
    }
    api('/auth/me')
      .then(data => {
        setCsrf(data.csrf_token);
        setUser(data.user);
      })
      .catch(e => {
        if (!(e instanceof ApiError && e.status === 401)) setError(e);
      })
      .finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        open('search');
      }
      if (e.key === 'Escape') setMenu(false);
    }
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  }, [open]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem('ctf-theme', next);
  };
  async function logout() {
    try {
      await mutate('/auth/logout', 'POST');
      clearLocalDrafts();
      setCsrf('');
      setUser(null);
      client.clear();
      setNotice('Sessão encerrada');
    } catch (e) {
      setError(e);
    }
  }
  if (checking)
    return (
      <main className="centered">
        <Loading />
      </main>
    );
  if (publication)
    return (
      <main className="public-document">
        <article className="panel paper">
          <p className="eyebrow">PUBLICAÇÃO · VERSÃO {publication.version}</p>
          <h1>{publication.title}</h1>
          <p className="muted">Snapshot revisado, separado do documento original.</p>
          {publication.document.sections.map((section: Row) => (
            <section key={section.id} id={section.id}>
              <h2>{section.title}</h2>
              <Markdown value={section.markdown} publicationId={publication.id} />
            </section>
          ))}
        </article>
      </main>
    );
  if (new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search).has('publication'))
    return (
      <main className="centered">
        <ErrorBox error={error} />
      </main>
    );
  if (!user)
    return (
      <>
        <ErrorBox error={error} />
        <Auth
          onSession={next => {
            setUser(next);
            setError(undefined);
            open('dashboard');
          }}
        />
      </>
    );
  const label = pages.find(([key]) => key === page)?.[1] || 'Workspace';
  const body =
    page === 'dashboard' ? (
      <Dashboard open={open} />
    ) : page === 'competitions' || page === 'challenges' ? (
      <Resources kind={page} initialId={recordId} />
    ) : page === 'writeups' ? (
      <WriteupStudio user={user} initialId={recordId} onOpenEvidence={id => open('evidences', id)} />
    ) : page === 'evidences' ? (
      <EvidenceWorkspace initialId={recordId} />
    ) : page === 'timeline' ? (
      <Timeline />
    ) : page === 'teams' ? (
      <Teams user={user} />
    ) : page === 'templates' ? (
      <Templates />
    ) : page === 'library' || page === 'search' ? (
      <SearchWorkspace open={open} library={page === 'library'} />
    ) : page === 'ai' ? (
      <Assistant />
    ) : page === 'kali' ? (
      <KaliWorkspace onOpenEvidence={id => open('evidences', id)} />
    ) : page === 'settings' ? (
      <SettingsWorkspace user={user} />
    ) : page === 'admin' && user.is_admin ? (
      <Administration />
    ) : (
      <ErrorBox error="Página indisponível para seu perfil" />
    );
  return (
    <div className="app-shell">
      <a className="skip-link" href="#workspace-main">
        Pular para conteúdo
      </a>
      {menu && <button className="sidebar-overlay" aria-label="Fechar menu" onClick={() => setMenu(false)} />}
      <aside className={'sidebar ' + (menu ? 'is-open' : '')}>
        <div className="brand">
          <span aria-hidden="true">◈</span>
          <div>
            Writeup Studio<small>Writeup workspace</small>
          </div>
          <Button className="mobile-only" aria-label="Fechar navegação" onClick={() => setMenu(false)}>
            <X size={18} />
          </Button>
        </div>
        <nav aria-label="Navegação principal">
          {pages
            .filter(([key]) => key !== 'admin' || user.is_admin)
            .map(([key, title, Icon]) => (
              <button
                key={key}
                type="button"
                className={page === key ? 'active' : ''}
                aria-current={page === key ? 'page' : undefined}
                onClick={() => open(key)}
              >
                <Icon size={18} aria-hidden="true" />
                <span>{title}</span>
              </button>
            ))}
        </nav>
        <div className="user-card">
          <span className="avatar" aria-hidden="true">
            {user.name.slice(0, 2).toUpperCase()}
          </span>
          <div>
            <strong>{user.name}</strong>
            <small>{user.email}</small>
          </div>
        </div>
        <div className="sidebar-actions">
          <Button onClick={toggleTheme} aria-label={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}>
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </Button>
          <Button onClick={logout}>
            <LogOut size={17} /> Sair
          </Button>
        </div>
      </aside>
      <div className="workspace-content">
        <header className="workspace-header">
          <div className="header-title">
            <Button className="mobile-only" onClick={() => setMenu(true)} aria-label="Abrir navegação">
              <Menu size={20} />
            </Button>
            <div>
              <p className="eyebrow">WORKSPACE / {label.toUpperCase()}</p>
              <h1>{label}</h1>
            </div>
          </div>
          <div className="actions">
            <Button onClick={() => open('search')} aria-label="Pesquisar (Control K)">
              <Search size={17} />
              <span className="desktop-only">Pesquisar · Ctrl K</span>
            </Button>
            <Button aria-label="Abrir notificações" onClick={() => setNotifications(true)}>
              <Bell size={18} />
            </Button>
          </div>
        </header>
        <main id="workspace-main" className="workspace-main" tabIndex={-1}>
          <ErrorBox error={error} />
          {body}
        </main>
        <footer className="workspace-footer">Writeup Studio · MIT · Documentação com proveniência</footer>
      </div>
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      {notifications && <Notifications onClose={() => setNotifications(false)} open={open} />}
    </div>
  );
}
