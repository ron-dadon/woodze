/** Mate tool glue between the store and the pure solver (src/model/mate.ts). */
import { useStore, getContextAssemblyId, type MateState } from '../store/useStore';
import { getAssembly } from '../model/geometry';
import { setTransforms } from '../model/project';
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

/** The solved mate and the project with the moving part moved (null until both picks exist). */
export function mateOutcome(project: Project, asmId: string, mate: MateState | null): { result: MateResult; project: Project } | null {
  if (!mate || mate.picks.length < 2) return null;
  const [m, f] = mate.picks;
  const inst = getAssembly(project, asmId).children.find((c) => c.id === m.target);
  if (!inst) return null;
  const result = solveMate({ position: inst.position, rotation: inst.rotation }, m, f, mate);
  return { result, project: setTransforms(project, asmId, [{ id: m.target, position: result.position, rotation: result.rotation }]) };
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
