/** Left slide-in panels: component Library (design "4 · Library") and the Scene outliner. */
import { useMemo, useState } from 'react';
import { useStore, useContextAssemblyId } from '../store/useStore';
import { flattenLeaves, getAssembly, leafAABB, unionBoxes } from '../model/geometry';
import { countUsages, renameDefinition } from '../model/project';
import { prettyLength } from '../model/units';
import type { AssemblyDef, Project } from '../model/types';
import { Icon } from './Icon';
import { TextInput } from './controls';
import { IsoBox } from './IsoPreview';
import { insertComponentDef, removeComponentDef } from './actions';
import { enterComponent } from '../viewport/interaction';

function countParts(project: Project, id: string, depth = 0): number {
  const d = project.definitions[id];
  if (!d || depth > 32) return 0;
  return d.kind === 'part' ? 1 : d.children.reduce((n, c) => n + countParts(project, c.defId, depth + 1), 0);
}

function countJoints(project: Project, id: string, depth = 0): number {
  const d = project.definitions[id];
  if (!d || d.kind !== 'assembly' || depth > 32) return 0;
  return d.joints.length + d.children.reduce((n, c) => n + countJoints(project, c.defId, depth + 1), 0);
}

function ComponentCard({ def }: { def: AssemblyDef }) {
  const project = useStore((s) => s.project);
  const commit = useStore((s) => s.commit);
  const uses = countUsages(project, def.id);
  const size = useMemo(() => {
    const bb = unionBoxes(flattenLeaves(project, def.id).map(leafAABB));
    return bb ? ([bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]] as [number, number, number]) : ([1, 1, 1] as [number, number, number]);
  }, [project, def.id]);
  const firstMaterial = useMemo(() => flattenLeaves(project, def.id)[0]?.def.material ?? 'pine', [project, def.id]);
  return (
    <div className="lib-card">
      <div className="lib-thumb">
        <IsoBox size={size} material={firstMaterial} width={52} height={52} outline="#6E5434" label={`${def.name} outline`} />
      </div>
      <div className="col grow min0">
        <TextInput className="inline-title" value={def.name} ariaLabel="Component name" onCommit={(v) => commit(renameDefinition(useStore.getState().project, def.id, v))} />
        <small className="soft">
          {countParts(project, def.id)} parts · {countJoints(project, def.id)} joints · {uses} in use
        </small>
      </div>
      <button className="icon-btn" aria-label={`Place a copy of ${def.name}`} title="Place a copy" onClick={() => insertComponentDef(def.id)} data-testid="insert-component">
        <Icon name="plus" />
      </button>
      {uses === 0 && (
        <button className="icon-btn" aria-label={`Delete ${def.name}`} title="Delete from library" onClick={() => removeComponentDef(def.id)}>
          <Icon name="trash" />
        </button>
      )}
    </div>
  );
}

function Library() {
  const project = useStore((s) => s.project);
  const [q, setQ] = useState('');
  const comps = Object.values(project.definitions).filter(
    (d): d is AssemblyDef => d.kind === 'assembly' && d.isComponent && d.name.toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <>
      <div className="search">
        <label htmlFor="lib-search" className="sr-only">
          Search components
        </label>
        <input id="lib-search" className="text-input" placeholder="Search components" value={q} onChange={(e) => setQ(e.target.value)} />
        <Icon name="search" size={18} />
      </div>
      <div className="lib-list">
        {!comps.length && <p className="empty">{q ? 'No matches.' : 'No components yet. Select parts and tap Component.'}</p>}
        {comps.map((d) => (
          <ComponentCard key={d.id} def={d} />
        ))}
      </div>
      <p className="hint">Tap + to place a copy. Its outer faces and edges snap and join like any part. Editing a component updates every copy.</p>
    </>
  );
}

function Scene() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const multi = useStore((s) => s.multiSelect);
  const asmId = useContextAssemblyId();
  const asm = getAssembly(project, asmId);
  return (
    <>
      {!asm.children.length && <p className="empty">Nothing here yet. Tap Add part.</p>}
      <div className="list-card scroll">
        {asm.children.map((c) => {
          const def = project.definitions[c.defId];
          const isComp = def?.kind === 'assembly';
          const sel = selection.includes(c.id);
          return (
            <div key={c.id} className={`list-row ${sel ? 'selected' : ''}`}>
              <button
                className="row-main"
                aria-pressed={sel}
                onClick={(e) => select([c.id], multi || e.shiftKey || e.metaKey || e.ctrlKey ? 'toggle' : 'replace')}
              >
                <Icon name={isComp ? 'component' : 'addPart'} size={18} />
                <span className="grow ellipsis">{c.name ?? def?.name}</span>
                {def?.kind === 'part' && (
                  <small className="mono soft">
                    {prettyLength(def.thickness, project.units, { suffix: false })}×{prettyLength(def.width, project.units, { suffix: false })}×
                    {prettyLength(def.length, project.units)}
                  </small>
                )}
              </button>
              {isComp && (
                <button className="icon-btn sm" aria-label="Edit component" onClick={() => enterComponent(c.id)}>
                  <Icon name="enter" size={18} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="hint">{asm.joints.length} joints at this level</p>
    </>
  );
}

export function SidePanel() {
  const panel = useStore((s) => s.leftPanel);
  const set = useStore((s) => s.set);
  if (!panel) return null;
  return (
    <aside className="side-panel" aria-label={panel === 'library' ? 'Component library' : 'Scene'}>
      <div className="row between">
        <h2 className="panel-title">{panel === 'library' ? 'Library' : 'Scene'}</h2>
        <button className="icon-btn" aria-label="Close panel" onClick={() => set({ leftPanel: null })}>
          <Icon name="close" />
        </button>
      </div>
      {panel === 'library' ? <Library /> : <Scene />}
    </aside>
  );
}
