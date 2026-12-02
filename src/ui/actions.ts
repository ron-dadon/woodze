/**
 * User commands. Each reads the store, runs a pure model op and commits the
 * result (one undo step per command).
 */
import { useStore, getContextAssemblyId } from '../store/useStore';
import type { Preset } from '../model/presets';
import { PRESETS } from '../model/presets';
import {
  addPart,
  connectedInstances,
  countUsages,
  createProject,
  deleteComponentDef,
  deleteInstances,
  duplicateInstances,
  duplicateInstancesUnique,
  makeInstancesUnique,
  explodeInstance,
  insertComponent,
  makeComponent,
  removeLinkedJoints,
  rotateInstances,
  snapInstancesToFloor,
  jointGroup,
  renameProject,
  type NewPartSpec,
} from '../model/project';
import { flattenLeaves, getAssembly, leafAABB, unionBoxes } from '../model/geometry';
import type { Project, Vec3 } from '../model/types';
import { applyJoinRequest, editJoinRequest, newJoinRequest, newJoinRequestAmong, newJoinRequestAround, pairStatus, planJoin, requestContext, type PairState } from './joinLogic';
import { rememberJoin } from '../model/joinMemory';
import { JOINT_SPECS } from '../model/joints';
import { buildSceneData } from '../viewport/sceneData';
import { newId } from '../model/ids';
import { FILE_EXTENSION, parseProjectFile, serializeProject } from '../model/fileFormat';
import { deleteCloudProject, loadCloudProject, saveCloudProject } from '../persistence/api';
import { confirmDiscard, flushSave, markCarryWorthy, signedIn } from '../persistence/autosave';
import { buildExampleProject } from '../model/example';
import { displayName } from '../model/names';

const st = () => useStore.getState();

/** On tablets / phones the side panels are overlays: close the drawer so the result is visible. */
function closeDrawerIfNarrow() {
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches) st().set({ leftPanel: null });
}

/** A free spot to the right of everything in the current context. */
function freeSpot(project: Project, asmId: string, size: Vec3): Vec3 {
  const bb = unionBoxes(flattenLeaves(project, asmId).map(leafAABB));
  if (!bb) return [0, size[1] / 2, 0];
  return [Math.round(bb.max[0] + 100 + size[0] / 2), size[1] / 2, Math.round((bb.min[2] + bb.max[2]) / 2)];
}

export function addPartFromSpec(spec: NewPartSpec, qty = 1) {
  const s = st();
  const asmId = getContextAssemblyId();
  let project = s.project;
  const ids: string[] = [];
  for (let i = 0; i < Math.max(1, qty); i++) {
    const pos = freeSpot(project, asmId, [spec.length, spec.thickness, spec.width]);
    const r = addPart(project, asmId, spec, pos);
    project = r.project;
    ids.push(r.instanceId);
  }
  s.commit(project, ids);
  // it goes to the right of everything, often out of view: frame it with the rest
  s.set({ frameRequest: s.frameRequest + 1 });
  closeDrawerIfNarrow();
}

export function addPreset(preset: Preset, length?: number) {
  addPartFromSpec({
    name: preset.label,
    partType: preset.partType,
    length: length ?? preset.length,
    width: preset.width,
    thickness: preset.thickness,
    material: preset.material,
    preset: preset.id,
  });
}

export function presetById(id: string) {
  return PRESETS.find((p) => p.id === id);
}

export function deleteSelection() {
  const s = st();
  if (!s.selection.length) return;
  s.commit(deleteInstances(s.project, getContextAssemblyId(), s.selection), []);
}

/**
 * Copy the selection next to itself. A copied component is another copy of
 * the same component (edits apply to both) unless `unique`: then the copy is
 * a new component of its own ("Stool 2").
 */
export function duplicateSelection(unique = false) {
  const s = st();
  if (!s.selection.length) return;
  const asmId = getContextAssemblyId();
  const bb = unionBoxes(
    flattenLeaves(s.project, asmId)
      .filter((l) => s.selection.includes(l.path[0]))
      .map(leafAABB),
  );
  const dz = bb ? Math.ceil((bb.max[2] - bb.min[2] + 50) / 10) * 10 : 100;
  const r = (unique ? duplicateInstancesUnique : duplicateInstances)(s.project, asmId, s.selection, [0, 0, dz]);
  s.commit(r.project, r.newIds);
  if (unique && selectionHasComponent()) s.toast('Duplicated as a new component — editing it won’t change the original.');
}

/** Does the selection include a component (something "make unique" applies to)? */
export function selectionHasComponent(): boolean {
  const s = st();
  const asm = getAssembly(s.project, getContextAssemblyId());
  return asm.children.some((c) => s.selection.includes(c.id) && s.project.definitions[c.defId]?.kind === 'assembly');
}

/** Detach the selected components from their other copies (each becomes a new component). */
export function makeSelectionUnique() {
  const s = st();
  if (!selectionHasComponent()) return;
  s.commit(makeInstancesUnique(s.project, getContextAssemblyId(), s.selection), s.selection);
  s.toast('Now a separate component — editing it won’t change the other copies.');
}

export function rotateSelection(axis: 0 | 1 | 2, dir: 1 | -1) {
  const s = st();
  if (!s.selection.length) return;
  const asmId = getContextAssemblyId();
  // joined parts turn together, about the centre of the whole group
  s.commit(rotateInstances(s.project, asmId, jointGroup(s.project, asmId, s.selection), axis, (dir * Math.PI) / 2));
}

/** Move the selection (and anything joined to it) down / up so its bottom face rests on the floor. */
export function snapSelectionToFloor() {
  const s = st();
  if (!s.selection.length) return;
  const next = snapInstancesToFloor(s.project, getContextAssemblyId(), s.selection);
  if (next === s.project) s.toast('Already on the floor.');
  else s.commit(next);
}

export function startJoin() {
  const s = st();
  const asmId = getContextAssemblyId();
  if (s.selection.length < 2) {
    s.toast('Select the pieces to join.', 'error');
    return;
  }
  if (s.selection.length > 2) {
    // every touching pair among them that isn't joined yet
    const req = newJoinRequestAmong(s.project, asmId, s.selection, s.joinMemory);
    if (!req) s.toast('No two of these pieces touch without a joint already. Drag them together (they snap), then Join.', 'error');
    else s.set({ join: req, rightOpen: true });
    return;
  }
  const req = newJoinRequest(s.project, asmId, s.selection[0], s.selection[1], s.joinMemory);
  if (!req) {
    s.toast('These pieces are not touching. Drag one against the other (it snaps), then Join.', 'error');
    return;
  }
  s.set({ join: req, rightOpen: true });
}

/** One piece selected: join it to every piece it touches and isn't joined to yet. */
export function startJoinAround(id: string): boolean {
  const s = st();
  const req = newJoinRequestAround(s.project, getContextAssemblyId(), id, s.joinMemory);
  if (!req) return false;
  s.set({ join: req, rightOpen: true });
  return true;
}

export function commitJoin() {
  const s = st();
  if (!s.join) return;
  const asmId = getContextAssemblyId();
  const editing = !!s.join.jointId;
  const plan = planJoin(s.project, asmId, s.join);
  const made = plan.filter((x) => !x.skip).length;
  const skipped = plan.length - made;
  const done = `${editing ? 'Joint updated' : 'Joined'}${made > 1 ? ` · ${made} pairs` : ''}${skipped ? ` (${skipped} skipped: ${JOINT_SPECS[s.join.type].label.toLowerCase()} not possible there)` : ''}`;
  const before = buildSceneData(s.project, s.contextPath, null).fasteners.filter((f) => f.clash).length;
  const next = applyJoinRequest(s.project, asmId, s.join);
  const after = buildSceneData(next, s.contextPath, null).fasteners.filter((f) => f.clash).length;
  // remember the method and what was changed from the suggestion (the next join starts from it)
  const ctx = requestContext(s.project, asmId, s.join);
  const joinMemory = ctx ? rememberJoin(s.joinMemory, s.join.type, s.join.params, JOINT_SPECS[s.join.type].defaults(ctx)) : s.joinMemory;
  s.commit(next);
  s.set({ join: null, joinMemory });
  if (after > before) s.toast(`${done} — but its hardware hits other fasteners (shown in red).`, 'error');
  else s.toast(`${done}.`);
}

/** Delete a joint together with the joints made with it in the same join. */
export function deleteJoint(jointId: string) {
  const s = st();
  s.commit(removeLinkedJoints(s.project, getContextAssemblyId(), jointId));
}

/**
 * Whether the selection can become a new component: anything except a lone
 * component, which already is one (wrapping it would only add a layer).
 */
export function canMakeComponent(project: Project, asmId: string, selection: string[]): boolean {
  if (selection.length === 0) return false;
  if (selection.length > 1) return true;
  const inst = getAssembly(project, asmId).children.find((c) => c.id === selection[0]);
  return !!inst && project.definitions[inst.defId]?.kind !== 'assembly';
}

/** Open the Make component panel for the current selection. */
export function makeComponentFromSelection() {
  const s = st();
  if (!canMakeComponent(s.project, getContextAssemblyId(), s.selection)) return;
  const n = Object.values(s.project.definitions).filter((d) => d.kind === 'assembly' && d.isComponent).length;
  s.set({ makeComponent: { name: `Component ${n + 1}` }, join: null, rightOpen: true });
}

export function commitMakeComponent() {
  const s = st();
  if (!s.selection.length || !s.makeComponent) return;
  const name = s.makeComponent.name.trim() || 'Component';
  const r = makeComponent(s.project, getContextAssemblyId(), s.selection, name);
  s.commit(r.project, [r.instanceId]);
  s.set({ makeComponent: null });
  s.toast(`“${name}” created. Find it in the Library.`);
}

export function explodeSelection() {
  const s = st();
  if (s.selection.length !== 1) return;
  const r = explodeInstance(s.project, getContextAssemblyId(), s.selection[0]);
  if (!r.newIds.length) return;
  s.commit(r.project, r.newIds);
}

export function selectConnected() {
  const s = st();
  if (!s.selection.length) return;
  s.select(connectedInstances(s.project, getContextAssemblyId(), s.selection));
}

export function selectAll() {
  const s = st();
  s.select(getAssembly(s.project, getContextAssemblyId()).children.map((c) => c.id));
}

export function insertComponentDef(defId: string) {
  const s = st();
  const asmId = getContextAssemblyId();
  const def = s.project.definitions[defId];
  if (!def || def.kind !== 'assembly') return;
  const leaves = flattenLeaves(s.project, defId).map(leafAABB);
  const bb = unionBoxes(leaves);
  const size: Vec3 = bb ? [bb.max[0] - bb.min[0], 0, bb.max[2] - bb.min[2]] : [0, 0, 0];
  const spot = freeSpot(s.project, asmId, size);
  try {
    const r = insertComponent(s.project, asmId, defId, [spot[0], 0, spot[2]]);
    s.commit(r.project, [r.instanceId]);
    closeDrawerIfNarrow();
  } catch (e) {
    s.toast((e as Error).message, 'error');
  }
}

export function removeComponentDef(defId: string) {
  const s = st();
  if (countUsages(s.project, defId) > 0) {
    s.toast('Component is in use. Delete its instances first.', 'error');
    return;
  }
  s.commit(deleteComponentDef(s.project, defId));
}

export function exitContext(levels = 1) {
  const s = st();
  const path = s.contextPath.slice(0, Math.max(0, s.contextPath.length - levels));
  const leaving = s.contextPath[path.length];
  s.setContext(path);
  if (leaving) s.select([leaving]);
}

// ------------------------------------------------------------------ projects & files

/**
 * Start a new project (or the example). Signed in it is saved to the account
 * right away; signed out it replaces the one in-memory project (asks first if
 * that has unexported changes).
 */
export async function newProject(example = false) {
  if (!confirmDiscard()) return;
  await flushSave();
  const p = example ? buildExampleProject() : createProject(undefined, st().unitPref ?? 'mm');
  if (signedIn()) {
    try {
      await saveCloudProject(p);
    } catch (e) {
      st().toast(`Couldn’t create the project: ${(e as Error).message}`, 'error');
      return;
    }
  }
  st().loadProject(p);
}

/** Open one of your cloud projects (signed in). */
export async function openProject(id: string) {
  await flushSave();
  try {
    st().loadProject(await loadCloudProject(id));
  } catch (e) {
    st().toast(`Couldn’t open the project: ${(e as Error).message}`, 'error');
    // e.g. back to a deleted project: stay on (or return to) the projects page
    if (st().screen !== 'projects') st().set({ screen: 'projects' });
  }
}

export async function removeProject(id: string) {
  try {
    await deleteCloudProject(id);
  } catch (e) {
    st().toast(`Couldn’t delete: ${(e as Error).message}`, 'error');
    return;
  }
  // the open project is gone: keep a blank, unsaved placeholder (nothing is open)
  if (st().project.id === id) st().loadProject(createProject(undefined, st().unitPref ?? 'mm'), 'projects');
}

export function exportProject() {
  downloadProject(st().project);
  // signed out, the exported file is the saved copy
  if (!signedIn()) st().set({ saveState: 'saved' });
}

function downloadProject(p: Project) {
  const blob = new Blob([serializeProject(p)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${p.name.replace(/[^\w\- ]+/g, '').trim() || 'project'}${FILE_EXTENSION}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importProjectFile(file: File) {
  try {
    const text = await file.text();
    const p = parseProjectFile(text);
    if (!confirmDiscard()) return;
    await flushSave();
    // signed in, an imported file becomes one of your projects
    if (signedIn()) await saveCloudProject(p);
    else markCarryWorthy();
    st().loadProject(p);
    st().toast(signedIn() ? `Imported "${p.name}" into your projects.` : `Opened "${p.name}".`);
  } catch (e) {
    st().toast(`Import failed: ${(e as Error).message}`, 'error');
  }
}

// ------------------------------------------------------------------ contacts

export interface ContactInfo {
  otherId: string;
  name: string;
  /** joint types already joining the two instances */
  joints: string[];
  /** how the two relate (never 'apart': those aren't listed) */
  state: PairState;
  /** passing through each other (not joined): not a real contact */
  overlap: boolean;
}

/** Context-level instances touching `id`, and whether they are joined to it. */
export function contactsOf(project: Project, asmId: string, id: string): ContactInfo[] {
  const asm = getAssembly(project, asmId);
  const out: ContactInfo[] = [];
  for (const c of asm.children) {
    if (c.id === id) continue;
    const { state } = pairStatus(project, asmId, id, c.id);
    if (state === 'apart') continue;
    const joints = asm.joints
      .filter((j) => (j.a.path[0] === id && j.b.path[0] === c.id) || (j.b.path[0] === id && j.a.path[0] === c.id))
      .map((j) => j.type);
    out.push({ otherId: c.id, name: displayName(project, asmId, c.id), joints, state, overlap: state === 'crossing' || state === 'overlapping' });
  }
  return out;
}

/**
 * The contact Join goes to: a touching, unjoined part first, then one it
 * crosses (half lap), then one it's already joined to (another joint).
 * Parts passing through at an angle can't be joined.
 */
export function joinTarget(contacts: ContactInfo[]): ContactInfo | undefined {
  return contacts.find((c) => c.state === 'touching') ?? contacts.find((c) => c.state === 'crossing') ?? contacts.find((c) => c.state === 'joined');
}

/** Open an existing joint (at the current level) in the join panel. */
export function editJoint(jointId: string) {
  const s = st();
  const join = editJoinRequest(s.project, getContextAssemblyId(), jointId);
  if (join) s.set({ join, rightOpen: true });
}

export function joinWith(otherId: string) {
  const s = st();
  if (s.selection.length !== 1) return;
  s.select([s.selection[0], otherId]);
  startJoin();
}

export async function duplicateProjectById(id: string) {
  try {
    const p = await loadCloudProject(id);
    const copy = { ...structuredClone(p), id: newId('prj'), name: `${p.name} copy`, updatedAt: new Date().toISOString() };
    await saveCloudProject(copy);
  } catch (e) {
    st().toast(`Couldn’t duplicate: ${(e as Error).message}`, 'error');
  }
}

export async function renameProjectById(id: string, name: string) {
  if (st().project.id === id) {
    st().commit(renameProject(st().project, name));
    await flushSave();
    return;
  }
  try {
    const p = await loadCloudProject(id);
    await saveCloudProject({ ...p, name, updatedAt: new Date().toISOString() });
  } catch (e) {
    st().toast(`Couldn’t rename: ${(e as Error).message}`, 'error');
  }
}

export async function exportProjectById(id: string) {
  try {
    const p = id === st().project.id ? st().project : await loadCloudProject(id);
    downloadProject(p);
  } catch (e) {
    st().toast(`Couldn’t export: ${(e as Error).message}`, 'error');
  }
}

export async function goToProjects() {
  // a clean picture for the project's thumbnail: nothing selected, then let the view redraw
  if (signedIn() && st().selection.length) {
    st().set({ hoverJoint: null });
    st().select([]);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }
  await flushSave();
  st().set({ screen: 'projects', join: null, makeComponent: null, newPartOpen: false });
}
