/**
 * Pointer interaction: tap to select, drag on a face to move with snapping
 * (docs/DESIGN.md §5). Works for mouse, pen and touch via Pointer Events.
 */
import { Matrix3, Matrix4, Plane, Raycaster, Vector2, Vector3, type Camera, type PerspectiveCamera } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { useStore, getContextAssemblyId } from '../store/useStore';
import { leafAABB, leavesOfInstance, getAssembly, resolveContext, unionBoxes } from '../model/geometry';
import { setTransforms } from '../model/project';
import { snapDelta } from '../model/snapping';
import type { Box3, Vec3 } from '../model/types';

interface Env {
  camera: Camera;
  dom: HTMLElement;
  controls: { enabled: boolean } | null;
}

let env: Env | null = null;
export function setInteractionEnv(e: Env | null) {
  env = e;
}

const DRAG_START_PX = 6;
const SNAP_PX = 14;
const DOUBLE_TAP_MS = 350;

let lastTap = { id: '', time: 0 };
let activeCleanup: (() => void) | null = null;

/** Enter a component instance (edit its definition in place). */
export function enterComponent(instanceId: string) {
  const s = useStore.getState();
  const asmId = getContextAssemblyId();
  const inst = getAssembly(s.project, asmId).children.find((c) => c.id === instanceId);
  const def = inst && s.project.definitions[inst.defId];
  if (def?.kind === 'assembly') s.setContext([...s.contextPath, instanceId]);
}

export function onPartPointerDown(e: ThreeEvent<PointerEvent>, target: string | null) {
  if (!env || target === null) return;
  if (e.button !== undefined && e.button !== 0) return;
  const store = useStore.getState();
  // Join mode: the rest of the model is locked until apply / cancel (design: Join)
  if (store.join) return;
  e.stopPropagation();
  activeCleanup?.();
  const { camera, dom, controls } = env;
  // while making a component, taps add / remove parts (design: Make component)
  const additive = store.multiSelect || !!store.makeComponent || e.shiftKey || e.ctrlKey || e.metaKey;
  const wasSelected = store.selection.includes(target);
  if (!wasSelected) store.select([target], additive ? 'add' : 'replace');
  const selection = useStore.getState().selection;
  const ids = selection.includes(target) ? selection : [target];

  const project = store.project;
  const asmId = getContextAssemblyId();
  const ctx = resolveContext(project, store.contextPath);
  const ctxInv = ctx.matrix.clone().invert();
  const ctxRotInv = new Matrix3().setFromMatrix4(ctxInv);

  // drag plane through the grab point, normal = grabbed face normal (world)
  const grab = e.point.clone();
  const n = (e.face?.normal ?? new Vector3(0, 1, 0)).clone().transformDirection(e.object.matrixWorld).normalize();
  const plane = new Plane().setFromNormalAndCoplanarPoint(n, grab);
  const nCtx = n.clone().applyMatrix3(ctxRotInv).normalize();
  const nAbs = [Math.abs(nCtx.x), Math.abs(nCtx.y), Math.abs(nCtx.z)];
  const lockAxis = nAbs.indexOf(Math.max(...nAbs));
  const free: [boolean, boolean, boolean] = [lockAxis !== 0, lockAxis !== 1, lockAxis !== 2];

  const idSet = new Set(ids);
  const movingStart: Box3[] = ids.flatMap((id) => leavesOfInstance(project, asmId, id).map(leafAABB));
  const others: Box3[] = getAssembly(project, asmId)
    .children.filter((c) => !idSet.has(c.id))
    .flatMap((c) => leavesOfInstance(project, asmId, c.id).map(leafAABB));

  const startX = e.nativeEvent.clientX;
  const startY = e.nativeEvent.clientY;
  const pointerId = e.nativeEvent.pointerId;
  let dragging = false;
  let lastDelta: Vec3 = [0, 0, 0];
  if (controls) controls.enabled = false;

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const hit = new Vector3();

  const worldPerPixel = () => {
    const cam = camera as PerspectiveCamera;
    const dist = cam.position.distanceTo(grab);
    const h = dom.getBoundingClientRect().height || 1;
    return (2 * dist * Math.tan(((cam.fov ?? 45) * Math.PI) / 360)) / h;
  };

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_START_PX) return;
    dragging = true;
    const r = dom.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    if (!raycaster.ray.intersectPlane(plane, hit)) return;
    const dWorld = hit.clone().sub(grab);
    if (dWorld.length() > 50000) return; // grazing angle
    const d = dWorld.applyMatrix3(ctxRotInv);
    const delta: Vec3 = [d.x, d.y, d.z];
    delta[lockAxis] = 0;
    const st = useStore.getState();
    const moved = movingStart.map((b) => ({
      min: [b.min[0] + delta[0], b.min[1] + delta[1], b.min[2] + delta[2]] as Vec3,
      max: [b.max[0] + delta[0], b.max[1] + delta[1], b.max[2] + delta[2]] as Vec3,
    }));
    const snap = snapDelta(moved, others, free, {
      threshold: SNAP_PX * worldPerPixel(),
      floor: asmId === project.rootId,
      grid: st.snapping ? 5 : 1,
      enabled: st.snapping,
    });
    lastDelta = [delta[0] + snap.delta[0], delta[1] + snap.delta[1], delta[2] + snap.delta[2]];
    const movingBox = unionBoxes(moved)!;
    st.setDrag({
      ids,
      delta: lastDelta,
      guides: snap.guides,
      movingBox: {
        min: [movingBox.min[0] + snap.delta[0], movingBox.min[1] + snap.delta[1], movingBox.min[2] + snap.delta[2]],
        max: [movingBox.max[0] + snap.delta[0], movingBox.max[1] + snap.delta[1], movingBox.max[2] + snap.delta[2]],
      },
    });
  };

  const finish = (commit: boolean) => {
    cleanup();
    const st = useStore.getState();
    if (dragging) {
      st.setDrag(null);
      if (commit && lastDelta.some((v) => Math.abs(v) > 1e-6)) {
        const asm = getAssembly(st.project, asmId);
        const updates = ids.map((id) => {
          const inst = asm.children.find((c) => c.id === id)!;
          return { id, position: [inst.position[0] + lastDelta[0], inst.position[1] + lastDelta[1], inst.position[2] + lastDelta[2]] as Vec3 };
        });
        st.commit(setTransforms(st.project, asmId, updates));
      }
      return;
    }
    if (!commit) return;
    // a tap
    if (wasSelected) {
      if (additive) st.select([target], 'toggle');
      else if (st.selection.length > 1) st.select([target]);
    }
    const now = performance.now();
    if (lastTap.id === target && now - lastTap.time < DOUBLE_TAP_MS) {
      lastTap = { id: '', time: 0 };
      enterComponent(target);
    } else lastTap = { id: target, time: now };
  };

  const up = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(true);
  };
  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(false);
  };
  // a second finger means the user wants to orbit/zoom: abort the drag
  const otherDown = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) finish(false);
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('pointerdown', otherDown, true);
    if (controls) controls.enabled = true;
    activeCleanup = null;
  };
  activeCleanup = cleanup;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('pointerdown', otherDown, true);
}

/** World matrix of the current edit context. */
export function contextMatrix(): Matrix4 {
  const s = useStore.getState();
  return resolveContext(s.project, s.contextPath).matrix;
}
