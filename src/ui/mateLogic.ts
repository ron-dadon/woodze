/** Mate tool glue between the store and the pure solver (src/model/mate.ts). */
import { useStore, getContextAssemblyId, type MateState } from '../store/useStore';
import { getAssembly } from '../model/geometry';
import { Quaternion } from 'three';
import { jointGroup, setTransforms } from '../model/project';
import { solveMate, type MateResult } from '../model/mate';
import type { Project } from '../model/types';

export function startMate() {
  const st = useStore.getState();
  if (st.join) return;
  st.set({
    mate: { pickKind: 'face', picks: [], type: 'touch', offset: 0, centre: false },
    makeComponent: null,
    leftPanel: null,
    rightTab: 'inspector',
  });
}

export function closeMate() {
  useStore.getState().set({ mate: null, mateHover: null });
}

/** The two picks are on parts joined to each other (directly or through others): nothing to mate. */
export function mateBlocked(project: Project, asmId: string, mate: MateState | null): boolean {
  if (!mate || mate.picks.length < 2) return false;
  return jointGroup(project, asmId, [mate.picks[0].target]).includes(mate.picks[1].target);
}

/**
 * The solved mate and the project with the moving part moved (null until both
 * picks exist). Everything joined to the moving part moves with it, rigidly.
 */
export function mateOutcome(project: Project, asmId: string, mate: MateState | null): { result: MateResult; project: Project } | null {
  if (!mate || mate.picks.length < 2 || mateBlocked(project, asmId, mate)) return null;
  const [m, f] = mate.picks;
  const asm = getAssembly(project, asmId);
  const inst = asm.children.find((c) => c.id === m.target);
  if (!inst) return null;
  const result = solveMate({ position: inst.position, rotation: inst.rotation }, m, f, mate);
  // the turn the solver applied, to carry the rest of the group along
  const turn = new Quaternion(...result.rotation).multiply(new Quaternion(...inst.rotation).invert());
  const updates = jointGroup(project, asmId, [m.target]).map((id) => {
    const c = asm.children.find((x) => x.id === id)!;
    const r = turn.clone().multiply(new Quaternion(...c.rotation));
    return { id, position: result.map(c.position), rotation: [r.x, r.y, r.z, r.w] as [number, number, number, number] };
  });
  return { result, project: setTransforms(project, asmId, updates) };
}

export function applyMate() {
  const st = useStore.getState();
  const out = mateOutcome(st.project, getContextAssemblyId(), st.mate);
  if (!out || !st.mate) return;
  st.commit(out.project, [st.mate.picks[0].target]);
  st.set({ mate: { ...st.mate, picks: [] } });
  st.toast(out.result.turned > 0.5 ? `Mated — turned ${Math.round(out.result.turned)}° to line the faces up.` : 'Mated.');
}

export function swapMatePicks() {
  const st = useStore.getState();
  if (st.mate?.picks.length === 2) st.set({ mate: { ...st.mate, picks: [st.mate.picks[1], st.mate.picks[0]] } });
}
