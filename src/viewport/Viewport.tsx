import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, Line, OrbitControls } from '@react-three/drei';
import { Box3 as TBox3, OrthographicCamera, PerspectiveCamera, Quaternion, Vector3, type Camera } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useStore, type ViewDir } from '../store/useStore';
import { findOverlapsDeep } from '../model/overlaps';
import { buildSceneData, type RenderFastener, type RenderLeaf } from './sceneData';
import { partGeometry } from './partGeometry';
import { RotateGizmo, rotateGizmoPointerDown } from './RotateGizmo';
import { clearMateHover, getInteractionEnv, LONG_PRESS_MS, onPartPointerDown, partAt, partTargetAt, onPartPointerMove, setInteractionEnv } from './interaction';
import { MATERIALS } from '../model/presets';
import { applyJoinRequest } from '../ui/joinLogic';
import { mateOutcome } from '../ui/mateLogic';
import { jointGroup, linkedJoints, rotateInstancesAbout } from '../model/project';
import { marqueeMode, normRect, pickInRect, projectLeaves } from './marquee';
import type { MatePick } from '../store/useStore';
import type { PartRef, Vec3 } from '../model/types';
import { getAssembly, resolveContext } from '../model/geometry';
import type { SnapGuide } from '../model/snapping';
import type { Box3 } from '../model/types';
import { createWoodMaterial, updateWoodMaterial } from './woodMaterial';

/** Design tokens used inside the 3D scene (see index.css for the UI ones). */
const VIEW = {
  act: '#C2410C',
  assist: '#1D63C9',
  assistFill: '#8FB3E8',
  ink: '#1F1C18',
  viewport: '#E8E3DA',
} as const;

const OVERLAP_RED = '#DC2626';

type Emphasis = 'idle' | 'hover' | 'selected' | 'group' | 'a' | 'b';

function PartMesh({
  leaf,
  emphasis,
  dimmed,
  xray,
  onHover,
  faintTint,
  overlapping,
}: {
  leaf: RenderLeaf;
  emphasis: Emphasis;
  /** passes through another part it isn't joined to: tinted red */
  overlapping?: boolean;
  /** while mating, tint the parts lightly so the picked faces stand out */
  faintTint?: boolean;
  dimmed: boolean;
  xray: boolean;
  onHover: (target: string | null) => void;
}) {
  const { def } = leaf;
  const geometry = useMemo(
    () => partGeometry([def.length, def.thickness, def.width], leaf.cuts, leaf.adds),
    [def.length, def.thickness, def.width, leaf.cuts, leaf.adds],
  );
  const edgePoints = useMemo(() => {
    const a = geometry.edges.getAttribute('position');
    const pts: [number, number, number][] = [];
    for (let i = 0; i < a.count; i++) pts.push([a.getX(i), a.getY(i), a.getZ(i)]);
    return pts;
  }, [geometry]);
  const { pos, quat } = useMemo(() => {
    const p = new Vector3();
    const q = new Quaternion();
    leaf.world.decompose(p, q, new Vector3());
    return { pos: p.toArray(), quat: q.toArray() as [number, number, number, number] };
  }, [leaf.world]);
  const material = useMemo(() => createWoodMaterial(), []);
  useEffect(() => () => material.dispose(), [material]);
  const look = MATERIALS[def.material] ?? MATERIALS.pine;
  const tint = emphasis === 'a' ? VIEW.act : emphasis === 'b' ? VIEW.assist : overlapping ? OVERLAP_RED : null;
  updateWoodMaterial(material, look, { tint, tintAmt: faintTint ? 0.08 : overlapping && !(emphasis === 'a' || emphasis === 'b') ? 0.4 : 0.22, opacity: dimmed ? 0.18 : xray ? 0.35 : 1 });

  // Foundations › Viewport states: hairline idle, 2px ink hover, orange selected
  // (drawn through other parts), orange / blue for join A / B.
  const edge =
    emphasis === 'selected' || emphasis === 'a'
      ? { color: VIEW.act, width: 3, through: true }
      : emphasis === 'b'
        ? { color: VIEW.assist, width: 3, through: true }
        : emphasis === 'hover'
          ? { color: VIEW.ink, width: 2, through: false }
          : emphasis === 'group' // joined to the selection: moves with it
            ? { color: VIEW.act, width: 1.5, through: false }
          : { color: dimmed ? '#A39B90' : look.edge, width: 1, through: false };

  return (
    <mesh
      geometry={geometry.mesh}
      material={material}
      position={pos}
      quaternion={quat}
      onPointerDown={(e) => onPartPointerDown(e, leaf.target)}
      onPointerOver={(e) => {
        if (e.pointerType !== 'mouse') return;
        e.stopPropagation();
        onHover(leaf.target);
      }}
      onPointerMove={(e) => onPartPointerMove(e, leaf.target)}
      onPointerOut={() => {
        onHover(null);
        clearMateHover();
      }}
      userData={{ key: leaf.key, target: leaf.target }}
    >
      {edgePoints.length > 0 && (
        <Line
          points={edgePoints}
          segments
          lineWidth={edge.width}
          color={edge.color}
          transparent={dimmed}
          opacity={dimmed ? 0.45 : 1}
          raycast={() => null}
        />
      )}
      {edgePoints.length > 0 && edge.through && (
        // faint pass drawn through other parts so the selection is never lost
        <Line
          points={edgePoints}
          segments
          lineWidth={1.5}
          color={edge.color}
          transparent
          opacity={0.35}
          depthTest={false}
          renderOrder={10}
          raycast={() => null}
        />
      )}
    </mesh>
  );
}

/**
 * A picked mate face or point, in context coordinates: a solid face patch
 * (drawn where visible, plus a faint pass through other parts), a thick
 * outline, and an arrow out of the face so the picked side is unmistakable.
 * `hover` draws the lighter "a tap would pick this" version.
 */
function MateMarker({ pick, color, map, hover }: { pick: MatePick; color: string; map?: (p: Vec3) => Vec3; hover?: boolean }) {
  const geom = useMemo(() => {
    const m = map ?? ((p: Vec3) => p);
    const n = new Vector3(...m(add(pick.point, pick.normal))).sub(new Vector3(...m(pick.point))).normalize();
    const lift = (p: Vec3, by = 0.6): [number, number, number] => {
      const q = new Vector3(...m(p)).addScaledVector(n, by);
      return [q.x, q.y, q.z];
    };
    const q = pick.quad.map((p) => lift(p));
    const flat = new Float32Array([...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]]);
    // arrow out of the face: sized to the face, within sensible limits
    const size = Math.min(new Vector3(...q[0]).distanceTo(new Vector3(...q[1])), new Vector3(...q[1]).distanceTo(new Vector3(...q[2])));
    const len = Math.max(40, Math.min(120, size * 1.5));
    const base = pick.kind === 'face' ? pick.faceCenter : pick.point;
    const from = lift(base);
    const tip = lift(base, len);
    const coneAt = lift(base, len - 9);
    const coneQ = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), n).toArray() as [number, number, number, number];
    return { q, flat, outline: [...q, q[0]], dot: lift(pick.point), from, tip, coneAt, coneQ };
  }, [pick, map]);
  const fill = hover ? 0.35 : 0.8;
  return (
    <group>
      {pick.kind === 'face' && (
        <>
          <mesh renderOrder={20}>
            <bufferGeometry>
              <bufferAttribute attach="attributes-position" args={[geom.flat, 3]} />
            </bufferGeometry>
            <meshBasicMaterial color={color} transparent opacity={fill} side={2} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
          </mesh>
          <mesh renderOrder={19}>
            <bufferGeometry>
              <bufferAttribute attach="attributes-position" args={[geom.flat, 3]} />
            </bufferGeometry>
            <meshBasicMaterial color={color} transparent opacity={0.15} side={2} depthTest={false} depthWrite={false} />
          </mesh>
        </>
      )}
      <Line points={geom.outline} color={color} lineWidth={hover ? 2 : 4} depthTest={false} renderOrder={21} />
      {!hover && (
        <>
          <Line points={[geom.from, geom.coneAt]} color={color} lineWidth={3} depthTest={false} renderOrder={21} />
          <mesh position={geom.coneAt} quaternion={geom.coneQ} renderOrder={22}>
            <coneGeometry args={[7, 18, 16]} />
            <meshBasicMaterial color={color} depthTest={false} />
          </mesh>
        </>
      )}
      <mesh position={geom.dot} renderOrder={22}>
        <sphereGeometry args={[pick.kind === 'point' ? 10 : 5, 16, 12]} />
        <meshBasicMaterial color={color} depthTest={false} />
      </mesh>
    </group>
  );
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function FastenerMesh({ f, focus }: { f: RenderFastener; focus?: boolean }) {
  const { start, end, diameter, kind } = f.fastener;
  const { position, quaternion, length } = useMemo(() => {
    const s = new Vector3(...start).applyMatrix4(f.world);
    const e = new Vector3(...end).applyMatrix4(f.world);
    const dir = e.clone().sub(s);
    const length = dir.length();
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
    return { position: s.clone().add(e).multiplyScalar(0.5), quaternion: q, length };
  }, [start, end, f.world]);
  const metal = kind !== 'dowel';
  return (
    <group position={position} quaternion={quaternion}>
      <mesh renderOrder={2}>
        <cylinderGeometry args={[diameter / 2, diameter / 2, length, 12]} />
        <meshBasicMaterial color={f.clash ? '#DC2626' : metal ? '#6B6760' : '#D9BF92'} />
      </mesh>
      {focus && !f.clash && (
        // belongs to the joint hovered in the joints list: drawn through the wood
        <mesh renderOrder={12}>
          <cylinderGeometry args={[diameter / 2 + 0.6, diameter / 2 + 0.6, length, 12]} />
          <meshBasicMaterial color={VIEW.ink} transparent opacity={0.7} depthTest={false} depthWrite={false} />
        </mesh>
      )}
      {f.clash && (
        // hits another fastener: red, and visible through the wood
        <mesh renderOrder={12}>
          <cylinderGeometry args={[diameter / 2 + 0.6, diameter / 2 + 0.6, length, 12]} />
          <meshBasicMaterial color="#DC2626" transparent opacity={0.55} depthTest={false} depthWrite={false} />
        </mesh>
      )}
      {metal && (
        // design: ink dot with a white ring
        <group position={[0, -length / 2 - 0.4, 0]}>
          <mesh>
            <cylinderGeometry args={[diameter * 1.45, diameter * 1.45, 0.5, 20]} />
            <meshBasicMaterial color="#FFFFFF" />
          </mesh>
          <mesh position={[0, -0.1, 0]}>
            <cylinderGeometry args={[diameter, diameter, 0.6, 20]} />
            <meshBasicMaterial color={VIEW.ink} />
          </mesh>
        </group>
      )}
    </group>
  );
}

/** Snap target: blue face fill + dashed landing guide (design: Foundations). */
function GuideMesh({ guide, moving }: { guide: SnapGuide; moving: Box3 }) {
  const a = guide.axis;
  const boxes = guide.target && guide.kind !== 'floor' ? [moving, guide.target] : [moving];
  const pad = guide.kind === 'floor' ? 20 : 6;
  const min = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i])) - pad);
  const max = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i])) + pad);
  min[a] = max[a] = guide.value;
  const [u, v] = [0, 1, 2].filter((i) => i !== a);
  const corner = (cu: number, cv: number): [number, number, number] => {
    const p = [0, 0, 0];
    p[a] = guide.value;
    p[u] = cu;
    p[v] = cv;
    return p as [number, number, number];
  };
  const pts = [corner(min[u], min[v]), corner(max[u], min[v]), corner(max[u], max[v]), corner(min[u], max[v]), corner(min[u], min[v])];
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  size[a] = 0.5;
  const center: [number, number, number] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  return (
    <group>
      <mesh position={center} renderOrder={5}>
        <boxGeometry args={size as [number, number, number]} />
        <meshBasicMaterial color={VIEW.assistFill} transparent opacity={0.45} depthWrite={false} depthTest={false} />
      </mesh>
      <Line points={pts} color={VIEW.assist} lineWidth={2} dashed dashSize={12} gapSize={8} depthTest={false} renderOrder={6} />
    </group>
  );
}

function InteractionBinder({ controls }: { controls: React.RefObject<OrbitControlsImpl | null> }) {
  const { camera, gl, scene } = useThree();
  useEffect(() => {
    setInteractionEnv({ camera, dom: gl.domElement, controls: controls.current, scene });
    // dev-only handle for automated verification (move the camera from scripts)
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__woodzeView = { camera, controls: controls.current, scene };
    return () => setInteractionEnv(null);
    // setInteractionEnv in deps: a hot reload of interaction.ts gives a fresh module
    // (env = null) and this effect must bind it again (dev only; stable in prod)
  }, [camera, gl, scene, controls, setInteractionEnv]);
  return null;
}

/** Direction from the target to the camera for each view (tiny offsets keep straight-down views off the pole). */
const VIEW_DIRS: Record<ViewDir, Vector3> = {
  iso: new Vector3(1, 0.75, 1.15),
  front: new Vector3(0, 0.0001, 1),
  back: new Vector3(0, 0.0001, -1),
  right: new Vector3(1, 0.0001, 0),
  left: new Vector3(-1, 0.0001, 0),
  top: new Vector3(0, 1, 0.0001),
  bottom: new Vector3(0, -1, 0.0001),
};

const isOrtho = (c: Camera): c is OrthographicCamera => (c as OrthographicCamera).isOrthographicCamera === true;

/** orbit target to restore on the controls rebuilt after a camera swap */
let pendingTarget: Vector3 | null = null;

/**
 * Perspective / orthographic (toolbar toggle). R3F holds one default camera;
 * switching swaps it for the other kind, keeping the view: same direction and
 * target, and the same visible height at the target (perspective distance ↔
 * orthographic zoom). The orbit controls are rebuilt for the new camera, so
 * the target is handed over through `pendingTarget`.
 */
function CameraSwitch({ controls }: { controls: React.RefObject<OrbitControlsImpl | null> }) {
  const projection = useStore((s) => s.projection);
  const { camera, set, size } = useThree();
  const cams = useRef<{ persp: PerspectiveCamera; ortho: OrthographicCamera } | null>(null);
  useLayoutEffect(() => {
    cams.current ??= { persp: camera as PerspectiveCamera, ortho: new OrthographicCamera(-1, 1, 1, -1, -200000, 200000) };
    const { persp } = cams.current;
    const next = projection === 'orthographic' ? cams.current.ortho : persp;
    if (camera === next) return;
    const target = controls.current?.target.clone() ?? new Vector3();
    const dir = camera.position.clone().sub(target);
    const dist = Math.max(dir.length(), 1);
    dir.normalize();
    const halfTan = Math.tan((persp.fov * Math.PI) / 360);
    if (isOrtho(next)) {
      const visibleH = 2 * dist * halfTan;
      next.left = -size.width / 2;
      next.right = size.width / 2;
      next.top = size.height / 2;
      next.bottom = -size.height / 2;
      next.zoom = size.height / visibleH;
      next.position.copy(camera.position);
    } else {
      const visibleH = size.height / (camera as OrthographicCamera).zoom;
      next.aspect = size.width / size.height;
      next.position.copy(target.clone().add(dir.multiplyScalar(visibleH / (2 * halfTan))));
    }
    next.up.copy(camera.up);
    next.lookAt(target);
    next.updateProjectionMatrix();
    pendingTarget = target;
    set({ camera: next });
  }, [projection, camera, set, size, controls]);
  return null;
}

/** Frames the camera on the scene on load, "fit", or a view change. */
function CameraRig({ controls, leaves }: { controls: React.RefObject<OrbitControlsImpl | null>; leaves: RenderLeaf[] }) {
  const frameRequest = useStore((s) => s.frameRequest);
  const view = useStore((s) => s.view);
  const { camera, size } = useThree();
  const latest = useRef({ leaves, size, camera });
  useEffect(() => {
    latest.current = { leaves, size, camera };
  });
  useEffect(() => {
    const { leaves, size, camera } = latest.current;
    const bb = new TBox3();
    for (const l of leaves) {
      const half = new Vector3(l.def.length / 2, l.def.thickness / 2, l.def.width / 2);
      bb.union(new TBox3(half.clone().negate(), half).applyMatrix4(l.world));
    }
    if (bb.isEmpty()) bb.set(new Vector3(-500, 0, -500), new Vector3(500, 300, 500));
    const center = bb.getCenter(new Vector3());
    const radius = Math.max(bb.getSize(new Vector3()).length() / 2, 300);
    const dir = VIEW_DIRS[view].clone().normalize();
    if (isOrtho(camera)) {
      camera.zoom = Math.min(size.width, size.height) / (2 * radius * 1.05);
      camera.position.copy(center.clone().add(dir.multiplyScalar(radius * 4)));
      camera.updateProjectionMatrix();
    } else {
      const cam = camera as PerspectiveCamera;
      const vfov = ((cam.fov ?? 45) * Math.PI) / 180;
      const aspect = size.height ? size.width / size.height : 1;
      const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
      const dist = (radius / Math.sin(Math.min(vfov, hfov) / 2)) * 1.05;
      camera.position.copy(center.clone().add(dir.multiplyScalar(dist)));
    }
    camera.lookAt(center);
    const c = controls.current;
    if (c) {
      c.target.copy(center);
      c.update();
    }
  }, [frameRequest, view, controls]);
  return null;
}

/** Applies the orbit target carried over a camera swap once the new controls exist. */
function TargetHandover({ controls }: { controls: React.RefObject<OrbitControlsImpl | null> }) {
  const camera = useThree((s) => s.camera);
  useFrame(() => {
    const c = controls.current;
    if (!pendingTarget || !c || c.object !== camera) return;
    c.target.copy(pendingTarget);
    c.update();
    pendingTarget = null;
  });
  return null;
}

function Scene() {
  const project = useStore((s) => s.project);
  const contextPath = useStore((s) => s.contextPath);
  const drag = useStore((s) => s.drag);
  const selection = useStore((s) => s.selection);
  const xray = useStore((s) => s.xray);
  const join = useStore((s) => s.join);
  const mate = useStore((s) => s.mate);
  const mateHover = useStore((s) => s.mateHover);
  const hoverJointId = useStore((s) => s.hoverJoint);
  const controls = useRef<OrbitControlsImpl | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const mateOut = useMemo(
    () => mateOutcome(project, resolveContext(project, contextPath).assemblyId, mate),
    [project, contextPath, mate],
  );
  const rotateDrag = useStore((s) => s.rotateDrag);
  const renderProject = useMemo(() => {
    if (rotateDrag) {
      // live preview of a rotate-handle drag
      const asmId = resolveContext(project, contextPath).assemblyId;
      return rotateInstancesAbout(project, asmId, rotateDrag.ids, rotateDrag.axis, (rotateDrag.angle * Math.PI) / 180, rotateDrag.center);
    }
    if (mateOut) return mateOut.project; // live preview of the mate
    if (!join) return project;
    try {
      return applyJoinRequest(project, resolveContext(project, contextPath).assemblyId, join);
    } catch {
      return project;
    }
  }, [project, join, contextPath, mateOut, rotateDrag]);

  const data = useMemo(() => buildSceneData(renderProject, contextPath, drag), [renderProject, contextPath, drag]);
  const ctxMatrix = useMemo(() => resolveContext(project, contextPath).matrix, [project, contextPath]);
  const selSet = useMemo(() => new Set(selection), [selection]);
  // parts joined to the selection (they move with it), outlined lightly
  const groupSet = useMemo(
    () => new Set(selection.length ? jointGroup(project, resolveContext(project, contextPath).assemblyId, selection) : []),
    [project, contextPath, selection],
  );
  const ctxPrefix = contextPath.join('/');
  // parts passing through each other without a joint, at every level
  const overlapKeys = useMemo(
    () => new Set(findOverlapsDeep(renderProject, renderProject.rootId).flatMap((o) => [o.a.join('/'), o.b.join('/')])),
    [renderProject],
  );
  // joint hovered in the joints list (not while joining / mating)
  // (with the joints made together with it)
  const hoverJoints = useMemo(() => {
    if (!hoverJointId || join || mate) return [];
    return linkedJoints(getAssembly(project, resolveContext(project, contextPath).assemblyId), hoverJointId);
  }, [hoverJointId, join, mate, project, contextPath]);
  const hoverJoint = hoverJoints.length > 0;
  const hoverIds = new Set(hoverJoints.map((j) => j.id));
  // parts of the join being set up (every pair) or of the hovered joint
  const pairs: { a: PartRef; b: PartRef }[] = join ? [join, ...(join.also ?? [])] : hoverJoints;
  const keyOf = (r: PartRef) => [...contextPath, ...r.path].join('/');
  const aKeys = new Set(pairs.map((p) => keyOf(p.a)));
  const bKeys = new Set(pairs.map((p) => keyOf(p.b)));

  return (
    <>
      <color attach="background" args={[VIEW.viewport]} />
      <InteractionBinder controls={controls} />
      <CameraSwitch controls={controls} />
      <CameraRig controls={controls} leaves={data.leaves} />
      <TargetHandover controls={controls} />
      <RotateGizmo />
      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} />
      <Grid
        infiniteGrid
        cellSize={100}
        sectionSize={1000}
        cellColor="#D6CFC3"
        sectionColor="#BDB3A3"
        cellThickness={0.7}
        sectionThickness={1.1}
        fadeDistance={14000}
        fadeStrength={1.6}
        position={[0, -0.5, 0]}
      />
      {data.leaves.map((leaf) => {
        const inContext = !ctxPrefix || leaf.key.startsWith(ctxPrefix + '/');
        const emphasis: Emphasis = mate
          ? leaf.target === mate.picks[0]?.target
            ? 'a'
            : leaf.target === mate.picks[1]?.target
              ? 'b'
              : leaf.target !== null && leaf.target === hover
                ? 'hover'
                : 'idle'
          : aKeys.has(leaf.key)
            ? 'a'
            : bKeys.has(leaf.key)
              ? 'b'
              : !join && leaf.target !== null && selSet.has(leaf.target)
                ? 'selected'
                : !join && leaf.target !== null && groupSet.has(leaf.target)
                  ? 'group'
                : !join && leaf.target !== null && leaf.target === hover && !drag
                  ? 'hover'
                  : 'idle';
        // while a joint is hovered in the list, see through everything else
        const seeThrough = xray || (hoverJoint && !aKeys.has(leaf.key) && !bKeys.has(leaf.key));
        return <PartMesh key={leaf.key} leaf={leaf} emphasis={emphasis} dimmed={!inContext} xray={seeThrough} onHover={setHover} faintTint={!!mate} overlapping={!drag && overlapKeys.has(leaf.key)} />;
      })}
      {data.fasteners.map((f) => (
        <FastenerMesh key={f.key} f={f} focus={hoverIds.has(f.jointId) && f.key.startsWith(`${ctxPrefix}:`)} />
      ))}
      {data.clashes.map((c, i) => (
        // where two fasteners meet (world coordinates)
        <mesh key={`clash-${i}`} position={c.point} renderOrder={13}>
          <sphereGeometry args={[6, 16, 12]} />
          <meshBasicMaterial color="#DC2626" transparent opacity={0.85} depthTest={false} depthWrite={false} />
        </mesh>
      ))}
      {mate && (
        <group matrixAutoUpdate={false} matrix={ctxMatrix}>
          {mate.picks.map((p, i) => (
            <MateMarker key={i} pick={p} color={i === 0 ? VIEW.act : VIEW.assist} map={i === 0 ? mateOut?.result.map : undefined} />
          ))}
          {mateHover && mate.picks.length < 2 && (
            <MateMarker hover pick={mateHover} color={mate.picks.length === 0 ? VIEW.act : VIEW.assist} />
          )}
        </group>
      )}
      {drag?.lock && (
        // Shift-drag axis lock: a long line along the locked axis through the start
        <group matrixAutoUpdate={false} matrix={ctxMatrix}>
          <Line
            points={[-1, 1].map((k) => {
              const p = [...drag.lock!.through] as [number, number, number];
              p[drag.lock!.axis] += k * 20000;
              p[1] += 0.5;
              return p;
            })}
            color={drag.lock.axis === 0 ? '#C2410C' : '#1D4ED8'}
            lineWidth={2}
            dashed
            dashSize={30}
            gapSize={15}
            depthTest={false}
            renderOrder={7}
          />
        </group>
      )}
      {drag?.movingBox && (
        <group matrixAutoUpdate={false} matrix={ctxMatrix}>
          {drag.guides
            .filter((g) => g.kind !== 'grid')
            .map((g, i) => (
              <GuideMesh key={i} guide={g} moving={drag.movingBox!} />
            ))}
        </group>
      )}
    </>
  );
}

/** a marquee just ended: the click that follows must not clear the selection */
let marqueeEndedAt = 0;

/**
 * Box selection (§5c): Shift + drag on empty space, or (touch-friendly) hold
 * still on empty space for a moment, then drag. Shift starts in the capture
 * phase so neither the orbit controls nor the part handlers see the gesture;
 * a long press takes over from the orbit controls once it fires.
 */
function useMarquee() {
  const [rect, setRect] = useState<{ ax: number; ay: number; bx: number; by: number } | null>(null);
  const onPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = useStore.getState();
    if (e.button !== 0 || !e.isPrimary || st.join || st.mate || st.screen !== 'editor') return;
    if (rotateGizmoPointerDown(e.nativeEvent)) {
      e.stopPropagation(); // a rotate ring took the press
      return;
    }
    if (partAt(e.clientX, e.clientY)) return; // dragging a part, as usual
    const env = getInteractionEnv();
    if (!env) return;
    const box = env.dom.getBoundingClientRect();
    const ax = e.clientX - box.left;
    const ay = e.clientY - box.top;
    const pointerId = e.pointerId;
    let cur = { ax, ay, bx: ax, by: ay };
    let active = e.shiftKey;
    if (active) e.stopPropagation();
    const timer = active
      ? undefined
      : setTimeout(() => {
          // held still: stop orbiting, box-select instead
          active = true;
          if (env.controls) env.controls.enabled = false;
          navigator.vibrate?.(15);
          setRect({ ...cur });
        }, LONG_PRESS_MS);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cur = { ax, ay, bx: ev.clientX - box.left, by: ev.clientY - box.top };
      if (!active) {
        if (Math.hypot(cur.bx - ax, cur.by - ay) >= 6) finish(); // an orbit: not ours
        return;
      }
      if (Math.hypot(cur.bx - ax, cur.by - ay) >= 6) setRect(cur);
    };
    const finish = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancelled);
      window.removeEventListener('pointerdown', second, true);
      if (env.controls) env.controls.enabled = true;
      setRect(null);
    };
    const end = (ev: PointerEvent, cancel: boolean) => {
      if (ev.pointerId !== pointerId) return;
      const was = active;
      finish();
      if (!was) return;
      marqueeEndedAt = performance.now();
      if (cancel || Math.hypot(cur.bx - ax, cur.by - ay) < 6) return;
      const s = useStore.getState();
      const leaves = buildSceneData(s.project, s.contextPath, null).leaves;
      const items = projectLeaves(leaves, env.camera, box.width, box.height);
      const ids = pickInRect(items, normRect(cur.ax, cur.ay, cur.bx, cur.by), marqueeMode(ax, cur.bx));
      if (ids.length) s.select(ids, 'add');
    };
    const up = (ev: PointerEvent) => end(ev, false);
    const cancelled = (ev: PointerEvent) => end(ev, true);
    // a second finger: pinch / pan, not a box
    const second = (ev: PointerEvent) => ev.pointerId !== pointerId && finish();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancelled);
    window.addEventListener('pointerdown', second, true);
  };
  return { rect, onPointerDownCapture };
}

function MarqueeBox({ rect }: { rect: { ax: number; ay: number; bx: number; by: number } }) {
  const r = normRect(rect.ax, rect.ay, rect.bx, rect.by);
  const mode = marqueeMode(rect.ax, rect.bx);
  return (
    <div
      className={`marquee ${mode}`}
      style={{ left: r.x0, top: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0 }}
      data-testid="marquee"
    >
      <span className="marquee-tag">{mode === 'window' ? 'Fully inside' : 'Touching'}</span>
    </div>
  );
}

export function Viewport() {
  const pointerStart = useRef<[number, number] | null>(null);
  const marquee = useMarquee();
  return (
    <div
      className="viewport"
      // focusable, so the letter shortcuts (R, J, M, N) work while it has
      // focus and nowhere else (ui/Shell.tsx useShortcuts)
      tabIndex={0}
      role="region"
      aria-label="3D view. Right-click a part for its actions. Shortcuts while focused: R rotate, J join, M mate, N new part. Parts are listed in the Scene panel."
      onPointerDownCapture={marquee.onPointerDownCapture}
      onPointerDown={(e) => (pointerStart.current = [e.clientX, e.clientY])}
      onContextMenu={(e) => {
        e.preventDefault();
        // desktop only: on touch a long press box-selects / multi-selects
        if (!window.matchMedia('(pointer: fine)').matches) return;
        const s = pointerStart.current;
        if (s && Math.hypot(e.clientX - s[0], e.clientY - s[1]) > 6) return; // was a right-drag pan
        const st = useStore.getState();
        if (st.join || st.mate || st.makeComponent || st.rotateDrag || st.screen !== 'editor') return;
        const target = partTargetAt(e.clientX, e.clientY);
        if (!target) {
          st.set({ contextMenu: null });
          return;
        }
        if (!st.selection.includes(target)) st.select([target]);
        st.set({ contextMenu: { x: e.clientX, y: e.clientY } });
      }}
      data-testid="viewport"
    >
      <Canvas
        camera={{ position: [1500, 1100, 1700], fov: 40, near: 5, far: 200000 }}
        dpr={[1, 2]}
        flat
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        onPointerMissed={(e) => {
          const s = pointerStart.current;
          if (s && Math.hypot(e.clientX - s[0], e.clientY - s[1]) > 6) return; // was an orbit
          const st = useStore.getState();
          if (performance.now() - marqueeEndedAt < 300) return; // the end of a box select
          if (!st.join && !st.makeComponent) st.select([]);
        }}
      >
        <Scene />
      </Canvas>
      {marquee.rect && <MarqueeBox rect={marquee.rect} />}
    </div>
  );
}
