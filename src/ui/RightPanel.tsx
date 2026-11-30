import { useMemo, useState } from 'react';
import { useStore, useContextAssemblyId } from '../store/useStore';
import { getAssembly } from '../model/geometry';
import { MATERIALS } from '../model/presets';
import { countUsages, eulerDegFromQuat, renameDefinition, renameProject, setTransforms, setUnits, updatePartDef } from '../model/project';
import { evaluateJoint, JOINT_SPECS, type ParamField } from '../model/joints';
import { formatLength, parseLength } from '../model/units';
import { computeCutList } from '../model/cutlist';
import type { Joint, JointParams, Units, Vec3 } from '../model/types';
import { LengthInput, TextInput } from './LengthInput';
import { Icon } from './Icon';
import {
  commitJoin,
  deleteJoint,
  deleteSelection,
  duplicateSelection,
  explodeSelection,
  makeComponentFromSelection,
  rotateSelection,
  selectConnected,
  startJoin,
} from './actions';
import { enterComponent } from '../viewport/interaction';
import { candidatePairs, instanceLabel, jointOptions, requestContext, swapRequest } from './joinLogic';

// ------------------------------------------------------------------ joints list

function partName(project: ReturnType<typeof useStore.getState>['project'], asmId: string, path: string[]) {
  const names: string[] = [];
  let a = asmId;
  for (const id of path) {
    const asm = project.definitions[a];
    if (!asm || asm.kind !== 'assembly') break;
    const inst = asm.children.find((c) => c.id === id);
    const def = inst && project.definitions[inst.defId];
    if (!def) break;
    names.push(inst?.name ?? def.name);
    a = def.id;
  }
  return names.join(' › ');
}

function JointList({ filter }: { filter?: string }) {
  const project = useStore((s) => s.project);
  const set = useStore((s) => s.set);
  const asmId = useContextAssemblyId();
  const asm = getAssembly(project, asmId);
  const joints = asm.joints.filter((j) => !filter || j.a.path[0] === filter || j.b.path[0] === filter);
  if (!joints.length) return <p className="empty">No joints.</p>;
  const edit = (j: Joint) =>
    set({ join: { jointId: j.id, instA: j.a.path[0], instB: j.b.path[0], a: j.a, b: j.b, type: j.type, params: j.params } });
  return (
    <ul className="joints">
      {joints.map((j) => {
        const ev = evaluateJoint(project, asmId, j);
        return (
          <li key={j.id} className={ev.ok ? '' : 'broken'}>
            <div>
              <strong>{JOINT_SPECS[j.type]?.label ?? j.type}</strong>
              <small>
                {partName(project, asmId, j.a.path)} ↔ {partName(project, asmId, j.b.path)}
              </small>
              {!ev.ok && <small className="err">⚠ {ev.reason}</small>}
            </div>
            <button className="icon-btn" onClick={() => edit(j)} title="Edit joint" data-testid="edit-joint">
              <Icon name="edit" size={16} />
            </button>
            <button className="icon-btn" onClick={() => deleteJoint(j.id)} title="Delete joint">
              <Icon name="trash" size={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ------------------------------------------------------------------ properties

function RotateButtons() {
  return (
    <div className="rotate-grid">
      {(['X', 'Y', 'Z'] as const).map((a, i) => (
        <div key={a} className="rot">
          <button onClick={() => rotateSelection(i as 0 | 1 | 2, -1)} title={`Rotate −90° about ${a}`}>
            ↺ {a}
          </button>
          <button onClick={() => rotateSelection(i as 0 | 1 | 2, 1)} title={`Rotate +90° about ${a}`} data-testid={`rot-${a}`}>
            ↻ {a}
          </button>
        </div>
      ))}
    </div>
  );
}

function SelectionProps({ id }: { id: string }) {
  const project = useStore((s) => s.project);
  const commit = useStore((s) => s.commit);
  const asmId = useContextAssemblyId();
  const inst = getAssembly(project, asmId).children.find((c) => c.id === id);
  if (!inst) return null;
  const def = project.definitions[inst.defId];
  if (!def) return null;
  const units = project.units;
  const p = () => useStore.getState().project;
  const setPos = (axis: number, v: number) => {
    const pos = [...inst.position] as Vec3;
    pos[axis] = v;
    commit(setTransforms(p(), asmId, [{ id, position: pos }]));
  };
  const euler = eulerDegFromQuat(inst.rotation);
  return (
    <>
      <section>
        <TextInput className="title-input" value={def.name} onCommit={(v) => commit(renameDefinition(p(), def.id, v))} testId="prop-name" />
        {def.kind === 'part' ? (
          <>
            <div className="seg">
              {(['board', 'panel'] as const).map((t) => (
                <button key={t} className={def.partType === t ? 'on' : ''} onClick={() => commit(updatePartDef(p(), def.id, { partType: t }))}>
                  {t === 'board' ? 'Board' : 'Panel'}
                </button>
              ))}
            </div>
            <LengthInput label="Length" value={def.length} units={units} min={1} onCommit={(v) => commit(updatePartDef(p(), def.id, { length: v }))} testId="prop-length" />
            <LengthInput label="Width" value={def.width} units={units} min={1} onCommit={(v) => commit(updatePartDef(p(), def.id, { width: v }))} testId="prop-width" />
            <LengthInput label="Thickness" value={def.thickness} units={units} min={1} onCommit={(v) => commit(updatePartDef(p(), def.id, { thickness: v }))} testId="prop-thickness" />
            <label className="field">
              <span>Material</span>
              <select value={def.material} onChange={(e) => commit(updatePartDef(p(), def.id, { material: e.target.value }))}>
                {Object.entries(MATERIALS).map(([k, m]) => (
                  <option key={k} value={k}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <>
            <p className="hint">
              Component · {def.children.length} pieces · used {countUsages(project, def.id)}×. Changes inside apply to every copy.
            </p>
            <div className="row">
              <button onClick={() => enterComponent(id)} data-testid="edit-component">
                <Icon name="enter" /> Edit
              </button>
              <button onClick={explodeSelection} data-testid="explode">
                <Icon name="explode" /> Explode
              </button>
            </div>
          </>
        )}
      </section>
      <section>
        <h4>Position</h4>
        <div className="xyz">
          {['X', 'Y', 'Z'].map((a, i) => (
            <LengthInput key={a} label={a} value={inst.position[i]} units={units} onCommit={(v) => setPos(i, v)} testId={`pos-${a}`} />
          ))}
        </div>
        <h4>Rotation</h4>
        <p className="hint mono">
          {euler[0]}° / {euler[1]}° / {euler[2]}°
        </p>
        <RotateButtons />
      </section>
      <section>
        <h4>Joints</h4>
        <JointList filter={id} />
      </section>
    </>
  );
}

function ProjectProps() {
  const project = useStore((s) => s.project);
  const commit = useStore((s) => s.commit);
  return (
    <>
      <section>
        <h4>Project</h4>
        <TextInput className="title-input" value={project.name} onCommit={(v) => commit(renameProject(useStore.getState().project, v))} />
        <UnitsToggle />
      </section>
      <section>
        <h4>Joints in this level</h4>
        <JointList />
      </section>
      <section className="hint">
        <h4>How to</h4>
        <ul className="howto">
          <li>Tap a piece to select it. Drag it to move — grab the top to slide on the floor, grab a side to move up/down.</li>
          <li>Pieces snap face-to-face, flush edges and centres. Toggle snapping with the magnet.</li>
          <li>Select two touching pieces (multi-select button or Shift) and tap Join.</li>
          <li>Double-tap a component to edit it.</li>
        </ul>
      </section>
    </>
  );
}

export function UnitsToggle() {
  const units = useStore((s) => s.project.units);
  const commit = useStore((s) => s.commit);
  return (
    <div className="seg">
      {(['mm', 'in'] as Units[]).map((u) => (
        <button key={u} className={units === u ? 'on' : ''} onClick={() => commit(setUnits(useStore.getState().project, u))} data-testid={`units-${u}`}>
          {u === 'mm' ? 'Millimetres' : 'Inches'}
        </button>
      ))}
    </div>
  );
}

function PropertiesTab() {
  const selection = useStore((s) => s.selection);
  if (selection.length === 1) return <SelectionProps key={selection[0]} id={selection[0]} />;
  if (selection.length > 1)
    return (
      <>
        <section>
          <h4>{selection.length} selected</h4>
          <div className="stack">
            {selection.length === 2 && (
              <button className="primary" onClick={startJoin}>
                <Icon name="link" /> Join these two
              </button>
            )}
            <button onClick={makeComponentFromSelection}>
              <Icon name="cube" /> Make component
            </button>
            <button onClick={selectConnected}>
              <Icon name="connected" /> Select connected
            </button>
            <button onClick={duplicateSelection}>
              <Icon name="copy" /> Duplicate
            </button>
            <button className="danger" onClick={deleteSelection}>
              <Icon name="trash" /> Delete
            </button>
          </div>
          <h4>Rotate together</h4>
          <RotateButtons />
        </section>
      </>
    );
  return <ProjectProps />;
}

// ------------------------------------------------------------------ cut list

function CutListTab() {
  const project = useStore((s) => s.project);
  const cl = useMemo(() => computeCutList(project), [project]);
  const u = project.units;
  const csv = () => {
    const rows = [['Qty', 'Name', 'Material', 'Length', 'Width', 'Thickness']];
    for (const r of cl.parts) rows.push([String(r.qty), r.name, r.material, formatLength(r.length, u), formatLength(r.width, u), formatLength(r.thickness, u)]);
    rows.push([]);
    rows.push(['Qty', 'Fastener', 'Diameter', 'Length']);
    for (const f of cl.fasteners) rows.push([String(f.qty), f.kind, `${f.diameter} mm`, `${f.length} mm`]);
    const text = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.download = `${project.name} cut list.csv`;
    a.click();
  };
  return (
    <>
      <section>
        <h4>Parts</h4>
        {!cl.parts.length && <p className="empty">No parts.</p>}
        {!!cl.parts.length && (
          <table className="cutlist" data-testid="cutlist">
            <thead>
              <tr>
                <th>Qty</th>
                <th>Part</th>
                <th>L × W × T</th>
              </tr>
            </thead>
            <tbody>
              {cl.parts.map((r) => (
                <tr key={r.key}>
                  <td>{r.qty}</td>
                  <td>
                    {r.name}
                    <small>{MATERIALS[r.material]?.label ?? r.material}</small>
                  </td>
                  <td className="mono">
                    {formatLength(r.length, u, { suffix: false })} × {formatLength(r.width, u, { suffix: false })} × {formatLength(r.thickness, u)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="hint">Lengths include tenons and ends housed in dados.</p>
      </section>
      <section>
        <h4>Hardware</h4>
        {!cl.fasteners.length && <p className="empty">No fasteners.</p>}
        <ul className="plain">
          {cl.fasteners.map((f) => (
            <li key={`${f.kind}${f.diameter}${f.length}`}>
              {f.qty} × {f.kind === 'pocket' ? 'pocket screw' : f.kind} Ø{f.diameter} × {f.length} mm
            </li>
          ))}
        </ul>
        <p className="hint">
          {cl.jointCount} joints{cl.brokenJoints ? `, ${cl.brokenJoints} broken` : ''}.
        </p>
        <button onClick={csv}>
          <Icon name="download" /> Download CSV
        </button>
      </section>
    </>
  );
}

// ------------------------------------------------------------------ join panel

function ParamInput({ field, value, units, onChange }: { field: ParamField; value: JointParams[string] | undefined; units: Units; onChange: (v: JointParams[string]) => void }) {
  switch (field.kind) {
    case 'length':
      return <LengthInput label={field.label} value={typeof value === 'number' ? value : 0} units={units} min={field.min} onCommit={onChange} testId={`param-${field.key}`} />;
    case 'int':
    case 'number': {
      const v = typeof value === 'number' ? value : 0;
      const step = field.kind === 'int' ? 1 : 0.05;
      const clampV = (x: number) => Math.min(field.max ?? Infinity, Math.max(field.min ?? -Infinity, Math.round(x / step) * step));
      return (
        <label className="field">
          <span>{field.label}</span>
          <div className="stepper">
            <button onClick={() => onChange(clampV(v - step))} aria-label="decrease">
              −
            </button>
            <input
              data-testid={`param-${field.key}`}
              type="number"
              inputMode="decimal"
              value={field.kind === 'int' ? v : Math.round(v * 100) / 100}
              step={step}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) onChange(clampV(n));
              }}
            />
            <button onClick={() => onChange(clampV(v + step))} aria-label="increase">
              +
            </button>
          </div>
        </label>
      );
    }
    case 'bool':
      return (
        <label className="field check">
          <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
          <span>{field.label}</span>
        </label>
      );
    case 'select':
      return (
        <label className="field">
          <span>{field.label}</span>
          <div className="seg">
            {field.options!.map((o) => (
              <button key={String(o.value)} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
                {o.label}
              </button>
            ))}
          </div>
        </label>
      );
    case 'lengthList':
      return <LengthList field={field} value={Array.isArray(value) ? value : []} units={units} onChange={onChange} />;
  }
}

function LengthList({ field, value, units, onChange }: { field: ParamField; value: number[]; units: Units; onChange: (v: number[]) => void }) {
  const shown = value.map((v) => formatLength(v, units, { suffix: false })).join(', ');
  const [text, setText] = useState(shown);
  return (
    <label className="field">
      <span>{field.label}</span>
      <input
        value={text}
        placeholder="auto"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const parts = text.split(',').map((s) => s.trim()).filter(Boolean);
          const nums = parts.map((s) => parseLength(s, units));
          if (nums.some((n) => n === null)) {
            setText(shown);
            return;
          }
          onChange(nums as number[]);
        }}
      />
      {field.help && <small className="hint">{field.help}</small>}
    </label>
  );
}

function JoinPanel() {
  const project = useStore((s) => s.project);
  const join = useStore((s) => s.join)!;
  const set = useStore((s) => s.set);
  const asmId = useContextAssemblyId();
  const ctx = useMemo(() => requestContext(project, asmId, join), [project, asmId, join]);
  const pairs = useMemo(
    () => (join.jointId ? [] : candidatePairs(project, asmId, join.instA, join.instB)),
    [project, asmId, join.jointId, join.instA, join.instB],
  );
  const update = (patch: Partial<typeof join>) => set({ join: { ...join, ...patch } });
  if (!ctx) {
    return (
      <section>
        <p className="err">The joined parts no longer exist.</p>
        <button onClick={() => set({ join: null })}>Close</button>
      </section>
    );
  }
  const options = jointOptions(ctx);
  const spec = JOINT_SPECS[join.type];
  const result = spec.compute(ctx, join.params);
  const pick = (type: typeof join.type) => update({ type, params: JOINT_SPECS[type].defaults(ctx) });
  const families = [
    ['fastener', 'Fasteners & glue'],
    ['housing', 'Housed joints'],
    ['lap', 'Laps'],
  ] as const;
  const pathName = (path: string[]) => partName(project, asmId, path);
  return (
    <div className="join-panel" data-testid="join-panel">
      <section>
        <h4>{join.jointId ? 'Edit joint' : 'Join'}</h4>
        <p className="hint">
          {instanceLabel(project, asmId, join.instA)} + {instanceLabel(project, asmId, join.instB)}
        </p>
        {pairs.length > 1 && (
          <label className="field">
            <span>Touching parts</span>
            <select
              value={pairs.findIndex((p) => p.a.path.join() === join.a.path.join() && p.b.path.join() === join.b.path.join())}
              onChange={(e) => {
                const p = pairs[Number(e.target.value)];
                if (!p) return;
                const c = requestContext(project, asmId, p);
                if (c) update({ a: p.a, b: p.b, params: JOINT_SPECS[join.type].defaults(c) });
              }}
            >
              {pairs.map((p, i) => (
                <option key={i} value={i}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="ab">
          <div>
            <span className="dot a" /> A: {pathName(join.a.path)} <small>(receives / gets cut)</small>
          </div>
          <div>
            <span className="dot b" /> B: {pathName(join.b.path)}
          </div>
          <button onClick={() => set({ join: swapRequest(project, asmId, join) })} data-testid="swap-ab">
            <Icon name="swap" /> Swap A / B
          </button>
        </div>
      </section>
      <section>
        {families.map(([fam, label]) => (
          <div key={fam}>
            <h5>{label}</h5>
            <div className="joint-types">
              {options
                .filter((o) => JOINT_SPECS[o.type].family === fam)
                .map((o) => (
                  <button
                    key={o.type}
                    className={`jt ${join.type === o.type ? 'on' : ''}`}
                    disabled={!!o.reason}
                    title={o.reason ?? JOINT_SPECS[o.type].description}
                    onClick={() => pick(o.type)}
                    data-testid={`jt-${o.type}`}
                  >
                    {JOINT_SPECS[o.type].label}
                  </button>
                ))}
            </div>
          </div>
        ))}
        {options.filter((o) => o.reason).length > 0 && (
          <details className="hint">
            <summary>Why are some joints unavailable?</summary>
            <ul>
              {options
                .filter((o) => o.reason)
                .map((o) => (
                  <li key={o.type}>
                    <b>{JOINT_SPECS[o.type].label}:</b> {o.reason}
                  </li>
                ))}
            </ul>
          </details>
        )}
      </section>
      <section>
        <h4>{spec.label}</h4>
        <p className="hint">{spec.description}</p>
        {spec.fields.map((f) => (
          <ParamInput
            key={`${join.type}-${f.key}`}
            field={f}
            value={join.params[f.key]}
            units={project.units}
            onChange={(v) => update({ params: { ...join.params, [f.key]: v } })}
          />
        ))}
        {spec.fields.length > 0 && (
          <button className="link" onClick={() => update({ params: spec.defaults(ctx) })}>
            Reset to defaults
          </button>
        )}
        {!result.ok && <p className="err">⚠ {result.reason}</p>}
      </section>
      <div className="sticky-actions">
        <button onClick={() => set({ join: null })} data-testid="join-cancel">
          Cancel
        </button>
        <button className="primary" disabled={!result.ok} onClick={commitJoin} data-testid="join-apply">
          <Icon name="check" /> {join.jointId ? 'Update joint' : 'Apply joint'}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ panel

export function RightPanel() {
  const tab = useStore((s) => s.rightTab);
  const join = useStore((s) => s.join);
  const set = useStore((s) => s.set);
  return (
    <aside className="panel right">
      {join ? (
        <div className="tab-body">
          <JoinPanel />
        </div>
      ) : (
        <>
          <nav className="tabs">
            {(
              [
                ['properties', 'Properties'],
                ['cutlist', 'Cut list'],
              ] as const
            ).map(([k, l]) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => set({ rightTab: k })} data-testid={`tab-${k}`}>
                {l}
              </button>
            ))}
            <button className="icon-btn close-drawer" onClick={() => set({ rightOpen: false })} aria-label="Close panel">
              <Icon name="close" />
            </button>
          </nav>
          <div className="tab-body">{tab === 'properties' ? <PropertiesTab /> : <CutListTab />}</div>
        </>
      )}
    </aside>
  );
}

