/**
 * Editor chrome (design: "1 · Workspace"): header, tool rail and the overlays
 * that float over the 3D viewport.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useStore, useContextAssemblyId, getContextAssemblyId, type ViewDir } from '../store/useStore';
import { getAssembly } from '../model/geometry';
import { JOINT_SPECS, planeAxes } from '../model/joints';
import { prettyLength } from '../model/units';
import type { AssemblyDef, Project, Units } from '../model/types';
import { renameProject, setUnits } from '../model/project';
import type { SnapGuide } from '../model/snapping';
import { applyMate, closeMate, mateOutcome, startMate } from './mateLogic';
import { Icon, ProjectionIcon, ViewIcon } from './Icon';
import { Segmented, TextInput } from './controls';
import { buildSceneData } from '../viewport/sceneData';
import {
  contactsOf,
  deleteSelection,
  editJoint,
  joinTarget,
  duplicateSelection,
  exitContext,
  explodeSelection,
  exportProject,
  goToProjects,
  joinWith,
  startJoinAround,
  makeComponentFromSelection,
  commitMakeComponent,
  canMakeComponent,
  snapSelectionToFloor,
  selectConnected,
  startJoin,
  type ContactInfo,
} from './actions';
import { enterComponent } from '../viewport/interaction';
import { instanceLabel, newJoinRequestAmong, pairStatus, requestContext, type PairStatus } from './joinLogic';
import { useMenu } from './a11y';
import { rememberUnits } from '../persistence/autosave';
import { displayName } from '../model/names';

// ------------------------------------------------------------------ header

function saveLabel(state: string, signedIn: boolean) {
  // signed out nothing is stored: the exported file is the only copy (docs/BACKEND.md §6)
  if (!signedIn) return state === 'saved' ? 'Not signed in · export to keep it' : 'Changes not exported';
  switch (state) {
    case 'saved':
      return 'Saved to your account';
    case 'saving':
      return 'Saving…';
    case 'error':
      return 'Couldn’t save — export a file to be safe';
    default:
      return 'Unsaved changes';
  }
}

export function Header() {
  const name = useStore((s) => s.project.name);
  const units = useStore((s) => s.project.units);
  const saveState = useStore((s) => s.saveState);
  const signedIn = useStore((s) => !!s.auth.user);
  const googleReady = useStore((s) => s.auth.google || s.auth.devLogin);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const join = useStore((s) => s.join);
  const make = useStore((s) => s.makeComponent);
  const selCount = useStore((s) => s.selection.length);
  const rightOpen = useStore((s) => s.rightOpen);
  const s = useStore.getState;

  if (join) {
    return (
      <header className="header">
        <div className="mode-pill">
          <Icon name="join" size={18} /> Join mode
        </div>
        <h1 className="project-title">{name}</h1>
        <div className="grow" />
        <span className="header-note hide-narrow">The rest of the model is locked until you apply or cancel</span>
        <button className="btn show-narrow" aria-expanded={rightOpen} onClick={() => s().set({ rightOpen: !rightOpen })} data-testid="join-settings">
          <Icon name="panel" /> <span className="hide-tiny">Join settings</span>
        </button>
        <button className="icon-btn show-narrow" aria-label="Cancel join" title="Cancel join" onClick={() => s().set({ join: null })} data-testid="join-cancel">
          <Icon name="close" size={22} />
        </button>
      </header>
    );
  }

  return (
    <header className="header">
      <button className="icon-btn" aria-label="All projects" title="All projects" onClick={() => void goToProjects()} data-testid="projects">
        <Icon name="back" size={22} />
      </button>
      <div className="title-block">
        <h1 className="project-title">
          <TextInput className="title-input header-title" value={name} ariaLabel="Project name" onCommit={(v) => s().commit(renameProject(s().project, v))} testId="project-name" />
        </h1>
        <div className={`save-status ${signedIn ? saveState : `local ${saveState}`}`} data-testid="save-state">
          <span className="dot" />
          <span>{saveLabel(saveState, signedIn)}</span>
        </div>
      </div>
      <div className="grow" />
      {make && (
        <div className="act-pill hide-narrow">
          {selCount} {selCount === 1 ? 'part' : 'parts'} selected
          <button className="link-btn" onClick={() => s().select([])}>
            Clear
          </button>
        </div>
      )}
      {!signedIn && googleReady && (
        <button className="btn hide-narrow" onClick={() => void goToProjects()} title="Sign in to save projects to your account" data-testid="header-signin">
          Sign in to save
        </button>
      )}
      <div className="header-tools">
        <button className="icon-btn" disabled={!canUndo} onClick={() => s().undo()} aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="undo">
          <Icon name="undo" size={22} />
        </button>
        <button className="icon-btn" disabled={!canRedo} onClick={() => s().redo()} aria-label="Redo" title="Redo (Ctrl+Shift+Z)" data-testid="redo">
          <Icon name="redo" size={22} />
        </button>
        <Segmented
          className="hide-phone"
          label="Units"
          value={units}
          options={[
            { value: 'in', label: 'in' },
            { value: 'mm', label: 'mm' },
          ]}
          onChange={(u) => {
            s().commit(setUnits(s().project, u));
            rememberUnits(u);
          }}
          testIdPrefix="units"
        />
        <button className="btn hide-narrow" onClick={exportProject} data-testid="export">
          <Icon name="export" /> Export
        </button>
        <button className="btn show-narrow" aria-expanded={rightOpen} onClick={() => s().set({ rightOpen: !rightOpen })} data-testid="toggle-inspector">
          <Icon name="panel" /> <span className="hide-phone">Details</span>
        </button>
        <MoreMenu signIn={!signedIn && googleReady} units={units} />
      </div>
    </header>
  );
}

/** Narrow screens: what the header has no room for (Export, Sign in). */
function MoreMenu({ signIn, units }: { signIn: boolean; units: Units }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useMenu(open, () => setOpen(false), ref);
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  return (
    <div className="menu-anchor show-narrow" ref={ref}>
      <button className="icon-btn" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="more-menu">
        <Icon name="more" size={22} />
      </button>
      {open && (
        <div className="menu right" role="menu" aria-label="More">
          {/* phones: the units toggle moves here to give the project name room */}
          {(['in', 'mm'] as const).map((u) => (
            <button
              key={u}
              role="menuitemradio"
              aria-checked={units === u}
              className="show-phone"
              onClick={pick(() => {
                const st = useStore.getState();
                st.commit(setUnits(st.project, u));
                rememberUnits(u);
              })}
              data-testid={`menu-units-${u}`}
            >
              <Icon name={units === u ? 'check' : 'blank'} /> {u === 'in' ? 'Inches' : 'Millimetres'}
            </button>
          ))}
          <div className="menu-sep show-phone" />
          <button role="menuitem" onClick={pick(exportProject)} data-testid="menu-export">
            <Icon name="export" /> Export file
          </button>
          {signIn && (
            <button role="menuitem" onClick={pick(() => void goToProjects())} data-testid="menu-signin">
              <Icon name="lock" /> Sign in to save
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ tool rail

function RailButton({
  icon,
  label,
  on,
  disabled,
  onClick,
  testId,
}: {
  icon: string;
  label: string;
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button className={`rail-btn ${on ? 'on' : ''}`} aria-pressed={on} disabled={disabled} onClick={onClick} data-testid={testId}>
      <Icon name={icon} size={24} />
      <span>{label}</span>
    </button>
  );
}

export function ToolRail() {
  const sel = useStore((s) => s.selection.length);
  const canComponent = useStore((s) => canMakeComponent(s.project, getContextAssemblyId(), s.selection));
  const tool = useStore((s) => s.tool);
  const leftPanel = useStore((s) => s.leftPanel);
  const rightTab = useStore((s) => s.rightTab);
  const join = useStore((s) => s.join);
  const mate = useStore((s) => s.mate);
  const s = useStore.getState;
  const locked = !!join || !!mate;
  return (
    <nav className="rail" aria-label="Tools">
      <RailButton icon="select" label="Select" on={tool === 'select'} disabled={locked} onClick={() => s().set({ tool: 'select' })} testId="tool-select" />
      <RailButton
        icon="rotate"
        label="Rotate"
        on={tool === 'rotate'}
        disabled={locked}
        onClick={() => s().set({ tool: tool === 'rotate' ? 'select' : 'rotate' })}
        testId="tool-rotate"
      />
      <div className="rail-sep" />
      <RailButton icon="addPart" label="Add part" disabled={locked} onClick={() => s().set({ newPartOpen: true })} testId="tool-add" />
      <RailButton icon="mate" label="Mate" on={!!mate} disabled={!!join} onClick={() => (mate ? closeMate() : startMate())} testId="tool-mate" />
      <RailButton icon="join" label="Join" disabled={locked || !sel} onClick={joinFromSelection} testId="tool-join" />
      <RailButton icon="component" label="Component" disabled={locked || !canComponent} onClick={makeComponentFromSelection} testId="tool-component" />
      <div className="rail-grow" />
      <RailButton
        icon="scene"
        label="Scene"
        on={leftPanel === 'scene'}
        disabled={locked}
        onClick={() => s().set({ leftPanel: leftPanel === 'scene' ? null : 'scene' })}
        testId="tool-scene"
      />
      <RailButton
        icon="library"
        label="Library"
        on={leftPanel === 'library'}
        disabled={locked}
        onClick={() => s().set({ leftPanel: leftPanel === 'library' ? null : 'library' })}
        testId="tool-library"
      />
      <RailButton
        icon="cutlist"
        label="Cut list"
        on={rightTab === 'cutlist'}
        disabled={locked}
        onClick={() => s().set({ rightTab: rightTab === 'cutlist' ? 'inspector' : 'cutlist', rightOpen: true })}
        testId="tool-cutlist"
      />
    </nav>
  );
}

/** Join button logic: two selected → join them; one selected → join with its first unjoined contact. */
export function joinFromSelection() {
  const st = useStore.getState();
  if (st.selection.length === 1) {
    // every part it touches and isn't joined to yet, in one join
    if (startJoinAround(st.selection[0])) return;
    const contacts = contactsOf(st.project, getContextAssemblyId(), st.selection[0]);
    const target = joinTarget(contacts);
    if (target) joinWith(target.otherId);
    else if (contacts.some((c) => c.overlap)) st.toast('This part passes through another one at an angle. Move it clear, then drag it against the part to join.', 'error');
    else st.toast('Nothing is touching this part. Drag it against another one first — it snaps.', 'error');
    return;
  }
  startJoin();
}

// ------------------------------------------------------------------ overlays

const SNAP_LABEL: Record<SnapGuide['kind'], string> = {
  face: 'face to face',
  floor: 'on the floor',
  edge: 'flush edges',
  center: 'centred',
  grid: 'grid',
};

function MateChip() {
  const mate = useStore((s) => s.mate);
  if (!mate) return null;
  const what = mate.pickKind === 'face' ? 'face' : 'point';
  const text =
    mate.picks.length === 0
      ? `Tap a ${what} on the part to move`
      : mate.picks.length === 1
        ? `Now tap a ${what} on the part it goes to`
        : 'Check the preview, then Apply mate';
  return (
    <div className="chip light" data-testid="mate-chip">
      <Icon name="mate" />
      <b>{text}</b>
    </div>
  );
}

function SnapChip() {
  const drag = useStore((s) => s.drag);
  const snapping = useStore((s) => s.snapping);
  if (!drag) return null;
  if (drag.lock)
    return (
      <div className="chip assist" data-testid="lock-chip">
        <Icon name="lock" />
        <span>Locked to the {drag.lock.axis === 0 ? 'X' : 'Z'} axis · release Shift to move freely</span>
      </div>
    );
  const guides = drag.guides.filter((g) => g.kind !== 'grid');
  if (!snapping) return <div className="chip neutral">Snapping off</div>;
  if (!guides.length) return <div className="chip neutral">Drag against a part to snap</div>;
  const main = guides[0];
  const aligned = guides.filter((g) => g.kind === 'edge' || g.kind === 'center').length;
  return (
    <div className="chip assist" data-testid="snap-chip">
      <Icon name="magnet" />
      <span>Snap: {SNAP_LABEL[main.kind]}</span>
      {guides.length > 1 && (
        <span className="mono soft">
          {guides.length} axes{aligned ? ` · aligned ${aligned} edge${aligned > 1 ? 's' : ''}` : ''}
        </span>
      )}
    </div>
  );
}

const VIEW_LABEL: Record<ViewDir, string> = {
  iso: 'Isometric',
  front: 'Front',
  back: 'Back',
  left: 'Left',
  right: 'Right',
  top: 'Top',
  bottom: 'Bottom',
};

/** The six sides laid out as an unfolded cube around Front, plus Iso. */
const VIEW_NET: (ViewDir | null)[][] = [
  [null, 'top', null, null],
  ['left', 'front', 'right', 'back'],
  [null, 'bottom', null, null],
];

/** Left/Right walk the cube net (Up/Down are the menu's own cycle). */
function netArrows(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  items[(at + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length].focus();
}

function ViewGroup() {
  const view = useStore((s) => s.view);
  const projection = useStore((s) => s.projection);
  const snapping = useStore((s) => s.snapping);
  const xray = useStore((s) => s.xray);
  const s = useStore.getState;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useMenu(open, () => setOpen(false), ref);
  const pick = (v: ViewDir) => {
    s().set({ view: v, frameRequest: s().frameRequest + 1 });
    setOpen(false);
  };
  const ortho = projection === 'orthographic';
  return (
    <div className="view-group" role="group" aria-label="View">
      <div className="menu-anchor" ref={ref}>
        <button
          className="on"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`View direction: ${VIEW_LABEL[view]}`}
          title={`View: ${VIEW_LABEL[view]}`}
          onClick={() => setOpen(!open)}
          data-testid="view-menu"
        >
          <ViewIcon view={view} />
        </button>
        {open && (
          <div className="view-pop" role="menu" aria-label="View direction">
            <div className="view-net" role="group" aria-label="Sides" onKeyDown={netArrows}>
              {VIEW_NET.flat().map((v, i) =>
                v ? (
                  <button
                    key={v}
                    role="menuitemradio"
                    aria-checked={view === v}
                    aria-label={`${VIEW_LABEL[v]} view`}
                    title={VIEW_LABEL[v]}
                    className={view === v ? 'on' : ''}
                    onClick={() => pick(v)}
                    data-testid={`view-${v}`}
                  >
                    <ViewIcon view={v} size={28} />
                  </button>
                ) : (
                  <span key={i} />
                ),
              )}
            </div>
            <button
              role="menuitemradio"
              aria-checked={view === 'iso'}
              aria-label="Isometric view"
              title="Isometric"
              className={`view-iso ${view === 'iso' ? 'on' : ''}`}
              onClick={() => pick('iso')}
              data-testid="view-iso"
            >
              <ViewIcon view="iso" size={28} />
            </button>
          </div>
        )}
      </div>
      <button
        aria-label="Orthographic projection"
        aria-pressed={ortho}
        className={ortho ? 'on-soft' : ''}
        title={ortho ? 'Orthographic: no perspective, parallel lines stay parallel (tap for perspective)' : 'Perspective (tap for orthographic)'}
        onClick={() => s().set({ projection: ortho ? 'perspective' : 'orthographic' })}
        data-testid="projection"
      >
        <ProjectionIcon mode={projection} />
      </button>
      <div className="vg-sep" />
      <button aria-label="Fit all parts in view" title="Fit all" onClick={() => s().set({ frameRequest: s().frameRequest + 1 })}>
        <Icon name="fit" />
      </button>
      <button aria-label="Snapping" title={snapping ? 'Snapping on: parts snap to faces, edges and a 5 mm grid' : 'Snapping off'} aria-pressed={snapping} className={snapping ? 'on-soft' : ''} onClick={() => s().set({ snapping: !snapping })} data-testid="snap">
        <Icon name="magnet" />
      </button>
      <button aria-label="X-ray" title="X-ray: see fasteners and hidden cuts" aria-pressed={xray} className={xray ? 'on-soft' : ''} onClick={() => s().set({ xray: !xray })} data-testid="xray">
        <Icon name="eye" />
      </button>
    </div>
  );
}

/** One line under the selection title, and whether it's a warning. */
function selectionSummary(
  count: number,
  contacts: ContactInfo[] | null,
  pair: PairStatus | null,
  project: Project,
  asmId: string,
): { text: string; warn?: boolean } {
  if (contacts) {
    const crossing = contacts.filter((c) => c.overlap);
    if (crossing.length) return { text: `Passes through ${crossing.map((c) => c.name).join(', ')}`, warn: true };
    if (!contacts.length) return { text: 'Not touching anything' };
    const unjoined = contacts.filter((c) => !c.joints.length).length;
    return { text: `Touching ${contacts.length} ${contacts.length === 1 ? 'part' : 'parts'} · ${unjoined ? `${unjoined} not joined` : 'all joined'}` };
  }
  if (pair) return PAIR_SUMMARY[pair.state](pair, getAssembly(project, asmId));
  return { text: count > 1 ? 'Move, copy or make a component' : '' };
}

const PAIR_SUMMARY: Record<PairStatus['state'], (p: PairStatus, asm: AssemblyDef) => { text: string; warn?: boolean }> = {
  joined: (p, asm) => {
    const types = asm.joints.filter((j) => p.jointIds.includes(j.id)).map((j) => JOINT_SPECS[j.type]?.label ?? j.type);
    return { text: `Joined · ${[...new Set(types)].join(', ')}` };
  },
  touching: (p) =>
    p.jointIds.length ? { text: `Partly joined · ${p.free} more touching ${p.free === 1 ? 'part' : 'parts'} to join` } : { text: 'Touching · ready to join' },
  crossing: () => ({ text: 'Passing through each other · half lap, or move apart', warn: true }),
  overlapping: () => ({ text: 'Passing through each other · move them apart', warn: true }),
  apart: () => ({ text: 'Not touching · drag together or use Mate' }),
};

/**
 * Narrow screens: Mate and Make component need taps on the model, so their
 * panel starts closed and this bar carries the finish / cancel actions, with
 * a button to open the panel for the options.
 */
function FlowBar() {
  const mate = useStore((s) => s.mate);
  const project = useStore((s) => s.project);
  const selCount = useStore((s) => s.selection.length);
  const rightOpen = useStore((s) => s.rightOpen);
  const asmId = useContextAssemblyId();
  const canMate = useMemo(() => !!mate && !!mateOutcome(project, asmId, mate), [project, asmId, mate]);
  if (rightOpen) return null;
  const open = () => useStore.getState().set({ rightOpen: true });
  const cancel = mate ? closeMate : () => useStore.getState().set({ makeComponent: null });
  const title = mate ? 'Mate' : 'Make component';
  const sub = mate ? `${mate.picks.length} of 2 picked` : `${selCount} ${selCount === 1 ? 'part' : 'parts'}`;
  return (
    <div className="sel-toolbar flow-bar show-narrow" role="toolbar" aria-label={`${title} actions`} data-testid="flow-bar">
      <button aria-label="Cancel" title="Cancel" onClick={cancel} data-testid="flow-cancel">
        <Icon name="close" />
      </button>
      <div className="flow-title">
        <span>{title}</span>
        <small>{sub}</small>
      </div>
      <button className="sel-secondary" onClick={open} aria-label="Options" data-testid="flow-options">
        <Icon name="panel" /> <span className="hide-tiny">Options</span>
      </button>
      {mate ? (
        <button className="sel-primary" disabled={!canMate} onClick={applyMate} data-testid="flow-apply">
          Apply
        </button>
      ) : (
        <button className="sel-primary" disabled={!selCount} onClick={commitMakeComponent} data-testid="flow-apply">
          Create
        </button>
      )}
    </div>
  );
}

/** What the selection can do: shared by the bottom bar and the right-click menu. */
function useSelectionActions() {
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  const asmId = useContextAssemblyId();
  const contacts = useMemo(() => (selection.length === 1 ? contactsOf(project, asmId, selection[0]) : null), [project, asmId, selection]);
  const pair = useMemo(() => (selection.length === 2 ? pairStatus(project, asmId, selection[0], selection[1]) : null), [project, asmId, selection]);
  const one = selection.length === 1 ? getAssembly(project, asmId).children.find((c) => c.id === selection[0]) : undefined;
  const isComp = !!one && project.definitions[one.defId]?.kind === 'assembly';
  // already joined: the main action edits that joint (Join in the rail still adds another)
  const editing = pair?.state === 'joined' ? pair.jointIds[0] : null;
  // three or more: any touching pair among them still to join
  const many = useMemo(
    () => selection.length > 2 && !!newJoinRequestAmong(project, asmId, selection),
    [project, asmId, selection],
  );
  const canJoin = contacts ? !!joinTarget(contacts) : pair ? pair.state === 'touching' || pair.state === 'crossing' || !!editing : many;
  return {
    selection,
    project,
    asmId,
    contacts,
    pair,
    one,
    isComp,
    editing,
    canJoin,
    join: () => (editing ? editJoint(editing) : joinFromSelection()),
  };
}

const JOIN_HINT = 'Parts must touch to be joined — drag one against the other, or use Mate';

function SelectionToolbar() {
  const { selection, project, asmId, contacts, pair, one, isComp, editing, canJoin, join } = useSelectionActions();
  if (!selection.length) return null;
  const title = one ? instanceLabel(project, asmId, one.id) : `${selection.length} selected`;
  const sub = selectionSummary(selection.length, contacts, pair, project, asmId);
  return (
    <div className="sel-toolbar" role="toolbar" aria-label="Selection actions" data-testid="action-bar">
      <div className="sel-title">
        <span>{title}</span>
        <small className={sub.warn ? 'warn' : undefined} data-testid="selection-status">
          {sub.text}
        </small>
      </div>
      <button aria-label="Duplicate" title="Duplicate (Ctrl+D)" onClick={() => duplicateSelection()} data-testid="duplicate">
        <Icon name="copy" />
      </button>
      <button aria-label="Snap to floor" title="Snap to floor" onClick={snapSelectionToFloor} data-testid="snap-floor">
        <Icon name="floor" />
      </button>
      {selection.length > 1 && (
        <button aria-label="Select connected" title="Select connected" onClick={selectConnected}>
          <Icon name="connected" />
        </button>
      )}
      {isComp && (
        <>
          <button aria-label="Edit component" title="Edit component" onClick={() => enterComponent(one!.id)}>
            <Icon name="enter" />
          </button>
          <button aria-label="Explode component" title="Explode into parts" onClick={explodeSelection} data-testid="explode">
            <Icon name="explode" />
          </button>
        </>
      )}
      <button aria-label="Delete" title="Delete (Del)" onClick={deleteSelection} data-testid="delete">
        <Icon name="trash" />
      </button>
      {selection.length > 1 && (
        <button className="sel-secondary" onClick={makeComponentFromSelection} data-testid="make-component">
          <Icon name="component" /> <span className="hide-phone">Component</span>
        </button>
      )}
      <button className="sel-primary" disabled={!canJoin} onClick={join} title={canJoin ? undefined : JOIN_HINT} data-testid="join">
        <Icon name="join" /> {editing ? 'Edit joint' : 'Join…'}
      </button>
    </div>
  );
}

/**
 * Right-click menu over the 3D view (desktop): the bottom bar's actions next
 * to the pointer, plus Duplicate unique. Closes on any action, Escape, a click
 * elsewhere, scrolling the view or a change of selection.
 */
function SelectionContextMenu() {
  const at = useStore((s) => s.contextMenu);
  const { selection, project, asmId, one, isComp, editing, canJoin, join } = useSelectionActions();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const close = () => useStore.getState().set({ contextMenu: null });

  // a different selection (click, undo, delete...): the menu no longer applies
  const selKey = selection.join(',');
  const openedFor = useRef(selKey);
  useEffect(() => {
    if (at) openedFor.current = selKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);
  useEffect(() => {
    if (at && selKey !== openedFor.current) close();
  }, [at, selKey]);

  // keep it on screen
  useLayoutEffect(() => {
    if (!at || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    const m = 8;
    setPos({
      left: Math.max(m, Math.min(at.x, window.innerWidth - r.width - m)),
      top: Math.max(m, at.y + r.height + m > window.innerHeight ? at.y - r.height : at.y),
    });
  }, [at]);

  useEffect(() => {
    if (!at) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation(); // only close the menu, keep the selection
      close();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('wheel', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    ref.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('wheel', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [at]);

  if (!at || !selection.length) return null;
  const title = one ? instanceLabel(project, asmId, one.id) : `${selection.length} selected`;
  const item = (label: string, icon: string, run: () => void, opts: { hint?: string; testId?: string; danger?: boolean; disabled?: boolean; title?: string } = {}) => (
    <button
      role="menuitem"
      className={opts.danger ? 'danger' : undefined}
      disabled={opts.disabled}
      title={opts.title}
      onClick={() => {
        close();
        run();
      }}
      data-testid={opts.testId}
    >
      <Icon name={icon} />
      <span className="ctx-label">{label}</span>
      {opts.hint && <kbd>{opts.hint}</kbd>}
    </button>
  );
  return (
    <div
      ref={ref}
      className="menu ctx-menu"
      role="menu"
      aria-label={`${title} actions`}
      style={pos ?? { left: at.x, top: at.y, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
      data-testid="context-menu"
    >
      <div className="menu-head">
        <b>{title}</b>
      </div>
      <div className="menu-sep" />
      {item('Duplicate', 'copy', () => duplicateSelection(), { hint: 'Ctrl+D', testId: 'ctx-duplicate' })}
      {item('Duplicate unique', 'copy', () => duplicateSelection(true), {
        hint: 'Ctrl+Shift+D',
        testId: 'ctx-duplicate-unique',
        title: 'Copies of a component become a new component of their own',
      })}
      {item('Snap to floor', 'floor', snapSelectionToFloor, { testId: 'ctx-snap-floor' })}
      {selection.length > 1 && item('Select connected', 'connected', selectConnected)}
      {isComp && (
        <>
          <div className="menu-sep" />
          {item('Edit component', 'enter', () => enterComponent(one!.id), { hint: 'Enter' })}
          {item('Explode into parts', 'explode', explodeSelection, { testId: 'ctx-explode' })}
        </>
      )}
      <div className="menu-sep" />
      {selection.length > 1 && item('Make component', 'component', makeComponentFromSelection, { testId: 'ctx-make-component' })}
      {item(editing ? 'Edit joint' : 'Join…', 'join', join, { hint: 'J', disabled: !canJoin, title: canJoin ? undefined : JOIN_HINT, testId: 'ctx-join' })}
      <div className="menu-sep" />
      {item('Delete', 'trash', deleteSelection, { hint: 'Del', danger: true, testId: 'ctx-delete' })}
    </div>
  );
}

function JoinChips() {
  const join = useStore((s) => s.join);
  const project = useStore((s) => s.project);
  const asmId = useContextAssemblyId();
  if (!join) return null;
  const leafName = (path: string[]) => {
    let a = asmId;
    let name = '?';
    let detail = '';
    for (const id of path) {
      const asm = project.definitions[a];
      if (!asm || asm.kind !== 'assembly') break;
      const inst = asm.children.find((c) => c.id === id);
      const d = inst && project.definitions[inst.defId];
      if (!d) break;
      name = displayName(project, a, id);
      if (d.kind === 'part') detail = `${d.material === 'plywood' ? 'Birch ply' : d.material[0].toUpperCase() + d.material.slice(1)} ${prettyLength(d.thickness, project.units)}`;
      a = d.id;
    }
    return { name, detail };
  };
  const A = leafName(join.a.path);
  const B = leafName(join.b.path);
  return (
    <div className="join-chips">
      <div className="chip light">
        <span className="sq act" />
        <b>{A.name}</b>
        <span className="soft">A · {A.detail}</span>
      </div>
      <div className="chip light">
        <span className="sq assist" />
        <b>{B.name}</b>
        <span className="soft">B · {B.detail}</span>
      </div>
    </div>
  );
}

/** Join mode: the contact face drawn flat with fastener positions (design: Join › Contact face). */
function ContactStrip() {
  const join = useStore((s) => s.join);
  const project = useStore((s) => s.project);
  const asmId = useContextAssemblyId();
  const data = useMemo(() => {
    if (!join) return null;
    const ctx = requestContext(project, asmId, join);
    if (!ctx?.contact) return null;
    const spec = JOINT_SPECS[join.type];
    if (spec.family !== 'fastener') return null;
    const res = spec.compute(ctx, join.params);
    if (!res.ok) return null;
    const c = ctx.contact;
    const { u, v } = planeAxes(c);
    const len = c.rect.max[u] - c.rect.min[u];
    const wid = c.rect.max[v] - c.rect.min[v];
    // fastener crossing point with the contact plane
    const pts = (res.features.fasteners ?? []).map((f) => {
      const t = (c.plane - f.start[c.axis]) / (f.end[c.axis] - f.start[c.axis] || 1);
      const at = (i: number) => f.start[i] + (f.end[i] - f.start[i]) * t;
      return { x: (at(u) - c.rect.min[u]) / len, y: (at(v) - c.rect.min[v]) / wid, mm: at(u) - c.rect.min[u] };
    });
    pts.sort((a, b) => a.x - b.x);
    return { len, wid, pts };
  }, [join, project, asmId]);
  const faceRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  if (!join || !data) return null;
  const u = project.units;
  const noun = join.type === 'nails' ? 'nail' : join.type === 'dowels' ? 'dowel' : 'screw';
  const manual = Array.isArray(join.params.positions) && (join.params.positions as number[]).some((x) => Number.isFinite(x));
  const setPositions = (positions: number[]) => {
    const j = useStore.getState().join;
    if (j) useStore.getState().set({ join: { ...j, params: { ...j.params, positions } } });
  };
  // Positions along the joint are what "Manual positions" stores: moving one
  // fastener writes them all (every row at that spot moves together).
  const moveFastener = (from: number, to: number): number | null => {
    const step = u === 'in' ? 25.4 / 16 : 1;
    const x = Math.min(data.len, Math.max(0, Math.round(to / step) * step));
    const spots = [...new Set(data.pts.map((p) => Math.round(p.mm * 10) / 10))].sort((a, b) => a - b);
    const k = spots.findIndex((s) => Math.abs(s - from) < 0.06);
    const nx = Math.round(x * 10) / 10;
    // never onto another fastener's spot (they'd merge into one)
    if (k < 0 || spots.some((s, j) => j !== k && Math.abs(s - nx) < 0.06)) return null;
    spots[k] = nx;
    setPositions(spots.sort((a, b) => a - b));
    return nx;
  };
  const startDrag = (e: React.PointerEvent, i: number, mm: number) => {
    const face = faceRef.current;
    if (!face) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    setDragging(i);
    let at = mm;
    const move = (ev: PointerEvent) => {
      const r = face.getBoundingClientRect();
      const to = ((ev.clientX - r.left) / r.width) * data.len;
      at = moveFastener(at, to) ?? at;
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      setDragging(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };
  // Distances along the face (u, left → right) and across it (v, bottom → top):
  // edge → first fastener, then the spacing. Written as one line per axis so
  // the labels never collide on a small face.
  // "end" along the face (where the edge inset applies), "edge" across it
  const describe = (vals: number[], from: 'end' | 'edge', span: number) => {
    const xs = [...new Set(vals.map((x) => Math.round(x * 10) / 10))].sort((a, b) => a - b);
    if (!xs.length) return '';
    // one row across a face is simply centred (the inset doesn't apply across)
    if (xs.length === 1 && Math.abs(xs[0] - span / 2) < 0.1) return `centred · ${prettyLength(xs[0], u)} from ${from}`;
    const first = `${prettyLength(xs[0], u)} from ${from}`;
    if (xs.length < 2) return first;
    // "N apart" only when the spacing is even (after dragging it often isn't: the line below has every spot)
    const gaps = xs.slice(1).map((x, i) => x - xs[i]);
    const even = gaps.every((g) => Math.abs(g - gaps[0]) < 0.6);
    return even ? `${first} · ${prettyLength(gaps[0], u)} apart` : `${first} · uneven spacing`;
  };
  const uText = describe(data.pts.map((p) => p.mm), 'end', data.len);
  const vText = describe(data.pts.map((p) => p.y * data.wid), 'edge', data.wid);
  // Draw the face at its true proportions (a 38 × 38 end is a square), up to
  // FACE_MAX_H tall. Very long, thin faces get a minimum height and say so.
  const MIN_ASPECT = 0.08;
  const aspect = data.wid / data.len;
  const shown = Math.max(aspect, MIN_ASPECT);
  const toScale = aspect >= MIN_ASPECT;
  return (
    <section className="contact-strip" aria-label="Contact face">
      <div className="cs-head">
        <h2>Contact face</h2>
        <span className="mono soft" data-testid="contact-size">
          {prettyLength(data.len, u)} × {prettyLength(data.wid, u)}
        </span>
        {!toScale && <span className="soft small">height not to scale</span>}
        <span className="grow" />
        {manual ? (
          <button className="link-btn small" onClick={() => setPositions([])} data-testid="even-spacing">
            Back to even spacing
          </button>
        ) : (
          <span className="soft small hide-narrow">Drag a {noun} to move it</span>
        )}
      </div>
      <div className="cs-body">
        <div className="cs-shape" style={{ width: `min(100% - 220px, calc(var(--cs-max-h) / ${shown}))` }}>
          <div className="cs-labels-u mono">{uText}</div>
          <div className="cs-face-row">
            <div className="cs-labels-v mono">{vText.split(' · ').map((t) => <span key={t}>{t}</span>)}</div>
            <div className="cs-face" style={{ aspectRatio: `${1 / shown}` }} data-testid="contact-face" ref={faceRef}>
              {data.pts.map((p, i) => (
                <span
                  key={i}
                  className={`cs-dot ${dragging === i ? 'dragging' : ''}`}
                  style={{ left: `${p.x * 100}%`, top: `${(1 - p.y) * 100}%` }}
                  role="slider"
                  tabIndex={0}
                  aria-label={`${noun} at ${prettyLength(p.mm, u)} from the start`}
                  aria-valuemin={0}
                  aria-valuemax={Math.round(data.len)}
                  aria-valuenow={Math.round(p.mm)}
                  aria-valuetext={prettyLength(p.mm, u)}
                  onPointerDown={(e) => startDrag(e, i, p.mm)}
                  onKeyDown={(e) => {
                    const step = (u === 'in' ? 25.4 / 16 : 1) * (e.shiftKey ? 10 : 1);
                    const d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : 0;
                    if (!d) return;
                    e.preventDefault();
                    moveFastener(p.mm, p.mm + d);
                  }}
                  data-testid="cs-dot"
                />
              ))}
            </div>
            <div className="cs-side mono">{prettyLength(data.wid, u)}</div>
          </div>
          <DimLine len={data.len} marks={data.pts.map((p) => p.mm)} units={u} />
        </div>
      </div>
    </section>
  );
}

/**
 * Ordinate dimension line under the contact face: ticks at 0, at every
 * fastener position and at the end, each labelled with its distance from the
 * start of the face (the same numbers "Manual positions" takes). Labels that
 * would overlap drop to a second / third row.
 */
function DimLine({ len, marks, units }: { len: number; marks: number[]; units: Units }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth || 600));
    ro.observe(el);
    setWidth(el.clientWidth || 600);
    return () => ro.disconnect();
  }, []);
  const CHAR_PX = 6.8; // 11px mono
  const GAP_PX = 8;
  const textW = (t: string) => t.length * CHAR_PX;
  const xs = [...new Set(marks.map((m) => Math.round(m * 10) / 10))].filter((m) => m > 0.05 && m < len - 0.05).sort((a, b) => a - b);
  // greedy rows: a label goes on the first row where it clears the previous label (in px)
  const rowEnds: number[] = [textW('0')]; // right edge of the last label per row ("0" sits at the left of row 0)
  const placed = xs.map((mm) => {
    const text = prettyLength(mm, units);
    const x = (mm / len) * width;
    const left = x - textW(text) / 2;
    let row = rowEnds.findIndex((r) => left >= r + GAP_PX);
    if (row === -1) row = rowEnds.length;
    rowEnds[row] = x + textW(text) / 2;
    return { mm, text, pct: (mm / len) * 100, row };
  });
  const endText = prettyLength(len, units);
  let endRow = rowEnds.findIndex((r) => width - textW(endText) >= r + GAP_PX);
  if (endRow === -1) endRow = rowEnds.length;
  const rows = Math.max(rowEnds.length, endRow + 1);
  return (
    <div ref={ref} className="cs-dim mono" style={{ height: 20 + rows * 15 }} data-testid="contact-dims" aria-label="Fastener positions from the start of the face">
      <span className="cs-dim-line" />
      <span className="cs-dim-tick end" style={{ left: '0%' }} />
      <span className="cs-dim-tick end" style={{ left: '100%' }} />
      <span className="cs-dim-label" style={{ left: '0%', top: 18, transform: 'none' }}>
        0
      </span>
      <span className="cs-dim-label" style={{ left: '100%', top: 18 + endRow * 15, transform: 'translateX(-100%)' }}>
        {endText}
      </span>
      {placed.map((p) => (
        <span key={p.mm}>
          <span className="cs-dim-tick" style={{ left: `${p.pct}%`, height: 12 + p.row * 15 }} />
          <span className="cs-dim-label strong" style={{ left: `${p.pct}%`, top: 18 + p.row * 15 }}>
            {p.text}
          </span>
        </span>
      ))}
    </div>
  );
}

function ContextBanner() {
  const contextPath = useStore((s) => s.contextPath);
  const project = useStore((s) => s.project);
  // hidden while joining: it covered the A / B chips, and Done would leave mid-join
  const join = useStore((s) => s.join);
  if (!contextPath.length || join) return null;
  let asmId = project.rootId;
  const names: string[] = [];
  for (const id of contextPath) {
    const asm = project.definitions[asmId];
    if (!asm || asm.kind !== 'assembly') break;
    const inst = asm.children.find((c) => c.id === id);
    const d = inst && project.definitions[inst.defId];
    if (!d) break;
    names.push(d.name);
    asmId = d.id;
  }
  return (
    <div className="context-banner">
      <Icon name="component" />
      <span className="cb-text">
        Editing <b>{names.join(' › ')}</b>
        <span className="hide-narrow"> — changes apply to every copy</span>
      </span>
      <button className="btn primary small" onClick={() => exitContext(contextPath.length)} data-testid="exit-context">
        Done
      </button>
    </div>
  );
}

/** Fasteners that run into each other anywhere in the view (docs/DESIGN.md §6). */
function ClashChip() {
  const project = useStore((s) => s.project);
  const contextPath = useStore((s) => s.contextPath);
  const n = useMemo(() => buildSceneData(project, contextPath, null).fasteners.filter((f) => f.clash).length, [project, contextPath]);
  if (!n) return null;
  return (
    <div className="chip danger" data-testid="clash-chip" role="status">
      <Icon name="warn" />
      <span>
        {n} fastener{n > 1 ? 's' : ''} {n > 1 ? 'hit' : 'hits'} other hardware or joinery — shown in red. Check the joints list.
      </span>
    </div>
  );
}

export function ViewportOverlays() {
  const join = useStore((s) => s.join);
  const make = useStore((s) => s.makeComponent);
  const mate = useStore((s) => s.mate);
  const drag = useStore((s) => s.drag);
  const hasSelection = useStore((s) => s.selection.length > 0);
  const rotating = useStore((s) => s.tool === 'rotate');
  const asmId = useContextAssemblyId();
  const empty = useStore((s) => getAssembly(s.project, asmId).children.length === 0);
  const bottom = useRef<HTMLDivElement>(null);
  // while joining, the 3D view ends above the contact-face card, so the joint
  // is framed in what's visible instead of hiding behind the card
  useEffect(() => {
    const el = bottom.current;
    const stage = el?.closest<HTMLElement>('.stage');
    if (!el || !stage || !join) return;
    const apply = () => {
      const h = el.getBoundingClientRect().height;
      stage.style.setProperty('--card-inset', h ? `${Math.round(h + 16)}px` : '0px');
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => {
      ro.disconnect();
      stage.style.removeProperty('--card-inset');
    };
  }, [join]);
  return (
    <>
      <div className="ov-top-left">
        {drag ? <SnapChip /> : join ? <JoinChips /> : mate ? (
          <MateChip />
        ) : rotating && !make ? (
          <div className="chip assist" data-testid="rotate-chip">
            <b>{hasSelection ? 'Drag a ring to rotate' : 'Select a part to rotate'}</b>{' '}
            <span className="hide-narrow">· snaps to 15° / 22.5° steps · Esc to finish</span>
          </div>
        ) : !make ? (
          <ClashChip />
        ) : make ? (
          <div className="chip light">
            <b>Tap parts to add or remove</b>
            <span className="soft hide-narrow">· or use Select connected</span>
          </div>
        ) : null}
      </div>
      <div className="ov-top-right">
        <ViewGroup />
      </div>
      <div className="ov-top-center">
        <ContextBanner />
      </div>
      {empty && !join && !make && !mate && (
        <div className="ov-empty" data-testid="empty-start">
          <div className="empty-card">
            <h2>Start with a part</h2>
            <p className="soft">A board or a sheet. Drag it into place, then add more and join them.</p>
            <button className="btn primary big" onClick={() => useStore.getState().set({ newPartOpen: true })} data-testid="add-first-part">
              <Icon name="addPart" /> Add your first part
            </button>
          </div>
        </div>
      )}
      {!empty && !join && !make && !mate && !hasSelection && (
        <div className="ov-hint hide-narrow">
          <span>Drag a part to move it (hold Shift to keep it on one axis) · drag empty space to orbit · two fingers to pan and zoom · long-press a part to add it to the selection · Shift + drag empty space (or long-press it, then drag) to box-select</span>
          <span>Parts slide on the floor · drag one over another to set it on top · Alt + drag moves up / down · double-tap a component to edit it</span>
        </div>
      )}
      <div className="ov-bottom" ref={bottom}>{join ? <ContactStrip /> : mate || make ? <FlowBar /> : <SelectionToolbar />}</div>
      {!join && !mate && !make && <SelectionContextMenu />}
    </>
  );
}
