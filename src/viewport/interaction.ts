/**
 * Pointer interaction: tap to select, drag on a face to move with snapping
 * (docs/DESIGN.md §5). Works for mouse, pen and touch via Pointer Events.
 */
import { Matrix3, Matrix4, Plane, Raycaster, Vector2, Vector3, type Camera, type Mesh, type Object3D, type OrthographicCamera, type PerspectiveCamera } from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { useStore, getContextAssemblyId, type MatePick } from '../store/useStore';
import { suggestMateType } from '../model/mate';
import { leafAABB, leavesOfInstance, getAssembly, resolveContext, unionBoxes } from '../model/geometry';
import { jointGroup, setTransforms } from '../model/project';
import { dominantFloorAxis, isSupported, penetrates, pushOut, restingHeight, snapDelta, type SnapGuide } from '../model/snapping';
import type { Box3, Vec3 } from '../model/types';

interface Env {
  camera: Camera;
  dom: HTMLElement;
  /** the view's orbit controls (only the bits used here) */
  controls: { enabled: boolean; enableDamping: boolean; target: Vector3; update(): unknown } | null;
  scene?: Object3D;
}

let env: Env | null = null;
export function setInteractionEnv(e: Env | null) {
  env = e;
}

export function getInteractionEnv(): Env | null {
  return env;
}

/** Is there a selectable part (one in the edit context) under this screen point? */
export function partAt(clientX: number, clientY: number): boolean {
  return partTargetAt(clientX, clientY) !== null;
}

/** The context-level instance under a screen point (nearest hit), or null. */
export function partTargetAt(clientX: number, clientY: number): string | null {
  if (!env?.scene) return null;
  const r = env.dom.getBoundingClientRect();
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), env.camera);
  const hit = ray.intersectObjects(env.scene.children, true).find((h) => typeof h.object.userData?.target === 'string');
  return hit ? (hit.object.userData.target as string) : null;
}

const DRAG_START_PX = 6;
const SNAP_PX = 14;
const DOUBLE_TAP_MS = 350;
/** hold this long without moving: add / remove the part from the selection */
export const LONG_PRESS_MS = 450;

let lastTap = { id: '', time: 0 };
let activeCleanup: (() => void) | null = null;

/**
 * Double tap: a component opens for editing; a part opens its settings (on
 * narrow screens the inspector is a sheet that starts closed).
 */
function openOrEnter(instanceId: string) {
  const s = useStore.getState();
  const inst = getAssembly(s.project, getContextAssemblyId()).children.find((c) => c.id === instanceId);
  const def = inst && s.project.definitions[inst.defId];
  if (def?.kind === 'assembly') enterComponent(instanceId);
  else if (def) s.set({ rightOpen: true, rightTab: 'inspector' });
}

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
  if (store.mate) {
    pickMateRef(e, target);
    return;
  }
  e.stopPropagation();
  activeCleanup?.();
  const { camera, dom, controls } = env;
  // while making a component, taps add / remove parts (design: Make component)
  const additive = !!store.makeComponent || e.shiftKey || e.ctrlKey || e.metaKey;
  const before = store.selection;
  const wasSelected = store.selection.includes(target);
  // Touch: a finger on a part that isn't selected orbits / zooms the view like
  // empty space does, and a tap selects it. Only a selected part moves with
  // the finger (otherwise a model filling the screen could never be turned).
  const touch = e.nativeEvent.pointerType === 'touch';
  if (touch && !wasSelected) {
    touchOnUnselected(e, target, additive, before);
    return;
  }
  if (!wasSelected) store.select([target], additive ? 'add' : 'replace');
  const selection = useStore.getState().selection;
  const project = store.project;
  const asmId = getContextAssemblyId();
  // joined parts move together: drag the whole connected group
  const ids = jointGroup(project, asmId, selection.includes(target) ? selection : [target]);
  const ctx = resolveContext(project, store.contextPath);
  const ctxInv = ctx.matrix.clone().invert();
  const ctxRotInv = new Matrix3().setFromMatrix4(ctxInv);

  // Drag plane through the grab point. By default parts slide flat on the
  // floor plane (the context's X/Z) whatever face was grabbed: a 2x2 shows
  // mostly side faces, and lifting a part by grabbing its side was surprising.
  // Alt / Option held moves straight up / down instead, on a vertical plane
  // facing the camera (exact heights: mates or the Position fields).
  const grab = e.point.clone();
  const ctxRot = new Matrix3().setFromMatrix4(ctx.matrix);
  const ctxUp = new Vector3(0, 1, 0).applyMatrix3(ctxRot).normalize();
  const lifting = e.altKey;
  let n: Vector3;
  if (lifting) {
    const view = grab.clone().sub(camera.position);
    n = view.sub(ctxUp.clone().multiplyScalar(view.dot(ctxUp)));
    if (n.lengthSq() < 1e-9) n = new Vector3(0, 0, 1).applyMatrix3(ctxRot);
    n.normalize();
  } else n = ctxUp.clone();
  const plane = new Plane().setFromNormalAndCoplanarPoint(n, grab);
  const free: [boolean, boolean, boolean] = lifting ? [false, true, false] : [true, false, true];
  const idSet = new Set(ids);
  const movingStart: Box3[] = ids.flatMap((id) => leavesOfInstance(project, asmId, id).map(leafAABB));
  const others: Box3[] = getAssembly(project, asmId)
    .children.filter((c) => !idSet.has(c.id))
    .flatMap((c) => leavesOfInstance(project, asmId, c.id).map(leafAABB));

  // parts the piece already overlaps (a half lap, a rail just rotated across a
  // board) may be overlapped until the drag pulls it clear; then they are solid
  const zero: Vec3 = [0, 0, 0];
  const passThrough = new Set(others.flatMap((o, i) => (movingStart.some((m) => penetrates(m, o, zero)) ? [i] : [])));

  // Stacking: while sliding, a piece that rests on something (the floor or a
  // part) sits on top of whatever part is under its centre, and drops back down
  // when dragged off it. A piece deliberately floated with Lift keeps its height
  // (it only rises if dragged over something taller).
  const onFloor = asmId === project.rootId;
  const startBox = unionBoxes(movingStart);
  const startBottom = startBox?.min[1] ?? 0;
  const startCentre: Vec3 = startBox
    ? [(startBox.min[0] + startBox.max[0]) / 2, startBox.min[1], (startBox.min[2] + startBox.max[2]) / 2]
    : [0, 0, 0];
  const supported = !lifting && isSupported(movingStart, others, onFloor);
  const restFallback = supported && onFloor ? 0 : startBottom;
  const restAt = (dx: number, dz: number) => restingHeight(movingStart, others, dx, dz, restFallback);

  const startX = e.nativeEvent.clientX;
  const startY = e.nativeEvent.clientY;
  const pointerId = e.nativeEvent.pointerId;
  let dragging = false;
  let lastDelta: Vec3 = [0, 0, 0];
  // Touch keeps the view controls listening until the part really moves, so a
  // second finger can still pinch / turn the view; the camera is put back
  // where it was when the drag starts. Mouse: the controls stop right away.
  const view = touch && controls ? saveView(camera, controls) : null;
  if (controls && !touch) controls.enabled = false;

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const hit = new Vector3();

  const worldPerPixel = () => {
    // orthographic frustum is in pixels: one pixel is 1 / zoom world units
    if ((camera as OrthographicCamera).isOrthographicCamera) return 1 / (camera as OrthographicCamera).zoom;
    const cam = camera as PerspectiveCamera;
    const dist = cam.position.distanceTo(grab);
    const h = dom.getBoundingClientRect().height || 1;
    return (2 * dist * Math.tan(((cam.fov ?? 45) * Math.PI) / 360)) / h;
  };

  // Shift while dragging on the floor locks the move to one axis: the one the
  // piece had moved furthest along when Shift went down. Released → free again.
  let lockAxis: 0 | 2 | null = null;
  let lastEv: PointerEvent | null = null;
  let shiftDown = false;

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    lastEv = ev;
    shiftDown = ev.shiftKey;
    update(ev);
  };

  // Long press (touch-friendly multi-select): holding still on a part adds it
  // to the selection as it was before this press, or removes it if it was in it.
  let longPressed = false;
  const longTimer = setTimeout(() => {
    if (dragging) return;
    longPressed = true;
    const cur = useStore.getState();
    cur.select(before.includes(target) ? before.filter((x) => x !== target) : [...before, target]);
    navigator.vibrate?.(15);
  }, LONG_PRESS_MS);

  const update = (ev: PointerEvent) => {
    if (longPressed) return;
    if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_START_PX) return;
    clearTimeout(longTimer);
    if (!dragging && view) view.restore();
    dragging = true;
    const r = dom.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    if (!raycaster.ray.intersectPlane(plane, hit)) return;
    const dWorld = hit.clone().sub(grab);
    if (dWorld.length() > 50000) return; // grazing angle
    const d = dWorld.applyMatrix3(ctxRotInv);
    const delta: Vec3 = [free[0] ? d.x : 0, free[1] ? d.y : 0, free[2] ? d.z : 0];
    if (!lifting && shiftDown) lockAxis ??= dominantFloorAxis(delta);
    else lockAxis = null;
    const off = lockAxis === null ? null : lockAxis === 0 ? 2 : 0;
    if (off !== null) delta[off] = 0;
    // snapping / push-out may only move the piece along the locked axis
    const moveFree: [boolean, boolean, boolean] = off === null ? free : [off !== 0 && free[0], free[1], off !== 2 && free[2]];
    let support: Box3 | null = null;
    if (!lifting) {
      // rise onto / drop off parts: the grab point follows the cursor on a
      // plane raised (or lowered) by the same amount, so it stays under the finger
      for (let pass = 0; pass < 2; pass++) {
        const rest = restAt(delta[0], delta[2]);
        const dy = rest.y - startBottom;
        support = rest.support;
        if (Math.abs(dy - delta[1]) < 1e-6) break;
        delta[1] = dy;
        const raised = plane.clone().translate(ctxUp.clone().multiplyScalar(dy));
        if (!raycaster.ray.intersectPlane(raised, hit)) break;
        const d2 = hit.clone().sub(grab).applyMatrix3(ctxRotInv);
        delta[0] = off === 0 ? 0 : d2.x;
        delta[2] = off === 2 ? 0 : d2.z;
      }
    }
    const st = useStore.getState();
    const moved = movingStart.map((b) => ({
      min: [b.min[0] + delta[0], b.min[1] + delta[1], b.min[2] + delta[2]] as Vec3,
      max: [b.max[0] + delta[0], b.max[1] + delta[1], b.max[2] + delta[2]] as Vec3,
    }));
    const snap = snapDelta(moved, others, moveFree, {
      threshold: SNAP_PX * worldPerPixel(),
      floor: onFloor,
      grid: st.snapping ? 5 : 1,
      enabled: st.snapping,
    });
    const snapped: Vec3 = [delta[0] + snap.delta[0], delta[1] + snap.delta[1], delta[2] + snap.delta[2]];
    for (const i of passThrough) if (!movingStart.some((m) => penetrates(m, others[i], delta))) passThrough.delete(i);
    lastDelta = st.snapping ? pushOut(movingStart, others, moveFree, snapped, passThrough) : snapped;
    if (!lifting) {
      // snapping / push-out may have moved the centre on or off a part
      const rest = restAt(lastDelta[0], lastDelta[2]);
      if (Math.abs(rest.y - startBottom - lastDelta[1]) > 1e-6) {
        lastDelta[1] = rest.y - startBottom;
        if (st.snapping) lastDelta = pushOut(movingStart, others, moveFree, lastDelta, passThrough);
      }
      support = rest.support;
    }
    const pushed: Vec3 = [lastDelta[0] - delta[0], lastDelta[1] - delta[1], lastDelta[2] - delta[2]];
    const movingBox = unionBoxes(moved)!;
    // axes changed by the push-out now rest face to face: show that instead
    const guides: SnapGuide[] = snap.guides.filter((g) => (lifting || g.axis !== 1) && Math.abs(lastDelta[g.axis] - snapped[g.axis]) < 1e-6);
    if (support) guides.unshift({ axis: 1, kind: 'face', value: support.max[1], target: support });
    for (const a of [0, 2] as const) {
      const push = lastDelta[a] - snapped[a];
      if (Math.abs(push) < 1e-6) continue;
      guides.push({ axis: a, kind: 'face', value: push > 0 ? movingBox.min[a] + pushed[a] : movingBox.max[a] + pushed[a] });
    }
    st.setDrag({
      ids,
      delta: lastDelta,
      guides,
      lock: lockAxis === null ? undefined : { axis: lockAxis, through: startCentre },
      movingBox: {
        min: [movingBox.min[0] + pushed[0], movingBox.min[1] + pushed[1], movingBox.min[2] + pushed[2]],
        max: [movingBox.max[0] + pushed[0], movingBox.max[1] + pushed[1], movingBox.max[2] + pushed[2]],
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
    if (!commit || longPressed) return;
    // a tap
    if (wasSelected) {
      if (additive) st.select([target], 'toggle');
      else if (st.selection.length > 1) st.select([target]);
    }
    const now = performance.now();
    if (lastTap.id === target && now - lastTap.time < DOUBLE_TAP_MS) {
      lastTap = { id: '', time: 0 };
      openOrEnter(target);
    } else lastTap = { id: target, time: now };
  };

  const up = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(true);
  };
  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(false);
  };
  // pressing / releasing Shift mid-drag takes effect without moving the pointer
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Shift' || ev.shiftKey === shiftDown) return;
    shiftDown = ev.shiftKey;
    if (lastEv && dragging) update(lastEv);
  };
  // a second finger means the user wants to orbit/zoom: abort the drag
  const otherDown = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) finish(false);
  };
  const cleanup = () => {
    clearTimeout(longTimer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('pointerdown', otherDown, true);
    window.removeEventListener('keydown', key);
    window.removeEventListener('keyup', key);
    if (controls) controls.enabled = true;
    activeCleanup = null;
  };
  activeCleanup = cleanup;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('pointerdown', otherDown, true);
  window.addEventListener('keydown', key);
  window.addEventListener('keyup', key);
}

type Controls = NonNullable<Env['controls']>;

/**
 * Camera pose when a finger went down, to undo the little the view turned
 * before the finger's movement turned out to be a part drag. Restoring also
 * stops the view controls (and drops their leftover damping).
 */
function saveView(camera: Camera, controls: Controls) {
  const pos = camera.position.clone();
  const quat = camera.quaternion.clone();
  const target = controls.target.clone();
  const zoom = (camera as OrthographicCamera).zoom;
  return {
    restore() {
      const damping = controls.enableDamping;
      // apply what's left of the damped motion now, so none is left over for later
      controls.enableDamping = false;
      controls.update();
      camera.position.copy(pos);
      camera.quaternion.copy(quat);
      controls.target.copy(target);
      if ((camera as OrthographicCamera).isOrthographicCamera) {
        (camera as OrthographicCamera).zoom = zoom;
        (camera as OrthographicCamera).updateProjectionMatrix();
      }
      controls.update();
      controls.enableDamping = damping;
      controls.enabled = false;
      camera.updateMatrixWorld();
    },
  };
}

/**
 * A finger down on a part that isn't selected: the view controls handle any
 * movement (turn, pinch, pan); lifting the finger without moving selects the
 * part (a double tap opens it), holding still adds it to the selection.
 */
function touchOnUnselected(e: ThreeEvent<PointerEvent>, target: string, additive: boolean, before: string[]) {
  const startX = e.nativeEvent.clientX;
  const startY = e.nativeEvent.clientY;
  const pointerId = e.nativeEvent.pointerId;
  let longPressed = false;
  const longTimer = setTimeout(() => {
    longPressed = true;
    useStore.getState().select([...before, target]);
    navigator.vibrate?.(15);
  }, LONG_PRESS_MS);
  const move = (ev: PointerEvent) => {
    // the finger moved: it's turning the view, not tapping
    if (ev.pointerId === pointerId && Math.hypot(ev.clientX - startX, ev.clientY - startY) >= DRAG_START_PX) cleanup();
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    cleanup();
    if (longPressed) return;
    const st = useStore.getState();
    st.select([target], additive ? 'add' : 'replace');
    const now = performance.now();
    if (lastTap.id === target && now - lastTap.time < DOUBLE_TAP_MS) {
      lastTap = { id: '', time: 0 };
      openOrEnter(target);
    } else lastTap = { id: target, time: now };
  };
  // cancelled, or a second finger: pinch / pan
  const cancel = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) cleanup();
  };
  const otherDown = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) cleanup();
  };
  const cleanup = () => {
    clearTimeout(longTimer);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('pointerdown', otherDown, true);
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

const vec = (a: Vector3): Vec3 => [a.x, a.y, a.z];

/**
 * Mate tool: a tap picks a face (or, in Points mode, the nearest corner, edge
 * midpoint or centre of the tapped face) of the tapped part. The first pick is
 * the part that moves, the second the part it goes to.
 */
/** The face (or snapped point) of `target` under the pointer, in context coordinates. */
function mateRefAt(e: ThreeEvent<PointerEvent>, target: string, pickKind: MatePick['kind']): MatePick {
  const obj = e.object as Mesh;
  const geo = obj.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const world = obj.matrixWorld;
  const ctxInv = contextMatrix().invert();
  const toCtx = (local: Vector3) => vec(local.clone().applyMatrix4(world).applyMatrix4(ctxInv));

  // the tapped face, snapped to the part's box face along its dominant local axis
  const nl = e.face?.normal ?? new Vector3(0, 1, 0);
  const comps = [Math.abs(nl.x), Math.abs(nl.y), Math.abs(nl.z)];
  const ax = comps.indexOf(Math.max(...comps));
  const sign = nl.getComponent(ax) >= 0 ? 1 : -1;
  const plane = sign > 0 ? bb.max.getComponent(ax) : bb.min.getComponent(ax);
  const [u, w] = [0, 1, 2].filter((i) => i !== ax);
  const at = (cu: number, cw: number) => {
    const p = new Vector3();
    p.setComponent(ax, plane);
    p.setComponent(u, cu);
    p.setComponent(w, cw);
    return p;
  };
  const [u0, u1, w0, w1] = [bb.min.getComponent(u), bb.max.getComponent(u), bb.min.getComponent(w), bb.max.getComponent(w)];
  const um = (u0 + u1) / 2;
  const wm = (w0 + w1) / 2;
  const hit = obj.worldToLocal(e.point.clone());
  let local: Vector3;
  if (pickKind === 'face') local = at(hit.getComponent(u), hit.getComponent(w));
  else {
    // nearest of the face's corners, edge midpoints and centre
    const cands = [u0, um, u1].flatMap((cu) => [w0, wm, w1].map((cw) => at(cu, cw)));
    local = cands.reduce((best, c) => (c.distanceTo(hit) < best.distanceTo(hit) ? c : best));
  }
  const nLocal = new Vector3();
  nLocal.setComponent(ax, sign);
  const normal = nLocal.transformDirection(world).transformDirection(ctxInv);
  return {
    target,
    kind: pickKind,
    point: toCtx(local),
    normal: vec(normal),
    faceCenter: toCtx(at(um, wm)),
    quad: [at(u0, w0), at(u1, w0), at(u1, w1), at(u0, w1)].map(toCtx),
  };
}

function pickMateRef(e: ThreeEvent<PointerEvent>, target: string) {
  e.stopPropagation();
  const st = useStore.getState();
  const mate = st.mate!;
  const pick = mateRefAt(e, target, mate.pickKind);
  let picks = mate.picks;
  if (picks.length !== 1 || picks[0].target === target) picks = [pick];
  else picks = [picks[0], pick];
  // two picks: start from the type that needs the least turning (faces that
  // already point the same way → Flush); the panel can still change it
  const type = picks.length === 2 ? suggestMateType(picks[0], picks[1]) : mate.type;
  st.set({ mate: { ...mate, picks, type }, mateHover: null });
}

/** Mouse hover while mating: preview the face / point a tap would pick. */
export function onPartPointerMove(e: ThreeEvent<PointerEvent>, target: string | null) {
  const st = useStore.getState();
  if (!st.mate || target === null || e.pointerType !== 'mouse') return;
  e.stopPropagation();
  const pick = mateRefAt(e, target, st.mate.pickKind);
  const cur = st.mateHover;
  const same = cur && cur.target === pick.target && cur.point.every((x, i) => Math.abs(x - pick.point[i]) < (pick.kind === 'face' ? Infinity : 1e-6)) && cur.normal.every((x, i) => Math.abs(x - pick.normal[i]) < 1e-6);
  if (!same) st.set({ mateHover: pick });
}

export function clearMateHover() {
  if (useStore.getState().mateHover) useStore.getState().set({ mateHover: null });
}
