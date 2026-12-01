/**
 * Rotate mode handles (DESIGN.md "Rotate mode"): three rings around the
 * selection (with everything joined to it) — X red, Y green, Z blue, in the
 * edit context's frame. Dragging a ring turns the group about that axis
 * through the group's centre; the angle snaps to common workshop angles
 * (model/angles.ts) while snapping is on, and is shown while dragging.
 *
 * Ring presses are caught in the viewport's capture phase
 * (rotateGizmoPointerDown) so a part in front of a ring can't take the press.
 */
import { useEffect, useMemo } from 'react';
import { Html } from '@react-three/drei';
import { Matrix4, Mesh, Plane, Raycaster, Vector2, Vector3 } from 'three';
import { useStore } from '../store/useStore';
import { getAssembly, leafAABB, leavesOfInstance, resolveContext, unionBoxes } from '../model/geometry';
import { jointGroup, rotateInstancesAbout, selectionCenter } from '../model/project';
import { formatDeg, snapAngleDeg } from '../model/angles';
import type { Vec3 } from '../model/types';
import { getInteractionEnv } from './interaction';

const AXES: { axis: Vec3; color: string; name: string; rot: [number, number, number] }[] = [
  { axis: [1, 0, 0], color: '#D9453B', name: 'X', rot: [0, Math.PI / 2, 0] },
  { axis: [0, 1, 0], color: '#3E9E4F', name: 'Y', rot: [Math.PI / 2, 0, 0] },
  { axis: [0, 0, 1], color: '#2F6FDB', name: 'Z', rot: [0, 0, 0] },
];

/** hit meshes of the rings currently shown (for the capture-phase hit test) */
const hitMeshes = new Map<number, Mesh>();
let gizmo: { ids: string[]; center: Vec3; ctx: Matrix4 } | null = null;

function useGizmoState() {
  const tool = useStore((s) => s.tool);
  const selection = useStore((s) => s.selection);
  const join = useStore((s) => s.join);
  const mate = useStore((s) => s.mate);
  const project = useStore((s) => s.project);
  const contextPath = useStore((s) => s.contextPath);
  return useMemo(() => {
    if (tool !== 'rotate' || !selection.length || join || mate) return null;
    const ctx = resolveContext(project, contextPath);
    const asm = getAssembly(project, ctx.assemblyId);
    const live = selection.filter((id) => asm.children.some((c) => c.id === id));
    if (!live.length) return null;
    const ids = jointGroup(project, ctx.assemblyId, live);
    const center = selectionCenter(project, ctx.assemblyId, ids);
    const bb = unionBoxes(ids.flatMap((id) => leavesOfInstance(project, ctx.assemblyId, id).map(leafAABB)));
    if (!center || !bb) return null;
    const diag = Math.hypot(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]);
    return { ids, center, radius: Math.max((diag / 2) * 1.1, 120), ctx: ctx.matrix };
  }, [tool, selection, join, mate, project, contextPath]);
}

export function RotateGizmo() {
  const g = useGizmoState();
  const drag = useStore((s) => s.rotateDrag);
  // what a ring press acts on (read by rotateGizmoPointerDown)
  useEffect(() => {
    gizmo = g ? { ids: g.ids, center: drag?.center ?? g.center, ctx: g.ctx } : null;
    if (!g) hitMeshes.clear();
  }, [g, drag]);
  if (!g) return null;
  const center = drag?.center ?? g.center;
  const R = g.radius;
  return (
    <group matrixAutoUpdate={false} matrix={g.ctx}>
      <group position={center}>
        {AXES.map((a, i) => {
          const active = drag && drag.axis[i] === 1;
          const dim = drag && !active;
          return (
            <group key={a.name} rotation={a.rot}>
              <mesh renderOrder={20}>
                <torusGeometry args={[R, Math.max(R * (active ? 0.018 : 0.011), 1.5), 8, 96]} />
                <meshBasicMaterial color={a.color} depthTest={false} transparent opacity={dim ? 0.25 : 0.95} />
              </mesh>
              {/* wide invisible ring for easy grabbing (finger-sized) */}
              <mesh
                ref={(m) => {
                  if (m) hitMeshes.set(i, m);
                  else hitMeshes.delete(i);
                }}
                renderOrder={19}
              >
                <torusGeometry args={[R, Math.max(R * 0.08, 10), 6, 64]} />
                <meshBasicMaterial transparent opacity={0} depthTest={false} depthWrite={false} />
              </mesh>
            </group>
          );
        })}
        {drag && (
          <Html center position={[0, R * 1.18, 0]} zIndexRange={[30, 0]}>
            <div className="angle-tag" data-testid="rotate-angle">
              {formatDeg(drag.angle)}
            </div>
          </Html>
        )}
      </group>
    </group>
  );
}

/**
 * Viewport capture-phase pointerdown: starts a ring drag when the press hits
 * a ring. Returns true when it took the gesture.
 */
export function rotateGizmoPointerDown(e: PointerEvent): boolean {
  const env = getInteractionEnv();
  if (!env || !gizmo || !hitMeshes.size || e.button !== 0 || !e.isPrimary) return false;
  const { camera, dom, controls } = env;
  const r = dom.getBoundingClientRect();
  const ndc = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  const ray = new Raycaster();
  ray.setFromCamera(ndc, camera);
  let best: { i: number; d: number } | null = null;
  for (const [i, m] of hitMeshes) {
    const hit = ray.intersectObject(m, false)[0];
    if (hit && (!best || hit.distance < best.d)) best = { i, d: hit.distance };
  }
  if (!best) return false;

  const { ids, center, ctx } = gizmo;
  const axis = AXES[best.i].axis;
  const worldAxis = new Vector3(...axis).transformDirection(ctx);
  const worldCenter = new Vector3(...center).applyMatrix4(ctx);
  const plane = new Plane().setFromNormalAndCoplanarPoint(worldAxis, worldCenter);
  const onPlane = (cx: number, cy: number): Vector3 | null => {
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const p = new Vector3();
    if (!ray.ray.intersectPlane(plane, p)) return null;
    const v = p.sub(worldCenter);
    return v.lengthSq() > 1e-6 ? v : null;
  };
  let prev = onPlane(e.clientX, e.clientY);
  if (!prev) return false;
  e.stopPropagation();
  e.preventDefault();
  if (controls) controls.enabled = false;
  let total = 0;
  const pointerId = e.pointerId;
  useStore.getState().set({ rotateDrag: { ids, axis, center, angle: 0 } });

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const v = onPlane(ev.clientX, ev.clientY);
    if (!v) return;
    // signed angle prev → v about the axis (unwrapped, so turns past 180° keep counting)
    total += Math.atan2(worldAxis.dot(prev!.clone().cross(v)), prev!.dot(v));
    prev = v;
    const st = useStore.getState();
    const angle = snapAngleDeg((total * 180) / Math.PI, st.snapping);
    if (angle !== st.rotateDrag?.angle) st.set({ rotateDrag: { ids, axis, center, angle } });
  };
  const end = (ev: PointerEvent, commit: boolean) => {
    if (ev.pointerId !== pointerId) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    if (controls) controls.enabled = true;
    const st = useStore.getState();
    const angle = st.rotateDrag?.angle ?? 0;
    st.set({ rotateDrag: null });
    if (!commit || !angle) return;
    const asmId = resolveContext(st.project, st.contextPath).assemblyId;
    st.commit(rotateInstancesAbout(st.project, asmId, ids, axis, (angle * Math.PI) / 180, center));
  };
  const up = (ev: PointerEvent) => end(ev, true);
  const cancel = (ev: PointerEvent) => end(ev, false);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  return true;
}
