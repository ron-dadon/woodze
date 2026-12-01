/** Projects home (design "5 · Projects"): saved-in-this-browser projects, import, export. */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store/useStore';
import { listCloudProjects, type ProjectSummary } from '../persistence/api';
import { beginSignIn, signOutAndReload } from '../persistence/autosave';
import { legacyProjects, moveLegacyProjects } from '../persistence/legacy';
import { Icon, Logo } from './Icon';
import { FilePickButton, Segmented, TextInput } from './controls';
import { duplicateProjectById, exportProject, exportProjectById, importProjectFile, newProject, openProject, removeProject, renameProjectById } from './actions';

function relTime(iso: string): string {
  const t = new Date(iso).getTime();
  const diff = Date.now() - t;
  const min = Math.round(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = new Date(t);
  const y = new Date(Date.now() - 86400000);
  if (d.toDateString() === y.toDateString()) return 'yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function ProjectCard({ row, current, onChange }: { row: ProjectSummary; current: boolean; onChange: () => void }) {
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);
  const meta = [`${row.parts ?? 0} parts`, row.components ? `${row.components} component${row.components > 1 ? 's' : ''}` : null, `edited ${relTime(row.updatedAt)}`]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className={`project-card ${current ? 'current' : ''}`}>
      <button className="pc-thumb" onClick={() => void openProject(row.id)} aria-label={`Open ${row.name}`} data-testid="open-project">
        {row.thumb ? <img src={row.thumb} alt="" /> : <Icon name="component" size={48} stroke={1.2} />}
      </button>
      <div className="pc-foot">
        <div className="col grow min0">
          {renaming ? (
            <TextInput
              className="inline-title"
              value={row.name}
              ariaLabel="Project name"
              onCommit={async (v) => {
                await renameProjectById(row.id, v);
                setRenaming(false);
                onChange();
              }}
            />
          ) : (
            <button className="pc-name" onClick={() => void openProject(row.id)}>
              {row.name}
            </button>
          )}
          <small className="soft">{meta}</small>
        </div>
        <div className="menu-anchor" ref={menuRef}>
          <button className={`icon-btn ${menu ? 'pressed' : ''}`} aria-label={`More actions for ${row.name}`} aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Icon name="more" />
          </button>
          {menu && (
            <div className="menu" role="menu" aria-label={row.name}>
              <button role="menuitem" onClick={() => (setMenu(false), void exportProjectById(row.id))}>
                <Icon name="export" /> Export file
              </button>
              <button role="menuitem" onClick={async () => (setMenu(false), await duplicateProjectById(row.id), onChange())}>
                <Icon name="copy" /> Duplicate
              </button>
              <button role="menuitem" onClick={() => (setMenu(false), setRenaming(true))}>
                <Icon name="edit" /> Rename
              </button>
              <div className="menu-sep" />
              <button
                role="menuitem"
                className="danger"
                onClick={async () => {
                  setMenu(false);
                  if (confirm(`Delete “${row.name}” from this browser? This cannot be undone.`)) {
                    await removeProject(row.id);
                    onChange();
                  }
                }}
              >
                <Icon name="trash" /> Delete
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Google "G" (brand colours), for the sign-in button. */
function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.2l7.8 6C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
      <path fill="#FBBC05" d="M10.5 28.8c-.5-1.4-.8-3-.8-4.8s.3-3.3.8-4.8l-7.8-6C1 16.5 0 20.1 0 24s1 7.5 2.7 10.8l7.8-6z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.7l-7.8 6C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}

function SignInButtons({ big }: { big?: boolean }) {
  const auth = useStore((s) => s.auth);
  return (
    <div className="row wrap gap-8">
      <button
        className={`btn ${big ? 'big' : ''} google-btn`}
        onClick={() => void beginSignIn('google')}
        disabled={!auth.google}
        title={auth.google ? undefined : 'Google sign-in isn’t configured on this server yet (docs/BACKEND.md)'}
        data-testid="google-signin"
      >
        <GoogleG /> Sign in with Google
      </button>
      {auth.devLogin && (
        <button className={`btn ${big ? 'big' : ''}`} onClick={() => void beginSignIn('dev')} title="Local development only: a fake account, no Google" data-testid="dev-signin">
          Dev sign-in
        </button>
      )}
    </div>
  );
}

function AccountMenu() {
  const user = useStore((s) => s.auth.user)!;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="menu-anchor" ref={ref}>
      <button className="account-chip" aria-label={`Account: ${user.email}`} aria-expanded={open} onClick={() => setOpen(!open)} data-testid="account">
        {user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>}
        <span className="hide-phone">{user.name}</span>
      </button>
      {open && (
        <div className="menu right" role="menu">
          <div className="menu-head">
            <b>{user.name}</b>
            <small className="soft">{user.email}</small>
          </div>
          <div className="menu-sep" />
          <button role="menuitem" onClick={() => void signOutAndReload()} data-testid="signout">
            <Icon name="back" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** Projects stored in this browser by versions before accounts (docs/BACKEND.md §6). */
function LegacyBanner() {
  const signedIn = useStore((s) => !!s.auth.user);
  const [count, setCount] = useState(0);
  const [moving, setMoving] = useState<string | null>(null);
  useEffect(() => void legacyProjects().then((r) => setCount(r.length)), []);
  if (!count) return null;
  const move = async (onDone: () => void) => {
    setMoving(`Moving 0 of ${count}…`);
    const failed = await moveLegacyProjects((d, t) => setMoving(`Moving ${d} of ${t}…`));
    setMoving(null);
    if (failed.length) useStore.getState().toast(`Couldn’t move ${failed.join(', ')} — they’re still in this browser. Try again.`, 'error');
    else useStore.getState().toast(`Moved ${count} project${count > 1 ? 's' : ''} into your account.`);
    setCount((await legacyProjects()).length);
    onDone();
  };
  return (
    <div className="info-banner legacy" data-testid="legacy-banner">
      <Icon name="device" size={22} />
      <span className="grow">
        <b>
          {count} project{count > 1 ? 's are' : ' is'} still stored in this browser
        </b>{' '}
        from before accounts. {signedIn ? 'Move them into your account to keep them.' : 'Sign in to move them into your account.'}
      </span>
      {signedIn ? (
        <button className="btn primary" disabled={!!moving} onClick={() => void move(() => window.dispatchEvent(new Event('woodze:projects-changed')))} data-testid="move-legacy">
          {moving ?? 'Move to my account'}
        </button>
      ) : null}
    </div>
  );
}

export function ProjectsPage() {
  const signedIn = useStore((s) => !!s.auth.user);
  return signedIn ? <CloudProjects /> : <SignedOutHome />;
}

/** Signed out: one project at a time, no list (docs/BACKEND.md §6). */
function SignedOutHome() {
  const current = useStore((s) => s.project);
  const saveState = useStore((s) => s.saveState);
  const [dragOver, setDragOver] = useState(false);
  return (
    <div
      className="projects-page"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const f = e.dataTransfer.files?.[0];
        if (f) void importProjectFile(f);
      }}
      data-testid="projects-page"
    >
      <header className="pp-header">
        <div className="row">
          <Logo />
          <div className="col">
            <span className="brand">Woodze</span>
            <span className="soft small">Design it in wood before you cut it</span>
          </div>
        </div>
        <span className="grow" />
        <SignInButtons />
      </header>

      <LegacyBanner />

      <section className="signin-card">
        <div className="col grow">
          <h1 className="page-title">Keep your projects</h1>
          <p className="soft">Sign in with Google to save projects to your account and open them on any device. Edits are saved as you go.</p>
        </div>
        <SignInButtons big />
      </section>

      <section className="pp-section">
        <div className="row baseline">
          <h2 className="section-title">Or work without an account</h2>
        </div>
        <p className="soft small no-account-note">
          Nothing is stored in this browser: you work on one project at a time and keep it by exporting a <span className="mono">.woodze.json</span> file. Open the file
          again later to continue.
        </p>
        <div className="project-grid">
          <div className="project-card current">
            <button className="pc-thumb" onClick={() => useStore.getState().set({ screen: 'editor' })} aria-label={`Continue ${current.name}`} data-testid="continue-project">
              <Icon name="component" size={48} stroke={1.2} />
            </button>
            <div className="pc-foot">
              <div className="col grow min0">
                <button className="pc-name" onClick={() => useStore.getState().set({ screen: 'editor' })}>
                  {current.name}
                </button>
                <small className="soft">{saveState === 'saved' ? 'Open in this tab' : 'Open in this tab · changes not exported'}</small>
              </div>
              <button className="icon-btn" aria-label="Export file" title="Export file" onClick={exportProject}>
                <Icon name="export" />
              </button>
            </div>
          </div>
          <button className="project-card new" onClick={() => void newProject()} data-testid="new-project">
            <span className="pc-thumb">
              <Icon name="plus" size={40} stroke={1.3} />
            </span>
            <span className="pc-foot col">
              <span className="strong">New project</span>
              <small className="soft">Replaces the one open in this tab</small>
            </span>
          </button>
          <button className="project-card new" onClick={() => void newProject(true)}>
            <span className="pc-thumb">
              <Icon name="component" size={40} stroke={1.3} />
            </span>
            <span className="pc-foot col">
              <span className="strong">Example: two stools</span>
              <small className="soft">Legs, aprons, mortise & tenon, a reusable component</small>
            </span>
          </button>
        </div>
      </section>

      <FilePickButton className={`drop-zone ${dragOver ? 'over' : ''}`} onFile={(f) => void importProjectFile(f)} testId="import-input">
        <Icon name="drop" size={28} stroke={1.6} />
        <span className="col">
          <span className="strong ink">Drop a .woodze.json file here, or tap to choose one</span>
          <span className="small">Opens it in this tab, replacing the current project.</span>
        </span>
      </FilePickButton>
    </div>
  );
}

function CloudProjects() {
  const current = useStore((s) => s.project.id);
  const user = useStore((s) => s.auth.user)!;
  const [rows, setRows] = useState<ProjectSummary[] | null>(null);
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const [dragOver, setDragOver] = useState(false);
  const refresh = () =>
    void listCloudProjects()
      .then(setRows)
      .catch((e) => {
        setRows([]);
        useStore.getState().toast(`Couldn’t load your projects: ${(e as Error).message}`, 'error');
      });
  useEffect(() => {
    refresh();
    const on = () => refresh();
    window.addEventListener('woodze:projects-changed', on);
    return () => window.removeEventListener('woodze:projects-changed', on);
  }, []);
  const list = rows ?? [];
  const sorted = sort === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : list;
  const onFiles = (files: FileList | null) => {
    const f = files?.[0];
    if (f) void importProjectFile(f);
  };

  return (
    <div
      className="projects-page"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        onFiles(e.dataTransfer.files);
      }}
      data-testid="projects-page"
    >
      <header className="pp-header">
        <div className="row">
          <Logo />
          <div className="col">
            <span className="brand">Woodze</span>
            <span className="soft small">Design it in wood before you cut it</span>
          </div>
        </div>
        <span className="grow" />
        <FilePickButton className="btn big" onFile={(f) => void importProjectFile(f)} testId="import-input">
          <Icon name="import" /> <span className="hide-phone">Import file</span>
        </FilePickButton>
        <button className="btn big primary" onClick={() => void newProject().then(refresh)} data-testid="new-project">
          <Icon name="plus" stroke={2} /> New project
        </button>
        <AccountMenu />
      </header>

      <LegacyBanner />

      <section className="pp-section">
        <div className="row baseline">
          <h1 className="page-title">Projects</h1>
          <span className="soft small">{rows === null ? 'Loading…' : `${list.length} in ${user.email}`}</span>
          <span className="grow" />
          <Segmented
            label="Sort"
            value={sort}
            options={[
              { value: 'recent', label: 'Recent' },
              { value: 'name', label: 'Name' },
            ]}
            onChange={setSort}
          />
        </div>
        <div className="project-grid">
          {sorted.map((r) => (
            <ProjectCard key={r.id} row={r} current={r.id === current} onChange={refresh} />
          ))}
          <button className="project-card new" onClick={() => void newProject(true).then(refresh)}>
            <span className="pc-thumb">
              <Icon name="component" size={40} stroke={1.3} />
            </span>
            <span className="pc-foot col">
              <span className="strong">Example: two stools</span>
              <small className="soft">Legs, aprons, mortise & tenon, a reusable component</small>
            </span>
          </button>
        </div>
      </section>

      <FilePickButton className={`drop-zone ${dragOver ? 'over' : ''}`} onFile={(f) => void importProjectFile(f)}>
        <Icon name="drop" size={28} stroke={1.6} />
        <span className="col">
          <span className="strong ink">Drop a .woodze.json file here, or tap to choose one</span>
          <span className="small">Adds it to your projects. Its components come with it.</span>
        </span>
      </FilePickButton>
    </div>
  );
}
