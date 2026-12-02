import type { CatalogFastener } from '../model/fasteners';
import type { JoinMemory } from '../model/joinMemory';
/**
 * Application store (zustand). Holds the immutable project snapshot, undo/redo
 * history, selection, edit context, drag state and UI flags. See docs/DESIGN.md §7.
 */
import { create } from 'zustand';
import type { AuthInfo } from '../persistence/api';
import type { Box3, JointParams, JointType, PartRef, Project, Units, Vec3 } from '../model/types';
import type { SnapGuide } from '../model/snapping';
import type { MateKind, MateRef, MateType } from '../model/mate';
import { createProject } from '../model/project';
import { resolveContext } from '../model/geometry';

const HISTORY_LIMIT = 100;

export type SaveState = 'saved' | 'saving' | 'unsaved' | 'error';

export interface DragState {
  ids: string[];
  /** translation in the edit-context assembly frame */
  delta: Vec3;
  guides: SnapGuide[];
  /** union of the moved boxes (context frame), for drawing guides */
  movingBox?: Box3;
  /** Shift-drag axis lock: the context axis, and the start centre the line runs through */
  lock?: { axis: 0 | 2; through: Vec3 };
}

export interface JoinRequest {
  /** existing joint being edited, else a new joint */
  jointId?: string;
  /** instance ids (context level) that the user selected */
  instA: string;
  instB: string;
  a: PartRef;
  b: PartRef;
  type: JointType;
  params: JointParams;
  /**
   * More touching part pairs that get the same joint (a back panel nailed to
   * every part of a box). Each gets the settings changed for a / b on top of
   * its own suggestions. Ignored for joints that move a part (half lap).
   */
  also?: JoinPair[];
  /** every pair the panel offers to switch on (joins of several parts; also the ones switched off) */
  offered?: JoinPair[];
}

export interface JoinPair {
  a: PartRef;
  b: PartRef;
}

export type LeftPanel = 'library' | 'scene' | null;
export type RightTab = 'inspector' | 'cutlist';
export type Screen = 'editor' | 'projects';
export type ViewDir = 'iso' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
export type Projection = 'perspective' | 'orthographic';

/** A picked mate reference: the context-level instance it belongs to + geometry (context coords). */
export interface MatePick extends MateRef {
  target: string;
  /** the picked face's corners (context coords), for drawing it */
  quad: Vec3[];
}

export interface MateState {
  /** what a tap picks */
  pickKind: MateKind;
  /** [moving, fixed] */
  picks: MatePick[];
  type: MateType;
  offset: number;
  centre: boolean;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  selection: string[];
  contextPath: string[];
  snapping: boolean;
  xray: boolean;
  drag: DragState | null;
  join: JoinRequest | null;
  /** Mate tool open (align / snap a face or point onto another) */
  mate: MateState | null;
  /** face / point under the mouse while mating (what a tap would pick) */
  mateHover: MatePick | null;
  /** joint (id, at the edit-context level) hovered in the joints list: highlighted in the view */
  hoverJoint: string | null;
  /** who is signed in (docs/BACKEND.md §6); user null = signed out, one project in memory */
  auth: AuthInfo;
  saveState: SaveState;
  screen: Screen;
  leftPanel: LeftPanel;
  rightTab: RightTab;
  /** inspector visible (always on wide screens; a drawer on narrow ones) */
  rightOpen: boolean;
  newPartOpen: boolean;
  /** draft name while the Make component panel is open */
  makeComponent: { name: string } | null;
  view: ViewDir;
  projection: Projection;
  /** last applied join's method + changed settings (this session only): the next join starts from it */
  joinMemory: JoinMemory | null;
  /** rail tool: select / move (default) or rotate with handles */
  tool: 'select' | 'rotate';
  /** a rotate handle being dragged: live preview (degrees, about `axis` through `center`, context frame) */
  rotateDrag: { ids: string[]; axis: Vec3; center: Vec3; angle: number } | null;
  /** the user's own fastener library entries (account settings; signed out: this session) */
  customFasteners: CatalogFastener[];
  /** signed in: units new projects start in (account settings); null = mm */
  unitPref: Units | null;
  toasts: Toast[];
  /** a newer version of the app has been deployed since this tab loaded */
  updateAvailable: boolean;
  /** right-click menu over the 3D view (desktop), at viewport-page coordinates */
  contextMenu: { x: number; y: number } | null;
  /** bumps when the camera should frame the scene */
  frameRequest: number;

  commit(next: Project, selection?: string[]): void;
  undo(): void;
  redo(): void;
  /** replace the project (clears history and selection); opens the editor unless told otherwise */
  loadProject(p: Project, screen?: Screen): void;
  select(ids: string[], mode?: 'replace' | 'toggle' | 'add'): void;
  setContext(path: string[]): void;
  setDrag(d: DragState | null): void;
  setJoin(j: JoinRequest | null): void;
  set(partial: Partial<State>): void;
  toast(text: string, kind?: Toast['kind']): void;
}

let toastId = 0;

export const useStore = create<State>((set, get) => ({
  project: createProject(),
  past: [],
  future: [],
  selection: [],
  contextPath: [],
  snapping: true,
  xray: false,
  drag: null,
  join: null,
  mate: null,
  mateHover: null,
  hoverJoint: null,
  auth: { user: null, devLogin: false, google: false },
  saveState: 'saved',
  screen: 'editor',
  leftPanel: null,
  rightTab: 'inspector',
  rightOpen: true,
  newPartOpen: false,
  makeComponent: null,
  view: 'iso',
  projection: 'perspective',
  joinMemory: null,
  tool: 'select',
  rotateDrag: null,
  customFasteners: [],
  unitPref: null,
  toasts: [],
  updateAvailable: false,
  contextMenu: null,
  frameRequest: 0,

  commit(next, selection) {
    const { project, past } = get();
    if (next === project) return;
    set({
      project: next,
      past: [...past, project].slice(-HISTORY_LIMIT),
      future: [],
      saveState: 'unsaved',
      ...(selection ? { selection } : {}),
    });
  },
  undo() {
    const { past, project, future } = get();
    if (!past.length) return;
    const prev = past[past.length - 1];
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], saveState: 'unsaved' });
    sanitizeSelection();
  },
  redo() {
    const { past, project, future } = get();
    if (!future.length) return;
    const next = future[0];
    set({ project: next, past: [...past, project], future: future.slice(1), saveState: 'unsaved' });
    sanitizeSelection();
  },
  loadProject(p, screen = 'editor') {
    set({
      project: p,
      past: [],
      future: [],
      selection: [],
      contextPath: [],
      join: null,
      mate: null,
      mateHover: null,
  hoverJoint: null,
      drag: null,
      makeComponent: null,
      saveState: 'saved',
      screen,
      view: 'iso',
      frameRequest: get().frameRequest + 1,
    });
  },
  select(ids, mode = 'replace') {
    const cur = get().selection;
    if (mode === 'replace') set({ selection: ids });
    else if (mode === 'add') set({ selection: [...new Set([...cur, ...ids])] });
    else {
      const s = new Set(cur);
      for (const id of ids) {
        if (s.has(id)) s.delete(id);
        else s.add(id);
      }
      set({ selection: [...s] });
    }
  },
  setContext(path) {
    set({ contextPath: path, selection: [], join: null, makeComponent: null });
  },
  setDrag(d) {
    set({ drag: d });
  },
  setJoin(j) {
    set({ join: j });
  },
  set(partial) {
    set(partial);
  },
  toast(text, kind = 'info') {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), kind === 'error' ? 6000 : 3000);
  },
}));

/** Drop selected ids / context entries that no longer exist (after undo, delete…). */
function sanitizeSelection() {
  const { project, contextPath, selection, mate } = useStore.getState();
  // mate picks hold geometry from before the undo / redo: start the picks over
  if (mate?.picks.length) useStore.setState({ mate: { ...mate, picks: [] } });
  // validate context path
  const valid: string[] = [];
  let asmId = project.rootId;
  for (const id of contextPath) {
    const asm = project.definitions[asmId];
    if (!asm || asm.kind !== 'assembly') break;
    const inst = asm.children.find((c) => c.id === id);
    const def = inst && project.definitions[inst.defId];
    if (!def || def.kind !== 'assembly') break;
    valid.push(id);
    asmId = def.id;
  }
  const asm = project.definitions[asmId];
  const ids = asm?.kind === 'assembly' ? new Set(asm.children.map((c) => c.id)) : new Set<string>();
  useStore.setState({
    contextPath: valid.length === contextPath.length ? contextPath : valid,
    selection: selection.filter((s) => ids.has(s)),
  });
}

export { sanitizeSelection };

/** The assembly currently being edited (root, or a component the user entered). */
export function useContextAssemblyId(): string {
  return useStore((s) => resolveContext(s.project, s.contextPath).assemblyId);
}

export function getContextAssemblyId(): string {
  const s = useStore.getState();
  return resolveContext(s.project, s.contextPath).assemblyId;
}

// expose for debugging / automated verification in dev
if (import.meta.env.DEV && typeof window !== 'undefined') {
  (window as unknown as { __woodze: typeof useStore }).__woodze = useStore;
}
