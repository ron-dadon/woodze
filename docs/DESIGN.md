# Woodler — Technical Design

Browser-only 3D app for designing wood projects: create boards and panels, snap
them together, join them with real woodworking joints, group them into reusable
components, and save / load / export / import projects. No backend.

---

## 1. Tech stack (and why)

| Concern | Choice | Why |
|---|---|---|
| Build / dev server | **Vite** | Fast HMR, zero-config TS/React, static `dist/` output that can be hosted anywhere (GitHub Pages, Netlify, S3). |
| UI | **React 19 + TypeScript** | Mature ecosystem, typed model shared by UI, 3D scene and tests. |
| 3D | **three.js** via **@react-three/fiber** + **@react-three/drei** | Declarative scene graph that re-renders from the same state as the UI. drei gives `OrbitControls` (touch: 1-finger orbit, 2-finger pinch/pan), grid, environment helpers. |
| Joint cut geometry | **three-bvh-csg** | Fast boolean subtraction to show dados, mortises, half-laps as real cuts in the part mesh. |
| State | **zustand** | Tiny, no boilerplate, usable outside React (drag controller, tests). Immutable project snapshots → trivial undo/redo. |
| Local storage | **IndexedDB via Dexie** | localStorage is synchronous and capped ~5 MB; IndexedDB is async, holds hundreds of MB, and stores structured objects. Dexie gives versioned schema migrations. |
| File validation | **zod** | Imported files are untrusted input; zod validates shape and gives readable errors. |
| Tests | **vitest** (+ fake-indexeddb) | Same transform pipeline as Vite; geometry / joint / snapping / model ops are pure functions and unit-tested in Node. |

## 2. Units & coordinate conventions

* **Internal unit: millimetres** everywhere (model, files). Display/input can be
  `mm` or `in` (fractional inches, 1/16" precision). Inputs accept `89`, `3.5in`,
  `3 1/2"`, `3-1/2in`, `9cm`.
* **World**: three.js right-handed, **Y is up**, ground plane is `y = 0`.
* **Part local frame**: a part is a box centred on its origin.
  `x = length`, `y = thickness`, `z = width`. So a freshly created board lies flat
  on the floor with its length along X.

## 3. Data model (everything is a component)

```
Project
 ├─ definitions: Record<id, Definition>
 │    ├─ PartDef      { kind:'part', name, length, width, thickness, material, partType:'board'|'panel' }
 │    └─ AssemblyDef  { kind:'assembly', name, children: Instance[], joints: Joint[], isComponent }
 └─ rootId → AssemblyDef (the scene)

Instance { id, defId, name?, position:[x,y,z], rotation:[x,y,z,w] }   // placed copy of a definition inside a parent assembly
Joint    { id, type, a: PartRef, b: PartRef, params }                  // lives in the assembly that contains both parts
PartRef  { path: instanceId[] }                                        // path from the owning assembly down to a leaf part instance
```

* A **part is a definition**, a **component is an assembly definition**; both
  are placed into a parent with an **Instance**. So a lone board on the scene is
  "an instance of a part definition" — the same mechanism as a component.
  Reusable components = several instances pointing at the same `AssemblyDef`;
  editing the definition updates all of them.
* **Joints reference leaf parts by instance path** relative to the assembly
  that owns the joint. Because components expose their leaf parts' faces, two
  components can be joined: the joint lives in the common parent and its paths
  descend into each component.
* **Make component** (selected instances → new `AssemblyDef`):
  1. New def's origin = bottom-centre of the selection's bounding box.
  2. Selected instances move into the new def with transforms re-based to it.
  3. Joints whose both ends are inside the selection move into the new def
     (first path element is still the child instance id, so paths are unchanged).
  4. Joints with exactly one end inside get that end's path prefixed with the
     new instance id.
  5. The selection is replaced by one instance of the new def.
* **Explode** is the inverse (children re-parented with composed transforms,
  joints moved up and re-prefixed). Only that instance is exploded; the
  definition stays in the library if other instances use it.
* **Edit component**: entering a component instance makes it the *edit
  context*; selection, dragging and joining operate on its children, everything
  else is dimmed. Changes go to the shared definition.

## 4. Geometry pipeline

`flattenLeaves(project, contextPath)` walks instances and composes transforms
producing `LeafBox { refPath, defId, size:[x,y,z], matrix (world), topInstanceId }`.

All joint and contact math is done **in part A's local frame**. B's box is
transformed into A's frame; if the relative rotation is a 90°-multiple (an
axis permutation, tolerance 1e-3), B becomes an axis-aligned box there and all
math is AABB math. Free (non-90°) relative rotations can be placed but cannot be
joined — the join dialog explains why.

### Contacts
For boxes A, B (B as AABB in A frame) a **face contact** exists on axis *k* when
`|B.min[k] − A.max[k]| < ε` (or the mirror) and the two other axes overlap by
more than ε. Result: `{ axis, sign, rect (the shared rectangle), normal }`.
A **volume overlap** (positive intersection on all axes) is also reported — it
enables half-lap on crossing boards.

## 5. Snapping (drag)

* Pointer down on a part → drag of its **top-level instance in the current
  context**. Drag plane = plane through the grab point whose normal is the
  grabbed face's world normal: grab the top face to slide on the floor, grab a
  side face to move up/down along that side. Touch-friendly: no gizmo required.
* Every frame, candidate translation is snapped **per world axis inside the drag
  plane** against all other leaf boxes' world AABBs (+ the floor):
  priority 1 face-to-face (`b.min = o.max`, `b.max = o.min`), priority 2 flush
  edges (`min=min`, `max=max`), priority 3 centres. Face snaps only count when the
  boxes overlap (± threshold) on the other two axes. Threshold is screen-space
  (~14 px converted to world units at the grab distance), so it feels the same
  at any zoom. Shown as highlighted snap guides.
* Snapping can be turned off (toolbar magnet toggle) and a grid step (default
  10 mm) is applied when no snap is found.
* Rotation: big ±90° buttons around X/Y/Z, plus numeric fields.

## 6. Joints

Catalog (`model/joints.ts`). Each joint type declares: label, family,
applicability check, default params from the contact geometry, param schema
(for an auto-generated form), and `computeFeatures()`:

```
JointFeatures {
  cutsA / cutsB:   Box[]        // subtractive boxes in that part's local frame (CSG)
  addsA / addsB:   Box[]        // additive boxes (tenons, dado-inserted ends) in local frame
  fasteners:       Fastener[]   // cylinders in the owning assembly frame (screws, nails, dowels)
  moveB?:          Vec3         // one-time translation applied when the joint is created (half lap)
}
```

| Type | Family | Applies when | Defaults | Geometry |
|---|---|---|---|---|
| Butt + glue | fastener | any face contact | — | none (glue line) |
| Screws | fastener | face contact | count = clamp(round(len/150)+1, 2, 8), inset 25 mm, length = next standard ≥ tA + ⅔·tB, Ø4 mm | cylinders through A into B, evenly spaced along the contact's long axis; optional manual offsets |
| Nails | fastener | face contact | like screws, Ø2.8, spacing 100 | thin cylinders |
| Pocket screws | fastener | B's contact face is an end/edge | 2 per joint, 32 mm | angled cylinders (15°) from B into A |
| Dowels | fastener | face contact | Ø8 × 40, 2+ | cylinders half in each part |
| Dado / Groove / Rabbet | housing | contact, B's footprint inside A's face | depth = ⅓ of A's thickness along the normal | A: cut = footprint × depth; B: add = same box (B gets longer by depth — reported in cut list) |
| Mortise & tenon | housing | B's contact face is its end face | tenon thickness = ⅓ B, shoulders 6–10 mm, length = ⅔ A depth | A: mortise cut; B: tenon add |
| Half lap | lap | boards stacked face-to-face *or* crossing (volume overlap) | depth = ½ | stacked: B moves into A by min(tA,tB); intersection split at mid-plane: A loses the +n half, B the −n half |

The groove vs dado vs rabbet label is chosen automatically from geometry (along
A's grain = groove, across = dado, at A's edge = rabbet) but the user can pick
any housing variant.

Joints are re-evaluated every render from the **current** part positions, so if
a part is moved away, the joint is flagged **broken** (red in the joint list)
instead of drawing wrong geometry.

## 7. State & undo

`useStore` (zustand) holds `project`, `selection`, `contextPath`, UI flags and
`history: { past: Project[], future: Project[] }`. Every mutation goes through
`commit(nextProject)` which pushes the previous immutable snapshot (cap 100).
Drag updates use a transient `dragOverride` (no history spam) and commit once on
pointer-up.

## 8. Persistence

* **IndexedDB (Dexie)** database `woodler`, tables:
  * `projects` — `{ id, name, updatedAt, data: Project }`
  * `meta` — `{ key, value }` (last opened project id)
* Autosave: debounced 800 ms after each commit; title shows "Saved / Saving…".
* Reusable components live inside each project. "Import component from file"
  is achieved through project import + copy (future: a global library table).

## 9. File format

`*.woodler.json` — plain JSON, human readable, diff-able in git:

```json
{
  "format": "woodler-project",
  "version": 1,
  "exportedAt": "2026-11-30T12:00:00.000Z",
  "app": "woodler 0.1.0",
  "project": { "...": "Project object as in §3" }
}
```

Import: parse → zod schema → version migration hook → referential integrity
check (all `defId`s exist, no cycles, root exists) → new project id (never
overwrite silently).

## 10. UI layout (tablet-first)

* Top bar: project name, undo/redo, save state, project menu (new / open /
  import / export), unit toggle.
* Left: **Add** (lumber & sheet presets + custom), **Components** library,
  **Outliner** (scene tree).
* Centre: 3D viewport. Floating action bar above the selection: rotate, duplicate,
  delete, Join (when exactly two selected), Make component, Edit/Explode.
* Right: **Properties** (dims, position, rotation, joints of the selection),
  **Cut list** tab.
* Panels collapse into drawers below 900 px width. Touch targets ≥ 44 px.
  Multi-select toggle button (touch has no Shift key).

## 11. Folder structure

```
src/
  model/        pure TS: types, math, presets, units, project ops, geometry, contacts, joints, snapping, cutlist, file format
  store/        zustand store + history
  persistence/  Dexie db + autosave
  viewport/     R3F canvas, part meshes (CSG), joint visuals, drag & snap
  ui/           panels & dialogs
docs/           this design, plan, progress log
```
