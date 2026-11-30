import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { GizmoHelper, Line, GizmoViewport, Grid, OrbitControls } from '@react-three/drei';
import { Box3 as TBox3, Color, Quaternion, Vector3, type PerspectiveCamera } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useStore } from '../store/useStore';
import { buildSceneData, type RenderFastener, type RenderLeaf } from './sceneData';
import { partGeometry } from './partGeometry';
import { onPartPointerDown, setInteractionEnv } from './interaction';
import { MATERIALS } from '../model/presets';
import { applyJoinRequest } from '../ui/joinLogic';
import { resolveContext } from '../model/geometry';
import type { SnapGuide } from '../model/snapping';
import type { Box3 } from '../model/types';

const SELECT_COLOR = new Color('#2f7cf6');
const A_COLOR = new Color('#2f7cf6');
const B_COLOR = new Color('#f08c00');

function PartMesh({
  leaf,
  selected,
  dimmed,
  xray,
  highlight,
}: {
  leaf: RenderLeaf;
  selected: boolean;
  dimmed: boolean;
  xray: boolean;
  highlight: Color | null;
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
  const mat = MATERIALS[def.material] ?? MATERIALS.pine;
  const { pos, quat } = useMemo(() => {
    const p = new Vector3();
    const q = new Quaternion();
    leaf.world.decompose(p, q, new Vector3());
    return { pos: p.toArray(), quat: q.toArray() as [number, number, number, number] };
  }, [leaf.world]);
  const tint = highlight ?? (selected ? SELECT_COLOR : null);
  const transparent = xray || dimmed;
  return (
    <mesh
      geometry={geometry.mesh}
      position={pos}
      quaternion={quat}
      onPointerDown={(e) => onPartPointerDown(e, leaf.target)}
      userData={{ key: leaf.key, target: leaf.target }}
    >
      <meshStandardMaterial
        key={transparent ? 'transparent' : 'opaque'}
        color={tint ? new Color(mat.color).lerp(tint, 0.3) : mat.color}
        emissive={tint ?? '#000000'}
        emissiveIntensity={tint ? 0.12 : 0}
        roughness={0.75}
        metalness={0}
        transparent={transparent}
        opacity={dimmed ? 0.18 : xray ? 0.35 : 1}
        depthWrite={!transparent}
        polygonOffset
        polygonOffsetFactor={1}
        polygonOffsetUnits={1}
      />
      {edgePoints.length > 0 && (
        <Line
          points={edgePoints}
          segments
          lineWidth={tint ? 1.6 : 1.1}
          color={tint ? tint : dimmed ? '#9a9a9a' : '#5b4630'}
          transparent={dimmed}
          opacity={dimmed ? 0.4 : 1}
          raycast={() => null}
        />
      )}
    </mesh>
  );
}

const FASTENER_COLORS = { screw: '#7d848e', nail: '#5f646b', pocket: '#7d848e', dowel: '#d8b47a' } as const;

function FastenerMesh({ f }: { f: RenderFastener }) {
  const { start, end, diameter, kind } = f.fastener;
  const { position, quaternion, length } = useMemo(() => {
    const s = new Vector3(...start).applyMatrix4(f.world);
    const e = new Vector3(...end).applyMatrix4(f.world);
    const dir = e.clone().sub(s);
    const length = dir.length();
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize());
    return { position: s.clone().add(e).multiplyScalar(0.5), quaternion: q, length };
  }, [start, end, f.world]);
  const head = kind === 'screw' || kind === 'pocket' || kind === 'nail';
  return (
    <group position={position} quaternion={quaternion}>
      <mesh renderOrder={2}>
        <cylinderGeometry args={[diameter / 2, diameter / 2, length, 12]} />
        <meshStandardMaterial color={FASTENER_COLORS[kind]} metalness={kind === 'dowel' ? 0 : 0.6} roughness={0.4} />
      </mesh>
      {head && (
        <mesh position={[0, -length / 2 - 0.4, 0]}>
          <cylinderGeometry args={[diameter * 1.0, diameter * 1.0, 0.8, 16]} />
          <meshStandardMaterial color={FASTENER_COLORS[kind]} metalness={0.6} roughness={0.35} />
        </mesh>
      )}
    </group>
  );
}

const GUIDE_COLORS: Record<SnapGuide['kind'], string> = {
  face: '#e8590c',
  floor: '#2b8a3e',
  edge: '#1971c2',
  center: '#9c36b5',
  grid: '#868e96',
};

/** Thin rectangle on the snapped plane covering the moving box and its target. */
function GuideMesh({ guide, moving }: { guide: SnapGuide; moving: Box3 }) {
  const boxes = guide.target ? [moving, guide.target] : [moving];
  const a = guide.axis;
  const min = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i])) - 20);
  const max = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i])) + 20);
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  size[a] = 0.6;
  const center = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  center[a] = guide.value;
  if (guide.kind === 'floor') {
    // a footprint on the floor only
    size[0] = moving.max[0] - moving.min[0] + 40;
    size[2] = moving.max[2] - moving.min[2] + 40;
    center[0] = (moving.min[0] + moving.max[0]) / 2;
    center[2] = (moving.min[2] + moving.max[2]) / 2;
  }
  return (
    <mesh position={center as [number, number, number]}>
      <boxGeometry args={size as [number, number, number]} />
      <meshBasicMaterial color={GUIDE_COLORS[guide.kind]} transparent opacity={0.28} depthWrite={false} />
    </mesh>
  );
}

function InteractionBinder({ controls }: { controls: React.RefObject<OrbitControlsImpl | null> }) {
  const { camera, gl } = useThree();
  useEffect(() => {
    setInteractionEnv({ camera, dom: gl.domElement, controls: controls.current });
    // dev-only handle for automated verification (move the camera from scripts)
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__woodlerView = { camera, controls: controls.current };
    return () => setInteractionEnv(null);
  }, [camera, gl, controls]);
  return null;
}

/** Frames the camera on the scene when a project is loaded / user taps "frame". */
function CameraRig({ controls, leaves }: { controls: React.RefObject<OrbitControlsImpl | null>; leaves: RenderLeaf[] }) {
  const frameRequest = useStore((s) => s.frameRequest);
  const { camera, size } = useThree();
  const aspectRef = useRef(1);
  aspectRef.current = size.height ? size.width / size.height : 1;
  const leavesRef = useRef(leaves);
  leavesRef.current = leaves;
  useEffect(() => {
    const bb = new TBox3();
    for (const l of leavesRef.current) {
      const half = new Vector3(l.def.length / 2, l.def.thickness / 2, l.def.width / 2);
      const b = new TBox3(half.clone().negate(), half).applyMatrix4(l.world);
      bb.union(b);
    }
    if (bb.isEmpty()) bb.set(new Vector3(-500, 0, -500), new Vector3(500, 300, 500));
    const center = bb.getCenter(new Vector3());
    const radius = Math.max(bb.getSize(new Vector3()).length() / 2, 300);
    const dir = new Vector3(1, 0.75, 1.15).normalize();
    const cam = camera as PerspectiveCamera;
    const vfov = ((cam.fov ?? 45) * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspectRef.current);
    const dist = (radius / Math.sin(Math.min(vfov, hfov) / 2)) * 1.05;
    camera.position.copy(center.clone().add(dir.multiplyScalar(dist)));
    camera.lookAt(center);
    if (controls.current) {
      controls.current.target.copy(center);
      controls.current.update();
    }
  }, [frameRequest]);
  return null;
}

function Scene() {
  const project = useStore((s) => s.project);
  const contextPath = useStore((s) => s.contextPath);
  const drag = useStore((s) => s.drag);
  const selection = useStore((s) => s.selection);
  const xray = useStore((s) => s.xray);
  const join = useStore((s) => s.join);
  const controls = useRef<OrbitControlsImpl | null>(null);

  const renderProject = useMemo(() => {
    if (!join) return project;
    try {
      return applyJoinRequest(project, resolveContext(project, contextPath).assemblyId, join);
    } catch {
      return project;
    }
  }, [project, join, contextPath]);

  const data = useMemo(() => buildSceneData(renderProject, contextPath, drag), [renderProject, contextPath, drag]);
  const ctxMatrix = useMemo(() => resolveContext(project, contextPath).matrix, [project, contextPath]);
  const selSet = useMemo(() => new Set(selection), [selection]);
  const ctxPrefix = contextPath.join('/');
  const aKey = join ? [...contextPath, ...join.a.path].join('/') : null;
  const bKey = join ? [...contextPath, ...join.b.path].join('/') : null;

  return (
    <>
      <InteractionBinder controls={controls} />
      <CameraRig controls={controls} leaves={data.leaves} />
      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={Math.PI * 0.495} />
      <hemisphereLight args={['#ffffff', '#b9a88f', 1.1]} />
      <directionalLight position={[3000, 6000, 2500]} intensity={1.6} />
      <directionalLight position={[-3000, 2000, -2000]} intensity={0.5} />
      <Grid
        infiniteGrid
        cellSize={100}
        sectionSize={1000}
        cellColor="#c9c3b8"
        sectionColor="#a39a8a"
        fadeDistance={15000}
        fadeStrength={1.5}
        position={[0, -0.5, 0]}
      />
      {data.leaves.map((leaf) => {
        const inContext = !ctxPrefix || leaf.key.startsWith(ctxPrefix + '/');
        const highlight = leaf.key === aKey ? A_COLOR : leaf.key === bKey ? B_COLOR : null;
        return (
          <PartMesh
            key={leaf.key}
            leaf={leaf}
            selected={!join && leaf.target !== null && selSet.has(leaf.target)}
            dimmed={!inContext}
            xray={xray}
            highlight={highlight}
          />
        );
      })}
      {data.fasteners.map((f) => (
        <FastenerMesh key={f.key} f={f} />
      ))}
      {drag?.movingBox && (
        <group matrixAutoUpdate={false} matrix={ctxMatrix}>
          {drag.guides.map((g, i) => (
            <GuideMesh key={i} guide={g} moving={drag.movingBox!} />
          ))}
        </group>
      )}
      <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
        <GizmoViewport axisColors={['#e03131', '#2f9e44', '#1971c2']} labelColor="white" />
      </GizmoHelper>
    </>
  );
}

export function Viewport() {
  const pointerStart = useRef<[number, number] | null>(null);
  return (
    <div
      className="viewport"
      onPointerDown={(e) => (pointerStart.current = [e.clientX, e.clientY])}
      data-testid="viewport"
    >
      <Canvas
        camera={{ position: [1500, 1100, 1700], fov: 45, near: 5, far: 200000 }}
        dpr={[1, 2]}
        flat
        gl={{ antialias: true, preserveDrawingBuffer: true }}
        onPointerMissed={(e) => {
          const s = pointerStart.current;
          if (s && Math.hypot(e.clientX - s[0], e.clientY - s[1]) > 6) return; // was an orbit
          const st = useStore.getState();
          if (!st.multiSelect && !st.join) st.select([]);
        }}
      >
        <Scene />
      </Canvas>
    </div>
  );
}

