/** Projects home (design "5 · Projects"): saved-in-this-browser projects, import, export. */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store/useStore';
import { listProjects, type ProjectSummary } from '../persistence/db';
import { Icon, Logo } from './Icon';
import { Segmented, TextInput } from './controls';
import { duplicateProjectById, exportProjectById, importProjectFile, newProject, openProject, removeProject, renameProjectById } from './actions';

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

export function ProjectsPage() {
  const current = useStore((s) => s.project.id);
  const [rows, setRows] = useState<ProjectSummary[]>([]);
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => void listProjects().then(setRows);
  useEffect(refresh, []);
  const sorted = sort === 'name' ? [...rows].sort((a, b) => a.name.localeCompare(b.name)) : rows;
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
            <span className="brand">Woodler</span>
            <span className="soft small">Design it in wood before you cut it</span>
          </div>
        </div>
        <span className="grow" />
        <button className="btn big" onClick={() => fileRef.current?.click()}>
          <Icon name="import" /> <span className="hide-phone">Import file</span>
        </button>
        <button className="btn big primary" onClick={() => void newProject()} data-testid="new-project">
          <Icon name="plus" stroke={2} /> New project
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          data-testid="import-input"
          onChange={(e) => {
            onFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </header>

      <div className="info-banner">
        <Icon name="device" size={22} />
        <span className="grow">
          <b>Projects are saved in this browser, on this device.</b> Clearing site data deletes them. Export a file to back up or to open on another device.
        </span>
      </div>

      <section className="pp-section">
        <div className="row baseline">
          <h1 className="page-title">Projects</h1>
          <span className="soft small">{rows.length} on this device</span>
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

      <button className={`drop-zone ${dragOver ? 'over' : ''}`} onClick={() => fileRef.current?.click()}>
        <Icon name="drop" size={28} stroke={1.6} />
        <span className="col">
          <span className="strong ink">Drop a .woodler.json file to import it</span>
          <span className="small">Opens as a new project. Its components come with it.</span>
        </span>
      </button>
    </div>
  );
}
