import { useState } from 'react';
import { useStore, useContextAssemblyId } from '../store/useStore';
import { MATERIALS, PRESETS } from '../model/presets';
import { countUsages } from '../model/project';
import { getAssembly } from '../model/geometry';
import { formatLength } from '../model/units';
import { addPartFromSpec, addPreset, exitContext, insertComponentDef, removeComponentDef } from './actions';
import { enterComponent } from '../viewport/interaction';
import { LengthInput, TextInput } from './LengthInput';
import { Icon } from './Icon';
import type { PartType } from '../model/types';
import { renameDefinition } from '../model/project';

function AddTab() {
  const units = useStore((s) => s.project.units);
  const groups = [...new Set(PRESETS.map((p) => p.group))];
  const [custom, setCustom] = useState({ partType: 'board' as PartType, length: 600, width: 89, thickness: 19, material: 'pine' });
  return (
    <div className="tab-body">
      <p className="hint">Tap a size to add it. Drag pieces against each other — they snap to faces and edges.</p>
      {groups.map((g) => (
        <section key={g}>
          <h4>{g}</h4>
          <div className="preset-grid">
            {PRESETS.filter((p) => p.group === g).map((p) => (
              <button key={p.id} className="preset" onClick={() => addPreset(p)} data-testid={`preset-${p.id}`}>
                <strong>{p.label}</strong>
                <small>
                  {formatLength(p.thickness, units, { suffix: false })} × {formatLength(p.width, units)}
                </small>
              </button>
            ))}
          </div>
        </section>
      ))}
      <section>
        <h4>Custom</h4>
        <div className="seg">
          {(['board', 'panel'] as const).map((t) => (
            <button key={t} className={custom.partType === t ? 'on' : ''} onClick={() => setCustom({ ...custom, partType: t })}>
              {t === 'board' ? 'Board' : 'Panel'}
            </button>
          ))}
        </div>
        <LengthInput label="Length" value={custom.length} units={units} min={1} onCommit={(v) => setCustom({ ...custom, length: v })} />
        <LengthInput label="Width" value={custom.width} units={units} min={1} onCommit={(v) => setCustom({ ...custom, width: v })} />
        <LengthInput label="Thickness" value={custom.thickness} units={units} min={1} onCommit={(v) => setCustom({ ...custom, thickness: v })} />
        <label className="field">
          <span>Material</span>
          <select value={custom.material} onChange={(e) => setCustom({ ...custom, material: e.target.value })}>
            {Object.entries(MATERIALS).map(([k, m]) => (
              <option key={k} value={k}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <button
          className="primary wide"
          onClick={() => addPartFromSpec({ name: custom.partType === 'board' ? 'Board' : 'Panel', ...custom })}
          data-testid="add-custom"
        >
          <Icon name="plus" /> Add custom {custom.partType}
        </button>
      </section>
    </div>
  );
}

function ComponentsTab() {
  const project = useStore((s) => s.project);
  const commit = useStore((s) => s.commit);
  const comps = Object.values(project.definitions).filter((d) => d.kind === 'assembly' && d.isComponent);
  return (
    <div className="tab-body">
      <p className="hint">Select pieces and tap “Make component” to create reusable components. Editing a component updates every copy.</p>
      {!comps.length && <p className="empty">No components yet.</p>}
      {comps.map((d) => {
        const uses = countUsages(project, d.id);
        return (
          <div key={d.id} className="card">
            <TextInput className="title-input" value={d.name} onCommit={(v) => commit(renameDefinition(useStore.getState().project, d.id, v))} />
            <small>
              {d.kind === 'assembly' ? d.children.length : 0} pieces · {uses} in use
            </small>
            <div className="row">
              <button onClick={() => insertComponentDef(d.id)} data-testid="insert-component">
                <Icon name="plus" /> Insert
              </button>
              <button onClick={() => removeComponentDef(d.id)} disabled={uses > 0} title={uses ? 'In use' : 'Delete'}>
                <Icon name="trash" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function OutlinerTab() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const multi = useStore((s) => s.multiSelect);
  const asmId = useContextAssemblyId();
  const asm = getAssembly(project, asmId);
  return (
    <div className="tab-body">
      <Breadcrumb />
      {!asm.children.length && <p className="empty">Nothing here yet. Add a board from the Add tab.</p>}
      <ul className="outliner">
        {asm.children.map((c) => {
          const def = project.definitions[c.defId];
          const isComp = def?.kind === 'assembly';
          const sel = selection.includes(c.id);
          return (
            <li key={c.id} className={sel ? 'sel' : ''}>
              <button className="ol-item" onClick={(e) => select([c.id], multi || e.shiftKey || e.metaKey || e.ctrlKey ? 'toggle' : 'replace')}>
                <Icon name={isComp ? 'cube' : 'panel'} size={16} />
                <span>{c.name ?? def?.name}</span>
                {def?.kind === 'part' && (
                  <small>
                    {formatLength(def.thickness, project.units, { suffix: false })}×{formatLength(def.width, project.units, { suffix: false })}×
                    {formatLength(def.length, project.units)}
                  </small>
                )}
              </button>
              {isComp && (
                <button className="icon-btn" title="Edit component" onClick={() => enterComponent(c.id)}>
                  <Icon name="enter" size={16} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="hint">Joints in this level: {asm.joints.length}</p>
    </div>
  );
}

export function Breadcrumb() {
  const project = useStore((s) => s.project);
  const contextPath = useStore((s) => s.contextPath);
  if (!contextPath.length) return null;
  const names: string[] = [];
  let asmId = project.rootId;
  for (const id of contextPath) {
    const inst = getAssembly(project, asmId).children.find((c) => c.id === id);
    const def = inst && project.definitions[inst.defId];
    if (!def) break;
    names.push(def.name);
    asmId = def.id;
  }
  return (
    <div className="breadcrumb">
      <button onClick={() => exitContext(contextPath.length)}>Scene</button>
      {names.map((n, i) => (
        <span key={i}>
          ›{' '}
          <button onClick={() => exitContext(contextPath.length - i - 1)} disabled={i === names.length - 1}>
            {n}
          </button>
        </span>
      ))}
    </div>
  );
}

export function LeftPanel() {
  const tab = useStore((s) => s.leftTab);
  const set = useStore((s) => s.set);
  return (
    <aside className="panel left">
      <nav className="tabs">
        {(
          [
            ['add', 'Add'],
            ['components', 'Components'],
            ['outliner', 'Scene'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => set({ leftTab: k })} data-testid={`tab-${k}`}>
            {l}
          </button>
        ))}
        <button className="icon-btn close-drawer" onClick={() => set({ leftOpen: false })} aria-label="Close panel">
          <Icon name="close" />
        </button>
      </nav>
      {tab === 'add' && <AddTab />}
      {tab === 'components' && <ComponentsTab />}
      {tab === 'outliner' && <OutlinerTab />}
    </aside>
  );
}
