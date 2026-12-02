/**
 * Right-hand panel: Inspector (design "1 · Workspace"), Cut list, Join settings
 * (design "2 · Join") and Make component (design "4 · Make component").
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, useContextAssemblyId } from '../store/useStore';
import { getAssembly } from '../model/geometry';
import { MATERIALS } from '../model/presets';
import { countUsages, eulerDegFromQuat, jointGroup, linkedJoints, renameDefinition, renameProject, translateInstances, updatePartDef } from '../model/project';
import { evaluateJoint, fastenerBite, jointAdvice, spacingNotes, JOINT_HINTS, JOINT_SPECS, planeAxes, type JointContext, type ParamField } from '../model/joints';
import { parseLength, prettyLength } from '../model/units';
import { computeCutList } from '../model/cutlist';
import type { AssemblyDef, Joint, JointParams, JointType, PartRef, Project, Units, Vec3 } from '../model/types';
import type { JoinRequest } from '../store/useStore';
import { HoldButton, LengthInput, SectionTitle, Segmented, Stepper, Swatch, TextInput, Toggle } from './controls';
import { Icon } from './Icon';
import {
  commitJoin,
  commitMakeComponent,
  contactsOf,
  deleteJoint,
  deleteSelection,
  duplicateSelection,
  editJoint,
  joinTarget,
  makeSelectionUnique,
  selectionHasComponent,
  explodeSelection,
  joinWith,
  makeComponentFromSelection,
  rotateSelection,
  selectConnected,
  startJoin,
} from './actions';
import { enterComponent } from '../viewport/interaction';
import { applyJoinRequest, jointOptions, pairChoices, pairKey, pairStatus, planJoin, requestContext, swapRequest, togglePair, type PairStatus } from './joinLogic';
import { recallParams } from '../model/joinMemory';
import { isStaleChunkError, reloadForNewVersion } from './staleBuild';
import { downloadCutListPdf } from './cutlistPdf';
import { fastenersFor, fastenerTypeFor, matchFastener, type CatalogFastener, type FastenerType } from '../model/fasteners';
import { setCustomFasteners } from '../persistence/autosave';
import { buildSceneData } from '../viewport/sceneData';
import { applyMate, closeMate, mateBlocked, mateOutcome, startMate, swapMatePicks } from './mateLogic';
import type { MateType } from '../model/mate';
import { mateTypesFor } from '../model/mate';
import type { MatePick } from '../store/useStore';
import { suggestedJointType } from '../model/joints';
import { displayName, pathLabel } from '../model/names';
import { describeOrientation } from '../model/angles';

/** ± step: 1 mm or ⅛″; with Shift 10 mm or 1″ (a whole inch reads better than 1¼″). */
const nudge = (units: Units, multiplier = 1) =>
  units === 'in' ? (multiplier > 1 ? 25.4 : 25.4 / 8) : multiplier;

/** "#3 of 4 · " when siblings share this one's name (see model/names.ts), else "". */
function copyNumber(project: Project, asmId: string, id: string): string {
  const m = / #(\d+)$/.exec(displayName(project, asmId, id));
  if (!m) return '';
  const asm = getAssembly(project, asmId);
  const inst = asm.children.find((c) => c.id === id)!;
  const base = inst.name ?? project.definitions[inst.defId]?.name;
  const total = asm.children.filter((c) => (c.name ?? project.definitions[c.defId]?.name) === base).length;
  return `#${m[1]} of ${total} · `;
}

function pathName(project: Project, asmId: string, path: string[]) {
  return pathLabel(project, asmId, path);
}

// ------------------------------------------------------------------ joints list

/**
 * Title of a join over several pairs: "Back to Cabinet Box · 4 pairs" or
 * "Back to 4 parts" when one piece is in every pair, else "4 pairs".
 */
function joinTitle(project: Project, asmId: string, pairs: { a: PartRef; b: PartRef }[]): string {
  const tops = pairs.map((p) => [p.a.path[0], p.b.path[0]]);
  const hub = tops[0].find((id) => tops.every((t) => t.includes(id)));
  if (!hub) return `${pairs.length} pairs`;
  const others = [...new Set(tops.map((t) => (t[0] === hub ? t[1] : t[0])))];
  const name = (id: string) => displayName(project, asmId, id);
  return others.length === 1 ? `${name(hub)} to ${name(others[0])} · ${pairs.length} pairs` : `${name(hub)} to ${others.length} parts`;
}

/** "Back ↔ Box › Left side, Top, Right side" for joints made in one join. */
function linkedLabel(project: Project, asmId: string, members: Joint[]): string {
  const full = (path: string[]) => pathName(project, asmId, path);
  const leaf = (path: string[]) => full(path).split(' › ').pop();
  const [j] = members;
  if (members.length === 1) return `${full(j.a.path)} ↔ ${full(j.b.path)}`;
  const same = (side: 'a' | 'b') => members.every((m) => m[side].path.join('/') === j[side].path.join('/'));
  // the parts of one component: "Box › Left side, Top"
  const many = (side: 'a' | 'b') => {
    const top = j[side].path[0];
    const leaves = members.map((m) => leaf(m[side].path)).join(', ');
    return members.every((m) => m[side].path[0] === top && m[side].path.length > 1) ? `${full([top])} › ${leaves}` : leaves;
  };
  if (same('a')) return `${full(j.a.path)} ↔ ${many('b')}`;
  if (same('b')) return `${many('a')} ↔ ${full(j.b.path)}`;
  return members.map((m) => `${leaf(m.a.path)} ↔ ${leaf(m.b.path)}`).join('; ');
}

function JointList({ filter }: { filter?: string }) {
  const project = useStore((s) => s.project);
  const set = useStore((s) => s.set);
  const asmId = useContextAssemblyId();
  const contextPath = useStore((s) => s.contextPath);
  const hoverJoint = useStore((s) => s.hoverJoint);
  // the list can disappear under the pointer (edit opens the join panel): drop the highlight
  useEffect(() => () => useStore.getState().set({ hoverJoint: null }), []);
  const asm = getAssembly(project, asmId);
  // joints made together in one join are one row
  const rows: Joint[][] = [];
  const seen = new Set<string>();
  for (const j of asm.joints) {
    if (seen.has(j.id)) continue;
    const members = linkedJoints(asm, j.id);
    members.forEach((m) => seen.add(m.id));
    if (!filter || members.some((m) => m.a.path[0] === filter || m.b.path[0] === filter)) rows.push(members);
  }
  // fastener clashes, per joint at this level
  const scene = useMemo(() => buildSceneData(project, contextPath, null), [project, contextPath]);
  if (!rows.length) return <p className="empty">No joints yet.</p>;
  const edit = (j: Joint) => editJoint(j.id);
  return (
    <div className="list-card">
      {rows.map((members) => {
        const j = members[0];
        const ids = new Set(members.map((m) => m.id));
        const ev = members.map((m) => evaluateJoint(project, asmId, m)).find((e) => !e.ok) ?? { ok: true as const };
        const statuses = scene.joints.filter((x) => ids.has(x.joint.id));
        const status = statuses.length ? { clashes: statuses.reduce((n, x) => n + x.clashes, 0), crossed: statuses.reduce((n, x) => n + x.crossed, 0) } : undefined;
        const clashes = (status?.clashes ?? 0) + (status?.crossed ?? 0);
        const mineHit = scene.clashes.filter((c) => ids.has(c.jointA));
        const targets = [
          ...new Set(
            mineHit.map((c) => (c.kind === 'cut' ? `the cut of ${jointLabel(project, asmId, c.jointB)}` : ids.has(c.jointB) ? 'each other' : jointLabel(project, asmId, c.jointB))),
          ),
        ];
        const crossers = [...new Set(scene.clashes.filter((c) => c.kind === 'cut' && ids.has(c.jointB)).map((c) => jointLabel(project, asmId, c.jointA)))];
        const hitBy = [...new Set(scene.clashes.filter((c) => c.kind === 'fastener' && ids.has(c.jointB) && !ids.has(c.jointA)).map((c) => jointLabel(project, asmId, c.jointA)))];
        return (
          <div
            key={j.id}
            className={`list-row ${ev.ok && !clashes ? '' : 'broken'} ${hoverJoint === j.id ? 'hovered' : ''}`}
            data-testid={clashes ? 'joint-clash' : 'joint-row'}
            // highlight the joint's parts and hardware in the view
            onPointerEnter={(e) => e.pointerType === 'mouse' && set({ hoverJoint: j.id })}
            onPointerLeave={(e) => e.pointerType === 'mouse' && useStore.getState().hoverJoint === j.id && set({ hoverJoint: null })}
            // touch / pen: tap a row to show that joint in the view, tap again to stop
            // (a mouse already shows it on hover)
            onPointerUp={(e) => {
              if (e.pointerType === 'mouse' || (e.target as HTMLElement).closest('button')) return;
              set({ hoverJoint: useStore.getState().hoverJoint === j.id ? null : j.id });
            }}
            onFocus={() => set({ hoverJoint: j.id })}
            onBlur={() => useStore.getState().hoverJoint === j.id && set({ hoverJoint: null })}
          >
            <div className="grow col">
              <span className="strong">{JOINT_SPECS[j.type]?.label ?? j.type}</span>
              <small className="soft">{linkedLabel(project, asmId, members)}</small>
              {!ev.ok && <small className="danger-text">{'reason' in ev ? ev.reason : ''}</small>}
              {(status?.clashes ?? 0) > 0 && (
                <small className="danger-text">
                  {status!.clashes} fastener{status!.clashes > 1 ? 's' : ''} {status!.clashes > 1 ? 'hit' : 'hits'} {[...targets, ...hitBy].join(', ') || 'other hardware'}
                </small>
              )}
              {(status?.crossed ?? 0) > 0 && (
                <small className="danger-text">
                  Its cut is crossed by {status!.crossed} fastener{status!.crossed > 1 ? 's' : ''} of {crossers.join(', ')}
                </small>
              )}
            </div>
            <button className="icon-btn sm" onClick={() => edit(j)} aria-label="Edit joint" data-testid="edit-joint">
              <Icon name="edit" size={18} />
            </button>
            <button className="icon-btn sm" onClick={() => deleteJoint(j.id)} aria-label="Delete joint">
              <Icon name="trash" size={18} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ inspector

function DimRow({ label, value, units, onChange, testId }: { label: string; value: number; units: Units; onChange: (v: number) => void; testId: string }) {
  const id = `dim-${testId}`;
  return (
    <>
      <label htmlFor={id} className="dim-label">
        {label}
      </label>
      <LengthInput id={id} value={value} units={units} min={1} onCommit={onChange} testId={testId} />
      <HoldButton label={`Decrease ${label}`} onStep={(m) => onChange(Math.max(1, value - nudge(units, m)))}>
        −
      </HoldButton>
      <HoldButton label={`Increase ${label}`} onStep={(m) => onChange(value + nudge(units, m))}>
        +
      </HoldButton>
    </>
  );
}

function Contacts({ id }: { id: string }) {
  const project = useStore((s) => s.project);
  const asmId = useContextAssemblyId();
  const contacts = useMemo(() => contactsOf(project, asmId, id), [project, asmId, id]);
  if (!contacts.length) return <p className="empty">Not touching anything. Drag it against another part — it snaps.</p>;
  return (
    <div className="list-card">
      {contacts.map((c) => (
        <button
          key={c.otherId}
          className="list-row as-button"
          disabled={c.state === 'overlapping'}
          onClick={() => joinWith(c.otherId)}
          title={c.state === 'overlapping' ? 'Passes through at an angle: move it clear first' : c.state === 'crossing' ? 'Join with a half lap' : c.joints.length ? 'Add another joint' : 'Join these two'}
        >
          <span className="grow">{c.name}</span>
          {c.overlap ? (
            <span className="danger-text small strong">Passes through</span>
          ) : c.joints.length ? (
            <span className="ok-text small strong">{c.joints.map((t) => JOINT_SPECS[t as JointType]?.label ?? t).join(', ')}</span>
          ) : (
            <span className="act-text small strong">Not joined</span>
          )}
        </button>
      ))}
    </div>
  );
}

function SingleInspector({ id }: { id: string }) {
  const project = useStore((s) => s.project);
  const commit = useStore((s) => s.commit);
  const asmId = useContextAssemblyId();
  const inst = getAssembly(project, asmId).children.find((c) => c.id === id);
  const contacts = useMemo(() => contactsOf(project, asmId, id), [project, asmId, id]);
  if (!inst) return null;
  const def = project.definitions[inst.defId];
  if (!def) return null;
  const copies = countUsages(project, def.id);
  const joinedWith = jointGroup(project, asmId, [id]).length - 1;
  const units = project.units;
  const p = () => useStore.getState().project;
  const setPos = (axis: number, v: number) => {
    // joined parts move together: shift the whole group by the change
    const delta: Vec3 = [0, 0, 0];
    delta[axis] = v - inst.position[axis];
    commit(translateInstances(p(), asmId, jointGroup(p(), asmId, [id]), delta));
  };
  const euler = eulerDegFromQuat(inst.rotation);
  const look = def.kind === 'part' ? (MATERIALS[def.material] ?? MATERIALS.pine) : null;
  const target = joinTarget(contacts);

  return (
    <>
      <div className="panel-head row">
        {look ? (
          <span className="thumb-swatch" style={{ background: look.top }} aria-hidden="true" />
        ) : (
          <span className="thumb-swatch comp" aria-hidden="true">
            <Icon name="component" />
          </span>
        )}
        <div className="col grow min0">
          <TextInput className="title-input" value={def.name} ariaLabel="Name" onCommit={(v) => commit(renameDefinition(p(), def.id, v))} testId="prop-name" />
          <small className="soft">
            {copyNumber(project, asmId, id)}
            {def.kind === 'part'
              ? `Part · ${look?.label} · ${def.partType === 'board' ? 'board stock' : 'sheet stock'}`
              : `Component · ${def.children.length} pieces · used ${countUsages(project, def.id)}×`}
          </small>
        </div>
      </div>
      <div className="panel-scroll">
        {joinedWith > 0 && (
          <p className="hint joined-note" data-testid="joined-note">
            <Icon name="join" size={16} /> Joined to {joinedWith} other {joinedWith === 1 ? 'piece' : 'pieces'} — moving or turning it moves them too. Remove its joints to move it alone.
          </p>
        )}
        {def.kind === 'part' ? (
          <section className="panel-section">
            <SectionTitle>Dimensions</SectionTitle>
            <div className="dim-grid">
              <DimRow label="Length" value={def.length} units={units} onChange={(v) => commit(updatePartDef(p(), def.id, { length: v }))} testId="prop-length" />
              <DimRow label="Width" value={def.width} units={units} onChange={(v) => commit(updatePartDef(p(), def.id, { width: v }))} testId="prop-width" />
              <DimRow label="Thickness" value={def.thickness} units={units} onChange={(v) => commit(updatePartDef(p(), def.id, { thickness: v }))} testId="prop-thickness" />
            </div>
            <p className="hint">
              {units === 'in' ? (
                <>
                  Type <code>35 1/2</code>, <code>36-3/4</code> or <code>900mm</code> · ±
                </>
              ) : (
                <>
                  Type <code>900</code>, <code>90cm</code> or <code>35 1/2"</code> · ±
                </>
              )} steps {units === 'in' ? '⅛″' : '1 mm'}, Shift {units === 'in' ? '1″' : '10 mm'}
            </p>
            <div className="two-col">
              <label className="field">
                <span>Material</span>
                <div className="select-wrap">
                  {look && <Swatch top={look.top} side={look.side} front={look.front} />}
                  <select value={def.material} onChange={(e) => commit(updatePartDef(p(), def.id, { material: e.target.value }))}>
                    {Object.entries(MATERIALS).map(([k, m]) => (
                      <option key={k} value={k}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevronDown" size={18} />
                </div>
              </label>
              <label className="field">
                <span>Stock</span>
                <Segmented
                  label="Stock type"
                  value={def.partType}
                  options={[
                    { value: 'board', label: 'Board' },
                    { value: 'panel', label: 'Sheet' },
                  ]}
                  onChange={(t) => commit(updatePartDef(p(), def.id, { partType: t }))}
                />
              </label>
            </div>
          </section>
        ) : (
          <section className="panel-section">
            <p className="hint">
              {copies > 1
                ? `Used ${copies} times in this project — changes inside apply to every copy.`
                : 'Changes inside a component apply to every copy of it.'}
            </p>
            <div className="two-col">
              <button className="btn" onClick={() => enterComponent(id)} data-testid="edit-component">
                <Icon name="enter" /> Edit
              </button>
              <button className="btn" onClick={explodeSelection}>
                <Icon name="explode" /> Explode
              </button>
            </div>
            <button className="btn" onClick={() => duplicateSelection()} title="Another copy of this component (edits apply to both)" data-testid="duplicate-linked">
              <Icon name="copy" /> Duplicate
            </button>
            <details className="more-options">
              <summary>More copy options</summary>
              <button className="btn" onClick={() => duplicateSelection(true)} data-testid="duplicate-unique">
                <Icon name="copy" /> Duplicate unique
              </button>
              <p className="hint">A copy that becomes its own component: editing it won’t change this one. (Ctrl+Shift+D)</p>
              {copies > 1 && (
                <>
                  <button className="btn" onClick={makeSelectionUnique} data-testid="make-unique">
                    <Icon name="component" /> Make this copy unique
                  </button>
                  <p className="hint">Splits this copy off from the other {copies - 1}, so you can change it alone.</p>
                </>
              )}
            </details>
          </section>
        )}
        <section className="panel-section">
          <SectionTitle>
            Position <span className="soft normal">{units === 'in' ? 'in' : 'mm'}</span>
          </SectionTitle>
          <div className="pos-grid">
            {(['X', 'Y', 'Z'] as const).map((a, i) => (
              <label key={a} className="pos-chip">
                <span>{a}</span>
                <LengthInput value={inst.position[i]} units={units} noSuffix onCommit={(v) => setPos(i, v)} testId={`pos-${a}`} ariaLabel={`Position ${a}, ${units === 'in' ? 'inches' : 'mm'}`} />
              </label>
            ))}
          </div>
          <SectionTitle>
            Rotation{' '}
            <span className="soft normal" title={`X ${euler[0]}° · Y ${euler[1]}° · Z ${euler[2]}°`} data-testid="orientation">
              {describeOrientation(inst.rotation, def.kind)}
            </span>
          </SectionTitle>
          <div className="rot-grid">
            {(['X', 'Y', 'Z'] as const).map((a, i) => (
              <button key={a} className="btn" onClick={() => rotateSelection(i as 0 | 1 | 2, 1)} data-testid={`rot-${a}`}>
                <Icon name="rotate" size={18} /> {a} 90°
              </button>
            ))}
          </div>
        </section>
        <section className="panel-section">
          <SectionTitle>Contacts</SectionTitle>
          <Contacts id={id} />
        </section>
        <section className="panel-section">
          <SectionTitle>Joints</SectionTitle>
          <JointList filter={id} />
        </section>
      </div>
      {(target || def.kind === 'part') && (
        <div className="panel-foot stack">
          {target && (
            <button className="btn primary" onClick={() => joinWith(target.otherId)}>
              <Icon name="join" /> Join to {target.name}
            </button>
          )}
          {def.kind === 'part' && (
            <button className="btn" onClick={makeComponentFromSelection}>
              <Icon name="component" /> Make component
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** Join / edit for exactly two selected pieces, depending on how they relate. */
function PairActions({ pair }: { pair: PairStatus }) {
  switch (pair.state) {
    case 'joined':
      return (
        <>
          <p className="hint">Joined. Edit the joint, or add another one (for example glue as well as screws).</p>
          <button className="btn primary" onClick={() => editJoint(pair.jointIds[0])} data-testid="edit-joint">
            <Icon name="edit" /> Edit joint
          </button>
          <button className="btn" onClick={startJoin}>
            <Icon name="join" /> Add another joint
          </button>
        </>
      );
    case 'touching':
    case 'crossing':
      return (
        <>
          {pair.state === 'crossing' && <p className="hint">They pass through each other: a half lap notches both so they cross flush.</p>}
          <button className="btn primary" onClick={startJoin}>
            <Icon name="join" /> Join these two
          </button>
        </>
      );
    case 'overlapping':
      return <p className="hint danger-text">They pass through each other at an angle and can't be joined. Move one clear, then drag it against the other.</p>;
    case 'apart':
      return (
        <>
          <p className="hint">Not touching. Drag one against the other (it snaps), or use Mate to place it exactly.</p>
          <button className="btn" onClick={startMate}>
            <Icon name="mate" /> Mate…
          </button>
        </>
      );
  }
}

function MultiInspector({ count }: { count: number }) {
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  const asmId = useContextAssemblyId();
  const pair = useMemo(() => (selection.length === 2 ? pairStatus(project, asmId, selection[0], selection[1]) : null), [project, asmId, selection]);
  const hasComponent = selectionHasComponent();
  return (
    <>
      <div className="panel-head">
        <div className="panel-title">{count} selected</div>
        <small className="soft">Move them together, join two, or turn them into a component.</small>
      </div>
      <div className="panel-scroll">
        <section className="panel-section stack">
          {pair && <PairActions pair={pair} />}
          <button className="btn" onClick={makeComponentFromSelection}>
            <Icon name="component" /> Make component
          </button>
          <button className="btn" onClick={selectConnected}>
            <Icon name="connected" /> Select connected
          </button>
          <button className="btn" onClick={() => duplicateSelection()}>
            <Icon name="copy" /> Duplicate
          </button>
          {hasComponent && (
            <button className="btn" onClick={() => duplicateSelection(true)} title="Copied components become new components of their own (Ctrl+Shift+D)">
              <Icon name="copy" /> Duplicate unique
            </button>
          )}
          <button className="btn danger" onClick={deleteSelection}>
            <Icon name="trash" /> Delete
          </button>
        </section>
        <section className="panel-section">
          <SectionTitle>Rotate together</SectionTitle>
          <div className="rot-grid">
            {(['X', 'Y', 'Z'] as const).map((a, i) => (
              <button key={a} className="btn" onClick={() => rotateSelection(i as 0 | 1 | 2, 1)}>
                <Icon name="rotate" size={18} /> {a} 90°
              </button>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

const GESTURES: [string, string, string][] = [
  ['Move part', 'Drag part', 'Drag part'],
  ['Orbit', 'Drag empty space', 'Drag empty space'],
  ['Pan / zoom', 'Two fingers', 'Right-drag, wheel'],
  ['Add to selection', 'Long-press a part', 'Shift-click (or long-press)'],
  ['Box select', 'Long-press empty space, then drag', 'Shift-drag empty space'],
  ['Edit component', 'Double-tap', 'Double-click'],
];

function ProjectInspector() {
  const project = useStore((s) => s.project);
  const commit = useStore((s) => s.commit);
  const asmId = useContextAssemblyId();
  const asm = getAssembly(project, asmId);
  return (
    <>
      <div className="panel-head">
        <TextInput className="title-input" value={project.name} ariaLabel="Project name" onCommit={(v) => commit(renameProject(useStore.getState().project, v))} />
        <small className="soft">
          {asm.children.length} {asm.children.length === 1 ? 'item' : 'items'} · {asm.joints.length} joints at this level
        </small>
      </div>
      <div className="panel-scroll">
        <section className="panel-section">
          <SectionTitle>Joints</SectionTitle>
          <JointList />
        </section>
        <section className="panel-section">
          <details className="more-options" data-testid="gestures">
            <summary>Gestures · touch and mouse</summary>
          <div className="gesture-table">
            <span className="th">Action</span>
            <span className="th">Touch</span>
            <span className="th">Mouse</span>
            {GESTURES.flat().map((g, i) => (
              <span key={i}>{g}</span>
            ))}
          </div>
          </details>
        </section>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ cut list

function CutList() {
  const project = useStore((s) => s.project);
  const set = useStore((s) => s.set);
  const cl = useMemo(() => computeCutList(project), [project]);
  const u = project.units;
  const csv = () => {
    const rows = [['Qty', 'Name', 'Material', 'Length', 'Width', 'Thickness']];
    for (const r of cl.parts) rows.push([String(r.qty), r.name, MATERIALS[r.material]?.label ?? r.material, prettyLength(r.length, u), prettyLength(r.width, u), prettyLength(r.thickness, u)]);
    rows.push([]);
    rows.push(['Qty', 'Fastener', 'Diameter (mm)', 'Length (mm)']);
    for (const f of cl.fasteners) rows.push([String(f.qty), f.kind, String(f.diameter), String(f.length)]);
    const text = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
    a.download = `${project.name} cut list.csv`;
    a.click();
  };
  return (
    <>
      <div className="panel-head row">
        <div className="col grow">
          <div className="panel-title">Cut list</div>
          <small className="soft">Lengths include tenons and ends housed in dados</small>
        </div>
        <button className="icon-btn" aria-label="Close cut list" onClick={() => set({ rightTab: 'inspector' })}>
          <Icon name="close" />
        </button>
      </div>
      <div className="panel-scroll">
        <section className="panel-section">
          <SectionTitle>Parts</SectionTitle>
          {!cl.parts.length && <p className="empty">No parts yet.</p>}
          {cl.parts.length > 0 && (
            <div className="list-card" data-testid="cutlist">
              {cl.parts.map((r) => (
                <div key={r.key} className="list-row">
                  <span className="qty">{r.qty}×</span>
                  <div className="col grow min0">
                    <span className="strong">{r.name}</span>
                    <small className="soft">{MATERIALS[r.material]?.label ?? r.material}</small>
                  </div>
                  <span className="mono small right">
                    {prettyLength(r.length, u, { suffix: false })} × {prettyLength(r.width, u, { suffix: false })} × {prettyLength(r.thickness, u)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="panel-section">
          <SectionTitle>Hardware</SectionTitle>
          {!cl.fasteners.length && <p className="empty">No fasteners.</p>}
          {cl.fasteners.length > 0 && (
            <div className="chips">
              {cl.fasteners.map((f) => (
                <span key={`${f.kind}${f.diameter}${f.length}`} className="tag">
                  {f.qty} × {f.kind === 'pocket' ? 'pocket screw' : f.kind} <span className="mono">Ø{f.diameter} × {f.length} mm</span>
                </span>
              ))}
            </div>
          )}
          <p className="hint">
            {cl.jointCount} joints{cl.brokenJoints ? ` · ${cl.brokenJoints} broken` : ''}
          </p>
        </section>
      </div>
      <div className="panel-foot two-col">
        <button className="btn" onClick={csv}>
          <Icon name="export" /> CSV
        </button>
        <button
          className="btn primary"
          disabled={!cl.parts.length}
          onClick={() =>
            void downloadCutListPdf(project.name, cl, u).catch((e) =>
              isStaleChunkError(e)
                ? reloadForNewVersion('Open the cut list and tap Printable PDF again.')
                : useStore.getState().toast(`Couldn’t make the PDF: ${(e as Error).message}`, 'error'),
            )
          }
          data-testid="cutlist-pdf"
        >
          <Icon name="export" /> Printable PDF
        </button>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ join panel

function faceWord(ctx: JointContext, side: 'a' | 'b'): string {
  const c = ctx.contact!;
  let localAxis = c.axis as number;
  if (side === 'b') {
    const e = ctx.bToA.elements;
    for (let j = 0; j < 3; j++) if (Math.abs(e[j * 4 + c.axis]) > 0.5) localAxis = j;
  }
  return localAxis === 0 ? 'end' : localAxis === 2 ? 'edge' : 'face';
}

function contactSentence(ctx: JointContext, units: Units) {
  if (!ctx.aligned) return 'These parts are not square to each other';
  if (!ctx.contact) return ctx.overlap ? 'The parts cross through each other' : 'The parts are not touching';
  const kind = (d: { partType: string }) => (d.partType === 'board' ? 'a board' : 'a sheet');
  const { u } = planeAxes(ctx.contact);
  const len = ctx.contact.rect.max[u] - ctx.contact.rect.min[u];
  const b = faceWord(ctx, 'b');
  return `${b[0].toUpperCase()}${b.slice(1)} of ${kind(ctx.defB)} onto the ${faceWord(ctx, 'a')} of ${kind(ctx.defA)}, ${prettyLength(len, units)} of contact`;
}

/** "Wood screw 4 × 40" is clear; imperial names get their metric size too. */
const fastenerLabel = (f: CatalogFastener) => (f.custom || f.name.includes('"') ? `${f.name} · Ø${f.diameter} × ${f.length} mm` : f.name);

/**
 * Fastener library picker (DESIGN.md "Fastener library"): picking sets the
 * joint's diameter and length. The current size can be saved to "my
 * fasteners" under a name, and own entries removed.
 */
function FastenerPicker({ type, params, onPick }: { type: FastenerType; params: JointParams; onPick: (f: CatalogFastener) => void }) {
  const custom = useStore((s) => s.customFasteners);
  const signedIn = useStore((s) => !!s.auth.user);
  const list = fastenersFor(type, custom);
  const current = matchFastener(list, params.diameter, params.length);
  const [naming, setNaming] = useState<string | null>(null);
  const mine = list.filter((f) => f.custom);
  const stock = list.filter((f) => !f.custom);
  const save = () => {
    const name = naming?.trim();
    if (!name || typeof params.diameter !== 'number' || typeof params.length !== 'number') return;
    const entry: CatalogFastener = { id: `my:${Date.now().toString(36)}`, type, name, diameter: params.diameter, length: params.length, custom: true };
    void setCustomFasteners([...custom, entry]);
    setNaming(null);
  };
  return (
    <div className="field fastener-pick">
      <span>Fastener</span>
      <select
        className="text-input"
        aria-label="Fastener from the library"
        value={current?.id ?? ''}
        onChange={(e) => {
          const f = list.find((x) => x.id === e.target.value);
          if (f) onPick(f);
        }}
        data-testid="fastener-pick"
      >
        <option value="" disabled={!!current}>
          Custom size · Ø{String(params.diameter)} × {String(params.length)} mm
        </option>
        {mine.length > 0 && (
          <optgroup label="My fasteners">
            {mine.map((f) => (
              <option key={f.id} value={f.id}>
                {fastenerLabel(f)}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="Stock sizes">
          {stock.map((f) => (
            <option key={f.id} value={f.id}>
              {fastenerLabel(f)}
            </option>
          ))}
        </optgroup>
      </select>
      {naming !== null ? (
        <div className="row gap-8">
          <input
            className="text-input grow"
            autoFocus
            placeholder="Name, e.g. Spax 4 × 45"
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') setNaming(null);
            }}
            aria-label="Name for this fastener"
            data-testid="fastener-name"
          />
          <button className="btn small primary" disabled={!naming.trim()} onClick={save} data-testid="fastener-save">
            Save
          </button>
          <button className="btn small" onClick={() => setNaming(null)}>
            Cancel
          </button>
        </div>
      ) : current?.custom ? (
        <button className="link-btn" onClick={() => void setCustomFasteners(custom.filter((f) => f.id !== current.id))}>
          Remove “{current.name}” from my fasteners
        </button>
      ) : (
        !current && (
          <button className="link-btn" onClick={() => setNaming('')} data-testid="fastener-add">
            Save this size to my fasteners{signedIn ? '' : ' (this session; sign in to keep it)'}
          </button>
        )
      )}
    </div>
  );
}

/** plural fastener names for the spacing notes */
const FASTENER_NOUN: Partial<Record<string, string>> = { screws: 'screws', nails: 'nails', dowels: 'dowels', pocket: 'pocket screws' };

function ParamInput({ field, value, units, onChange }: { field: ParamField; value: JointParams[string] | undefined; units: Units; onChange: (v: JointParams[string]) => void }) {
  switch (field.kind) {
    case 'length':
      return (
        <label className="field">
          <span>{field.label}</span>
          <LengthInput value={typeof value === 'number' ? value : 0} units={units} min={field.min} onCommit={onChange} testId={`param-${field.key}`} />
          {field.help && <small className="hint">{field.help}</small>}
        </label>
      );
    case 'int':
    case 'number':
      return (
        <div className="field">
          <span>{field.label}</span>
          <Stepper
            label={field.label}
            value={typeof value === 'number' ? value : 0}
            min={field.min}
            max={field.max}
            step={field.kind === 'int' ? 1 : 0.05}
            onChange={onChange}
            testId={`param-${field.key}`}
          />
        </div>
      );
    case 'bool': {
      const on = typeof value === 'boolean' ? value : !!field.defaultOn;
      return (
        <button type="button" className={`pill-toggle ${on ? 'on' : ''}`} aria-pressed={on} title={field.help} data-testid={`param-${field.key}`} onClick={() => onChange(!on)}>
          {on && <Icon name="check" size={18} stroke={2.2} />} {field.label}
        </button>
      );
    }
    case 'select':
      return (
        <div className="field">
          <span>{field.label}</span>
          <Segmented label={field.label} value={value as string | number} options={field.options!} onChange={onChange} />
        </div>
      );
    case 'lengthList':
      return <LengthList field={field} value={Array.isArray(value) ? value : []} units={units} onChange={onChange} />;
  }
}

function LengthList({ field, value, units, onChange }: { field: ParamField; value: number[]; units: Units; onChange: (v: number[]) => void }) {
  const shown = value.map((v) => prettyLength(v, units, { suffix: false })).join(', ');
  const [text, setText] = useState(shown);
  return (
    <label className="field">
      <span>{field.label}</span>
      <input
        className="num-input"
        value={text}
        placeholder="Even spacing (auto)"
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

/** Name of a joint for messages: "Screws (2×4 ↔ 2×4)". */
function jointLabel(project: Project, asmId: string, jointId: string): string {
  // at this level, or inside a component ("… in Shelf")
  const owner = [asmId, ...Object.keys(project.definitions)].find(
    (id) => project.definitions[id]?.kind === 'assembly' && (project.definitions[id] as AssemblyDef).joints.some((x) => x.id === jointId),
  );
  if (!owner) return 'another joint';
  const j = (project.definitions[owner] as AssemblyDef).joints.find((x) => x.id === jointId)!;
  const name = (path: string[]) => pathName(project, owner, path).split(' › ').pop();
  const where = owner === asmId ? '' : ` in ${project.definitions[owner].name}`;
  return `${JOINT_SPECS[j.type]?.label ?? j.type} (${name(j.a.path)} ↔ ${name(j.b.path)})${where}`;
}

/**
 * Live check while joining (docs/DESIGN.md §6 "Hardware clashes"): would this
 * joint's screws / nails / dowels run into another fastener?
 */
function JoinClashWarning({ join }: { join: JoinRequest }) {
  const project = useStore((s) => s.project);
  const contextPath = useStore((s) => s.contextPath);
  const asmId = useContextAssemblyId();
  const lines = useMemo(() => {
    try {
      const before = new Set(Object.values(project.definitions).flatMap((d) => (d.kind === 'assembly' ? (d as AssemblyDef).joints.map((j) => j.id) : [])));
      const preview = applyJoinRequest(project, asmId, join);
      // the joints this join makes or edits (with the ones linked to the edited joint)
      const linked = new Set(join.jointId ? linkedJoints(getAssembly(preview, asmId), join.jointId).map((j) => j.id) : []);
      const mine = (id: string) => !before.has(id) || linked.has(id);
      const d = buildSceneData(preview, contextPath, null);
      const hits = d.clashes.filter((c) => mine(c.jointA) || mine(c.jointB));
      if (!hits.length) return null;
      const what = JOINT_SPECS[join.type]?.label.toLowerCase().replace(' / brads', '') ?? 'fasteners';
      const name = (id: string) => jointLabel(preview, asmId, id);
      const out: string[] = [];
      // this joint's fasteners running into things
      const own = hits.filter((c) => mine(c.jointA));
      if (own.length) {
        const targets = [
          ...new Set(
            own.map((c) => (c.kind === 'cut' ? `the cut of ${name(c.jointB)}` : mine(c.jointB) ? 'each other' : `the hardware of ${name(c.jointB)}`)),
          ),
        ];
        const n = new Set(own.flatMap((c) => (c.kind === 'fastener' && mine(c.jointB) ? [c.a, c.b] : [c.a]))).size;
        out.push(`${n} ${what} ${n === 1 ? 'runs into' : 'run into'} ${targets.join(', ')}.`);
      }
      // this joint's cut crossed by other joints' fasteners
      const crossed = hits.filter((c) => c.kind === 'cut' && mine(c.jointB) && !mine(c.jointA));
      if (crossed.length) {
        const n = new Set(crossed.map((c) => c.a)).size;
        out.push(`Its cut runs through ${n} fastener${n > 1 ? 's' : ''} of ${[...new Set(crossed.map((c) => name(c.jointA)))].join(', ')}.`);
      }
      // other fasteners hitting this joint's fasteners
      const theirs = hits.filter((c) => c.kind === 'fastener' && mine(c.jointB) && !mine(c.jointA));
      if (theirs.length && !own.length) {
        const n = new Set(theirs.map((c) => c.b)).size;
        out.push(`${n} ${what} ${n === 1 ? 'runs into' : 'run into'} the hardware of ${[...new Set(theirs.map((c) => name(c.jointA)))].join(', ')}.`);
      }
      return out;
    } catch {
      return null;
    }
  }, [project, contextPath, asmId, join]);
  if (!lines?.length) return null;
  return (
    <div className="bite bad" data-testid="join-clash">
      <Icon name="warn" size={16} stroke={2.2} />
      <span>
        {lines.join(' ')} Change the count, inset or length, or move the parts — shown in red in the view.
      </span>
    </div>
  );
}

function JoinPanel() {
  const project = useStore((s) => s.project);
  const join = useStore((s) => s.join)!;
  const set = useStore((s) => s.set);
  const asmId = useContextAssemblyId();
  const ctx = useMemo(() => requestContext(project, asmId, join), [project, asmId, join]);
  const pairs = useMemo(() => pairChoices(project, asmId, join), [project, asmId, join]);
  const plan = useMemo(() => planJoin(project, asmId, join), [project, asmId, join]);
  const update = (patch: Partial<typeof join>) => set({ join: { ...join, ...patch } });
  // keyboard / screen-reader users land in the panel when a join starts
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), [join.instA, join.instB, join.jointId]);
  if (!ctx) {
    return (
      <div className="panel-scroll">
        <p className="danger-text">The joined parts no longer exist.</p>
        <button className="btn" onClick={() => set({ join: null })}>
          Close
        </button>
      </div>
    );
  }
  const options = jointOptions(ctx);
  const available = options.filter((o) => !o.reason);
  const unavailable = options.filter((o) => o.reason);
  const suggested = suggestedJointType(ctx);
  const spec = JOINT_SPECS[join.type];
  const result = spec.compute(ctx, join.params);
  const bite = join.type === 'screws' || join.type === 'nails' ? fastenerBite(ctx, join.params) : null;
  const count = result.ok ? plan.reduce((n, x) => n + (x.skip ? 0 : x.fasteners), 0) : 0;
  const pairCount = plan.filter((x) => !x.skip).length;
  const skipOf = new Map(plan.map((x) => [pairKey(x), x.skip]));
  const leaf = (path: string[]) => pathName(project, asmId, path).split(' › ').pop();
  const pick = (type: JointType) => update({ type, params: recallParams(useStore.getState().joinMemory, type, ctx) });
  const nameA = pathName(project, asmId, join.a.path).split(' › ').pop();
  const nameB = pathName(project, asmId, join.b.path).split(' › ').pop();
  const verb = `${join.jointId ? 'Update' : 'Apply'} join`;
  const applyLabel = count
    ? `${verb} · ${count} ${spec.label.toLowerCase().replace(' / brads', '')}`
    : pairCount > 1
      ? `${verb} · ${pairCount} pairs`
      : verb;

  return (
    <div className="join-panel" data-testid="join-panel">
      <div className="panel-head">
        <h2 className="panel-title big" tabIndex={-1} ref={titleRef}>
          {join.jointId ? 'Edit join' : 'Join'}{' '}
          {pairCount > 1 ? joinTitle(project, asmId, plan.filter((x) => !x.skip)) : `${nameA} to ${nameB}`}
        </h2>
        <small className="soft">{contactSentence(ctx, project.units)}</small>
      </div>
      <div className="panel-scroll">
        <section className="panel-section">
          {pairs.length > 1 && (
            <div className="col" style={{ gap: 8 }} role="group" aria-label="Touching parts" data-testid="join-pairs">
              <span className="strong">
                Touching parts · {pairCount} of {pairs.length} selected
              </span>
              {pairs.map((p) => {
                const skip = p.on ? skipOf.get(pairKey(p)) : null;
                return (
                  <Toggle
                    key={pairKey(p)}
                    on={p.on}
                    // the edited joint stays; a new join keeps at least one pair
                    disabled={p.primary && (!!join.jointId || !join.also?.length)}
                    onChange={(on) => set({ join: togglePair(project, asmId, join, p, on) })}
                    title={`${leaf(p.a.path)} ↔ ${leaf(p.b.path)}`}
                    sub={skip ? `Skipped: ${skip}` : p.primary && pairs.length > 1 ? 'Settings below are for this pair' : undefined}
                    testId="join-pair"
                  />
                );
              })}
              {pairCount > 1 && <small className="hint">The other pairs get the same method, with the settings you change applied on top of their own suggestions.</small>}
            </div>
          )}
          <div className="ab-row">
            <div className="col grow min0">
              <span>
                <span className="sq act" /> <b>A</b> {nameA} <small className="soft">receives / gets cut</small>
              </span>
              <span>
                <span className="sq assist" /> <b>B</b> {nameB}
              </span>
            </div>
            <button className="btn small" onClick={() => set({ join: swapRequest(project, asmId, join, true, useStore.getState().joinMemory) })} data-testid="swap-ab">
              <Icon name="swap" size={18} /> Swap
            </button>
          </div>
        </section>
        <section className="panel-section">
          <SectionTitle>Method</SectionTitle>
          <div className="method-grid" role="radiogroup" aria-label="Join method">
            {available.map((o) => (
              <button
                key={o.type}
                role="radio"
                aria-checked={join.type === o.type}
                className="method"
                onClick={() => pick(o.type)}
                data-testid={`jt-${o.type}`}
              >
                <span className="strong">{JOINT_SPECS[o.type].label}</span>
                {o.type === suggested ? (
                  <span className="act-text strong tiny">Suggested</span>
                ) : jointAdvice(ctx, o.type).length ? (
                  <span className="warn-text strong tiny">Weak here</span>
                ) : (
                  <span className="soft tiny">{JOINT_HINTS[o.type]}</span>
                )}
              </button>
            ))}
          </div>
          {jointAdvice(ctx, join.type).map((t) => (
            <div key={t} className="bite warn" data-testid="joint-advice">
              <Icon name="warn" size={16} stroke={2.2} />
              <span>{t}</span>
            </div>
          ))}
          {unavailable.length > 0 && (
            <div className="not-possible">
              <span className="strong ink">Not possible for this contact</span>
              {unavailable.map((o) => (
                <span key={o.type}>
                  <b>{JOINT_SPECS[o.type].label}</b> — {o.reason}
                </span>
              ))}
            </div>
          )}
        </section>
        <section className="panel-section">
          <SectionTitle>{spec.label}</SectionTitle>
          <p className="hint">{spec.description}</p>
          {fastenerTypeFor(join.type) && (
            <FastenerPicker
              type={fastenerTypeFor(join.type)!}
              params={join.params}
              onPick={(f) => update({ params: { ...join.params, diameter: f.diameter, length: f.length } })}
            />
          )}
          <div className="param-grid">
            {spec.fields
              .filter((f) => f.kind !== 'bool')
              .filter((f) => !f.showIf || f.showIf(join.params))
              .map((f) => (
                <ParamInput
                  key={`${join.type}-${f.key}`}
                  field={f}
                  value={join.params[f.key]}
                  units={project.units}
                  onChange={(v) => update({ params: { ...join.params, [f.key]: v } })}
                />
              ))}
          </div>
          <div className="chips">
            {spec.fields
              .filter((f) => f.kind === 'bool')
              .filter((f) => !f.showIf || f.showIf(join.params))
              .map((f) => (
                <ParamInput key={f.key} field={f} value={join.params[f.key]} units={project.units} onChange={(v) => update({ params: { ...join.params, [f.key]: v } })} />
              ))}
          </div>
          {bite && (
            <div className={`bite ${bite.level}`}>
              <Icon name={bite.level === 'ok' ? 'check' : 'warn'} size={16} stroke={2.2} />
              <span>{bite.text}</span>
            </div>
          )}
          {result.ok &&
            spec.family === 'fastener' &&
            typeof join.params.inset === 'number' &&
            ctx.contact &&
            spacingNotes(ctx.contact, join.params, (mm) => prettyLength(mm, project.units), FASTENER_NOUN[join.type]).map((n) => (
              <div key={n.text} className={`bite ${n.level}`} data-testid="inset-note">
                <Icon name="warn" size={16} stroke={2.2} />
                <span>{n.text}</span>
              </div>
            ))}
          {result.ok && <JoinClashWarning join={join} />}
          {spec.fields.length > 0 && (
            <button className="link-btn" onClick={() => update({ params: spec.defaults(ctx) })}>
              Reset to suggested values
            </button>
          )}
          {!result.ok && <p className="danger-text">{result.reason}</p>}
        </section>
      </div>
      <div className="panel-foot two-col wide-second">
        <button className="btn big" onClick={() => set({ join: null })} data-testid="join-cancel">
          Cancel
        </button>
        <button className="btn big primary" disabled={!result.ok} onClick={commitJoin} data-testid="join-apply">
          {applyLabel}
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ make component

function MakeComponentPanel() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const draft = useStore((s) => s.makeComponent)!;
  const set = useStore((s) => s.set);
  const asmId = useContextAssemblyId();
  const summary = useMemo(() => {
    const asm = getAssembly(project, asmId);
    const sel = new Set(selection);
    const groups = new Map<string, { name: string; detail: string; n: number }>();
    for (const c of asm.children) {
      if (!sel.has(c.id)) continue;
      const d = project.definitions[c.defId];
      if (!d) continue;
      const detail =
        d.kind === 'part'
          ? `${prettyLength(d.thickness, project.units, { suffix: false })}×${prettyLength(d.width, project.units, { suffix: false })} · ${prettyLength(d.length, project.units)}`
          : 'component';
      const key = `${d.name}|${detail}`;
      const g = groups.get(key) ?? { name: d.name, detail, n: 0 };
      g.n++;
      groups.set(key, g);
    }
    const inside = asm.joints.filter((j) => sel.has(j.a.path[0]) && sel.has(j.b.path[0]));
    const byType = new Map<string, number>();
    for (const j of inside) byType.set(j.type, (byType.get(j.type) ?? 0) + 1);
    return { groups: [...groups.values()], joints: inside.length, byType: [...byType.entries()] };
  }, [project, asmId, selection]);

  return (
    <div className="make-panel" data-testid="make-panel">
      <div className="panel-head">
        <div className="panel-title big">Make component</div>
        <small className="soft">
          {selection.length} {selection.length === 1 ? 'item' : 'items'} and the {summary.joints} {summary.joints === 1 ? 'joint' : 'joints'} between them
        </small>
      </div>
      <div className="panel-scroll">
        <section className="panel-section">
          <label className="field">
            <span>Name</span>
            <input
              className="text-input"
              value={draft.name}
              onChange={(e) => set({ makeComponent: { name: e.target.value } })}
              onKeyDown={(e) => e.key === 'Enter' && commitMakeComponent()}
              data-testid="component-name"
              autoFocus
            />
          </label>
        </section>
        <section className="panel-section">
          <SectionTitle>Contents</SectionTitle>
          {!summary.groups.length && <p className="empty">Tap parts in the view to add them.</p>}
          {summary.groups.length > 0 && (
            <div className="list-card">
              {summary.groups.map((g) => (
                <div key={`${g.name}${g.detail}`} className="list-row">
                  <span className="grow">{g.name}</span>
                  <span className="mono small soft">{g.detail}</span>
                  <span className="strong">×{g.n}</span>
                </div>
              ))}
            </div>
          )}
        </section>
        {summary.byType.length > 0 && (
          <section className="panel-section">
            <SectionTitle>Joints inside</SectionTitle>
            <div className="chips">
              {summary.byType.map(([t, n]) => (
                <span key={t} className="tag">
                  {JOINT_SPECS[t as JointType]?.label ?? t} ×{n}
                </span>
              ))}
            </div>
          </section>
        )}
        <section className="panel-section">
          <button className="btn" onClick={selectConnected}>
            <Icon name="connected" /> Select connected
          </button>
          <p className="hint">The selection becomes one copy you can move as a unit. Its outer faces snap and join like any part; editing it updates every copy.</p>
        </section>
      </div>
      <div className="panel-foot two-col wide-second">
        <button className="btn big" onClick={() => set({ makeComponent: null })}>
          Cancel
        </button>
        <button className="btn big primary" disabled={!selection.length} onClick={commitMakeComponent} data-testid="create-component">
          Create component
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ mate

const MATE_LABEL: Record<MateType, { label: string; hint: string }> = {
  touch: { label: 'Touch', hint: 'The faces meet, facing each other — e.g. a rail’s end against a leg.' },
  flush: { label: 'Flush', hint: 'The faces line up in one plane, facing the same way — e.g. level tops.' },
  coincident: { label: 'Meet', hint: 'The point lands on the other point (or in the plane of the other face).' },
};

function MatePanel() {
  const project = useStore((s) => s.project);
  const mate = useStore((s) => s.mate)!;
  const set = useStore((s) => s.set);
  const asmId = useContextAssemblyId();
  const out = useMemo(() => mateOutcome(project, asmId, mate), [project, asmId, mate]);
  const nameOf = (p?: MatePick) => {
    if (!p) return null;
    return displayName(project, asmId, p.target);
  };
  const [m, f] = mate.picks;
  const types = m && f ? mateTypesFor(m.kind, f.kind) : mateTypesFor(mate.pickKind, mate.pickKind);
  const update = (patch: Partial<typeof mate>) => set({ mate: { ...mate, ...patch } });
  const what = mate.pickKind === 'face' ? 'face' : 'point';
  const bothFaces = m?.kind === 'face' && f?.kind === 'face';
  return (
    <div className="make-panel" data-testid="mate-panel">
      <div className="panel-head">
        <div className="panel-title big">Mate</div>
        <small className="soft">Put a face or point of one part onto another</small>
      </div>
      <div className="panel-scroll">
        <section className="panel-section">
          <SectionTitle>Tap picks</SectionTitle>
          <Segmented
            label="Tap picks"
            value={mate.pickKind}
            options={[
              { value: 'face', label: 'Faces' },
              { value: 'point', label: 'Points' },
            ]}
            onChange={(v) => update({ pickKind: v })}
            testIdPrefix="mate-kind"
          />
          <p className="hint">{mate.pickKind === 'face' ? 'Tap anywhere on a face.' : 'Tap near a corner, an edge’s middle or a face’s centre.'}</p>
        </section>
        <section className="panel-section">
          <div className="list-card">
            <div className="list-row">
              <span className="swatch-dot act" />
              <span className="grow">
                <b>Moves</b> · {m ? `${nameOf(m)} — ${m.kind}` : <span className="soft">tap a {what} on the part to move</span>}
              </span>
            </div>
            <div className="list-row">
              <span className="swatch-dot assist" />
              <span className="grow">
                <b>Stays</b> · {f ? `${nameOf(f)} — ${f.kind}` : <span className="soft">{m ? `now tap a ${what} on the part it goes to` : '—'}</span>}
              </span>
            </div>
          </div>
          {m && f && (
            <button className="btn" onClick={swapMatePicks} data-testid="mate-swap">
              <Icon name="swap" /> Swap which part moves
            </button>
          )}
        </section>
        <section className="panel-section">
          <SectionTitle>How</SectionTitle>
          <Segmented
            label="Mate type"
            value={types.includes(mate.type) ? mate.type : types[0]}
            options={types.map((t) => ({ value: t, label: MATE_LABEL[t].label }))}
            onChange={(t) => update({ type: t })}
            testIdPrefix="mate-type"
          />
          <p className="hint">{MATE_LABEL[types.includes(mate.type) ? mate.type : types[0]].hint}</p>
          <div className="field-grid">
            <label className="field">
              <span>Gap</span>
              <LengthInput value={mate.offset} units={project.units} onCommit={(mm) => update({ offset: mm })} ariaLabel="Gap" testId="mate-gap" />
            </label>
          </div>
          {(bothFaces || !m) && mate.pickKind === 'face' && (
            <Toggle on={mate.centre} onChange={(v) => update({ centre: v })} title="Centre on the face" sub="Also slide it so the two faces’ centres line up" />
          )}
          {mateBlocked(project, asmId, mate) && (
            <p className="hint warn" data-testid="mate-blocked">
              These parts are joined to each other, so they can’t be mated. Pick a part outside this joined group, or remove the joint first.
            </p>
          )}
          {out && out.result.turned > 0.5 && <p className="hint">The part will turn {Math.round(out.result.turned)}° so the faces are parallel.</p>}
        </section>
      </div>
      <div className="panel-foot two-col wide-second">
        <button className="btn big" onClick={closeMate}>
          Done
        </button>
        <button className="btn big primary" disabled={!out} onClick={applyMate} data-testid="mate-apply">
          Apply mate
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ panel

export function RightPanel() {
  const tab = useStore((s) => s.rightTab);
  const join = useStore((s) => s.join);
  const make = useStore((s) => s.makeComponent);
  const mate = useStore((s) => s.mate);
  const selection = useStore((s) => s.selection);
  const set = useStore((s) => s.set);
  let body;
  if (join) body = <JoinPanel />;
  else if (mate) body = <MatePanel />;
  else if (make) body = <MakeComponentPanel />;
  else if (tab === 'cutlist') body = <CutList />;
  else if (selection.length === 1) body = <SingleInspector key={selection[0]} id={selection[0]} />;
  else if (selection.length > 1) body = <MultiInspector count={selection.length} />;
  else body = <ProjectInspector />;
  return (
    <aside className={`right-panel ${join ? 'wide' : ''}`} aria-label={join ? 'Join settings' : 'Inspector'}>
      <button className="icon-btn drawer-close show-narrow" aria-label="Close panel" onClick={() => set({ rightOpen: false })}>
        <Icon name="close" />
      </button>
      {body}
    </aside>
  );
}
