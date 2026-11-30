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
  explodeInstance,
  insertComponent,
  makeComponent,
  removeJoint,
  rotateInstances,
  type NewPartSpec,
} from '../model/project';
import { flattenLeaves, getAssembly, leafAABB, unionBoxes } from '../model/geometry';
import type { Project, Vec3 } from '../model/types';
import { applyJoinRequest, newJoinRequest } from './joinLogic';
import { FILE_EXTENSION, parseProjectFile, serializeProject } from '../model/fileFormat';
import { deleteProject, loadProject, saveProject } from '../persistence/db';
import { flushSave } from '../persistence/autosave';
import { buildExampleProject } from '../model/example';

const st = () => useStore.getState();

/** On tablets / phones the side panels are overlays: close the drawer so the result is visible. */
function closeDrawerIfNarrow() {
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches) st().set({ leftOpen: false });
}

/** A free spot to the right of everything in the current context. */
function freeSpot(project: Project, asmId: string, size: Vec3): Vec3 {
  const bb = unionBoxes(flattenLeaves(project, asmId).map(leafAABB));
  if (!bb) return [0, size[1] / 2, 0];
  return [Math.round(bb.max[0] + 100 + size[0] / 2), size[1] / 2, Math.round((bb.min[2] + bb.max[2]) / 2)];
}

export function addPartFromSpec(spec: NewPartSpec) {
  const s = st();
  const asmId = getContextAssemblyId();
  const pos = freeSpot(s.project, asmId, [spec.length, spec.thickness, spec.width]);
  const wasEmpty = getAssembly(s.project, asmId).children.length === 0;
  const r = addPart(s.project, asmId, spec, pos);
  s.commit(r.project, [r.instanceId]);
  if (wasEmpty) s.set({ frameRequest: s.frameRequest + 1 });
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

export function duplicateSelection() {
  const s = st();
  if (!s.selection.length) return;
  const asmId = getContextAssemblyId();
  const bb = unionBoxes(
    flattenLeaves(s.project, asmId)
      .filter((l) => s.selection.includes(l.path[0]))
      .map(leafAABB),
  );
  const dz = bb ? Math.ceil((bb.max[2] - bb.min[2] + 50) / 10) * 10 : 100;
  const r = duplicateInstances(s.project, asmId, s.selection, [0, 0, dz]);
  s.commit(r.project, r.newIds);
}

export function rotateSelection(axis: 0 | 1 | 2, dir: 1 | -1) {
  const s = st();
  if (!s.selection.length) return;
  s.commit(rotateInstances(s.project, getContextAssemblyId(), s.selection, axis, (dir * Math.PI) / 2));
}

export function startJoin() {
  const s = st();
  if (s.selection.length !== 2) {
    s.toast('Select exactly two pieces to join.', 'error');
    return;
  }
  const req = newJoinRequest(s.project, getContextAssemblyId(), s.selection[0], s.selection[1]);
  if (!req) {
    s.toast('These pieces are not touching. Drag one against the other (it snaps), then Join.', 'error');
    return;
  }
  s.set({ join: req, rightOpen: true });
}

export function commitJoin() {
  const s = st();
  if (!s.join) return;
  const asmId = getContextAssemblyId();
  const editing = !!s.join.jointId;
  s.commit(applyJoinRequest(s.project, asmId, s.join));
  s.set({ join: null });
  s.toast(editing ? 'Joint updated.' : 'Joined.');
}

export function deleteJoint(jointId: string) {
  const s = st();
  s.commit(removeJoint(s.project, getContextAssemblyId(), jointId));
}

export function makeComponentFromSelection() {
  const s = st();
  if (!s.selection.length) return;
  const n = Object.values(s.project.definitions).filter((d) => d.kind === 'assembly' && d.isComponent).length;
  const r = makeComponent(s.project, getContextAssemblyId(), s.selection, `Component ${n + 1}`);
  s.commit(r.project, [r.instanceId]);
  s.toast('Component created — it is now in the Components library.');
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

export async function newProject(example = false) {
  await flushSave();
  const p = example ? buildExampleProject() : createProject();
  await saveProject(p);
  st().loadProject(p);
  st().set({ projectsOpen: false });
}

export async function openProject(id: string) {
  await flushSave();
  const p = await loadProject(id);
  if (!p) {
    st().toast('Project not found.', 'error');
    return;
  }
  await saveProject(p); // marks it as last opened
  st().loadProject(p);
  st().set({ projectsOpen: false });
}

export async function removeProject(id: string) {
  await deleteProject(id);
  if (st().project.id === id) {
    const p = createProject();
    await saveProject(p);
    st().loadProject(p);
  }
}

export function exportProject() {
  const p = st().project;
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
    await flushSave();
    await saveProject(p);
    st().loadProject(p);
    st().set({ projectsOpen: false });
    st().toast(`Imported "${p.name}".`);
  } catch (e) {
    st().toast(`Import failed: ${(e as Error).message}`, 'error');
  }
}
