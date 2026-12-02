# Woodze — Technical Design

_Named **Woodler** until Session 17; the app, files and docs now say Woodze._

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
* **Duplicate** (Ctrl+D) of a component adds another instance of the *same*
  definition: edits apply to every copy. (A plain part is copied as a new
  `PartDef`, so duplicated parts are always independent.)
* **Duplicate unique** (Ctrl+Shift+D) and **Make this copy unique** give the
  instance a deep copy of its definition (`copyDefinitionDeep`): the
  component and every component / part inside it get new ids, named
  "Shelf 2", "Shelf 3"… for components. Sharing *inside* the copy is kept
  (a stool's four identical legs stay one leg component in the copy), and
  instance ids are kept so joint paths inside stay valid. Session 10.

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
  context**. Parts **always slide flat on the floor plane** (context X/Z),
  whichever face is grabbed: the drag plane is horizontal through the grab
  point and the height never changes. (Originally the plane followed the
  grabbed face, so grabbing a 2x2 by its side lifted it off the floor — users
  found that impossible to control. Changed in Session 5.)
* **Stacking**: a piece that rests on something (the floor or a part) sits on
  top of the highest part whose footprint contains the centre of its own
  footprint, and drops back to the floor when dragged off (`restingHeight`).
  The grab point follows the cursor on a plane raised by the same amount, so it
  stays under the finger. A piece only partly over another (a rail dragged
  against a board from the side) doesn't climb it — collision stops it face to
  face instead. A piece floated with Lift keeps its height. Session 7.
* **Lift** (toolbar ↕ toggle, or hold Alt / Option while dragging): the drag
  moves the part straight up / down only, on a vertical plane facing the
  camera. Touch-friendly: no gizmo required.
* **Parts are solid while dragging** (`pushOut`): if the snapped position
  would sink into another part, it is pushed back out along a free axis to rest
  face to face, toward the side it came from. Parts the piece already overlaps
  when the drag starts (half laps, a rail just rotated across a board) can be
  overlapped until the drag pulls it clear; after that they are solid too.
  Turning snapping off also turns collision off (free placement).
* Every frame, candidate translation is snapped **per world axis inside the drag
  plane** against all other leaf boxes' world AABBs (+ the floor):
  priority 1 face-to-face (`b.min = o.max`, `b.max = o.min`), priority 2 flush
  edges (`min=min`, `max=max`), priority 3 centres. Threshold is screen-space
  (~14 px converted to world units at the grab distance), so it feels the same
  at any zoom, but capped at 40 % of the moving piece's thinnest side: zoomed
  out, 14 px can exceed a 2x2's whole width and the piece would leap to the far
  side of a board. Shown as highlighted snap guides.
* **Real contact rule**: once every axis has its pick, each face snap is
  checked against the final position — the two boxes must still overlap
  (> 0.5 mm) on both other axes. A face snap that would leave the parts
  touching only along an edge or a corner (or not at all) is dropped, farthest
  first, and that axis falls back to its next candidate (flush edge / centre).
  This covers both the same-box case (two face snaps against one box) and the
  frame case (a rail between two long boards snapping *past* their ends,
  touching each only at a corner). Session 4, after user report.
* Snapping can be turned off (toolbar magnet toggle) and a grid step (default
  10 mm) is applied when no snap is found.
* Rotation: big ±90° buttons around X/Y/Z, plus numeric fields.
* Camera: orbit is unrestricted (no polar limit) so parts can be inspected from
  below. Session 8.

## 5a-bis. Shift-drag axis lock

While dragging on the floor, holding **Shift** locks the move to one context
axis — X or Z, whichever the piece had moved further along when Shift went
down (`dominantFloorAxis`), i.e. the direction the drag started. The other
floor axis is pinned to its start value, and snapping / push-out may only
act along the locked axis. Pressing or releasing Shift takes effect at once
(key listeners re-run the last pointer position); releasing frees the move.
Shown as a long dashed line through the start (orange X, blue Z) and a
"Locked to the X axis" chip. Lift mode already moves on Y only, so Shift
does nothing there. (Shift at pointer-down still also adds the part to the
selection, as before.) Session 12.

## 5a. Joined parts move together

Parts connected by joints (directly or through a chain of joints, at the
current edit level) are one rigid group: `jointGroup` = `connectedInstances`.
Every move uses the group, never a single part:

* drag (and Lift) — the whole group is the dragged set (snapping, solid
  parts and stacking treat it as one piece);
* Rotate 90° — the group turns about its own centre;
* inspector X / Y / Z — the group shifts by the change;
* Mate — the solver's turn + shift is applied rigidly to the whole group; a
  mate between two parts of the same group is refused with a message;
* creating a joint that seats B (mortise depth etc.) moves B's group.

Selecting a joined part outlines its partners lightly (they will move with
it) and the inspector says "Joined to N other pieces". To move a part alone,
delete its joint(s) first. Session 11.

## 5b. Mates (align / manual snap)

SolidWorks-style mates for placing parts exactly, without dragging
(`src/model/mate.ts`, tool: rail **Mate**, shortcut `M`). Session 8.

* **Picks**: tap a face (Faces mode), or the nearest corner / edge midpoint /
  centre of the tapped face (Points mode). Pick 1 is on the part that moves,
  pick 2 on the part that stays (Swap reverses). Picks are stored in
  edit-context coordinates with the face's outward normal, centre and corners.
  Tapping the same part again re-picks; a tap after two picks starts over.
* **Types**: faces → **Touch** (faces meet, facing each other) or **Flush**
  (same plane, same direction); anything with a point → **Meet** (point to
  point, or point into a face's plane). On the second face pick the type is
  chosen for the user: faces already pointing the same way → Flush, facing
  each other → Touch (whichever needs no half turn); the panel can change it.
* **Solve**: if two faces aren't parallel the moving part turns about the
  picked point (shortest rotation; e.g. 90°; a half turn goes about the
  vertical so upright parts stay upright), then slides along the fixed
  face's normal by the plane distance + gap. Sideways it stays put, except:
  "Centre on the face" lines up the face centres, and for **Touch** only, if
  the faces would not overlap at all it slides the shortest way until they do
  (so Touch always touches). Flush never slides: flush faces are usually side
  by side (a leg's outside flush with a rail's end), and sliding them into
  overlap pushed the leg down into the rail.
* **Feedback**: picked faces are drawn as a solid patch (orange = moves, blue
  = stays) with a thick outline and an arrow out of the face; a faint pass
  shows them through other parts. With a mouse, the face / point under the
  pointer is previewed before tapping. Part tints are kept light while mating
  so the faces stand out. A component moves as a whole (picks resolve to the context-level
  instance).
* **Preview / apply**: with two picks, the scene renders the moved project
  live; Apply commits it (one undo step) and keeps the tool open for the next
  mate. Enter applies, Esc clears picks / closes.

## 5c. Box selection (marquee)

`src/viewport/marquee.ts` (pure, tested) + `useMarquee` in `Viewport.tsx`.

* **Start**: Shift + drag on empty space (mouse), or any one-finger / left
  drag on empty space while **Select +** is on (touch: Select + trades
  one-finger orbit for box select; two fingers still pan / zoom, Select turns
  orbit back on). Starting on a part still drags the part. The gesture is
  claimed in the capture phase on the viewport element, so the orbit controls
  and part handlers never see it. Off while joining or mating.
* **Rule** (CAD convention): drag left → right = **window**, a part is picked
  only if fully inside (solid box, "Fully inside"); right → left =
  **crossing**, picked if the box touches it (dashed box, "Touching").
* **Test**: each leaf's 8 corners are projected to screen px; window = every
  corner of every leaf of the target inside; crossing = the target's leaf
  screen bounds overlap the box. A component counts as one target. Parts
  outside the edit context are not pickable. Picks are **added** to the
  selection (tap empty space in Select to clear).

## 5d. Rotate mode (Session 24)

Rotate on the tool rail is a mode (`tool: 'rotate'`; Esc or Select leaves
it). The selection — with everything joined to it, like a drag — gets three
rings (`viewport/RotateGizmo.tsx`) around its bounding-box centre, in the
edit context's axes: X red, Y green, Z blue. Dragging a ring measures the
signed angle swept about that axis on the ring's plane (unwrapped, so more
than 180° keeps counting), previews it live (`rotateDrag` in the store →
`rotateInstancesAbout` on the render copy) with the angle shown, and commits
one undo step on release. Snapping on: the angle catches every 15° and 22.5°
step within 4° (`model/angles.ts`); off: whole degrees. Ring presses are hit
tested in the viewport's capture phase against wide invisible tori, so a part
in front of a ring can't take the press. Joints need square parts: a joint
whose parts end up at an odd angle shows as broken until squared again. R and
the 90° buttons still turn 90° about the vertical / an axis.

## 5e. Multi-select without Select + (Session 24)

The Select + tool is gone. Shift / Ctrl / Cmd-click adds; on touch a **long
press** (450 ms without moving) on a part adds it to the selection as it was
before the press, or removes it; a long press on empty space starts a box
select (the orbit controls are paused for it; a second finger cancels).

## 5f. Touch: only selected parts move

On touch, a finger on a part that isn't selected acts like a finger on empty
space: one finger turns the view, two pinch / pan it. Lifting the finger
without moving selects the part (double tap opens it); a long press still adds
it to the selection. Only a part that was already selected moves with the
finger. The view controls keep listening until that move really starts (the
camera is then put back where it was), so a second finger still pinches the
view instead. Mouse is unchanged: drag any part to move it. Session 25, after
a user report (a model filling the phone screen could not be turned).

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
| Screws | fastener | face contact, and A ≤ 115 mm deep along the joint (longest screw 140 mm − 25 mm bite) | count = clamp(round(len/150)+1, 2, 8), inset 25 mm, length = next standard ≥ tA + ⅔·tB, Ø4 mm | cylinders through A into B, evenly spaced along the contact's long axis; optional manual offsets |
| Nails | fastener | face contact, and A ≤ 80 mm deep (longest nail 100 mm − 20 mm bite) | like screws, Ø2.8, spacing 100 | thin cylinders |
| Pocket screws | fastener | B's contact face is an end/edge | 2 per joint, 32 mm | angled cylinders (15°) from B into A |
| Dowels | fastener | face contact | Ø8 × 40, 2+ | cylinders half in each part |
| Dado / Groove / Rabbet | housing | contact, B's footprint inside A's face | depth = ⅓ of A's thickness along the normal | A: cut = footprint × depth; B: add = same box (B gets longer by depth — reported in cut list) |
| Mortise & tenon | housing | B is a board and meets A with its end face | tenon thickness = ⅓ B, shoulders 6–10 mm, length = ⅔ A depth | A: mortise cut; B: tenon add |
| Half lap | lap | boards stacked face-to-face *or* crossing (volume overlap) | depth = ½ | stacked: B moves into A by min(tA,tB); intersection split at mid-plane: A loses the +n half, B the −n half |

The groove vs dado vs rabbet label is chosen automatically from geometry (along
A's grain = groove, across = dado, at A's edge = rabbet) but the user can pick
any housing variant.

Through-fasteners (screws, nails) go *through* A into B, head on A's outer face,
so A must be shallow enough along the joint to drive through. Two sheets meeting
edge to edge, or boards meeting end to end, fail that rule; the suggested method
is then the first that applies of screws → dowels → pocket screws → glue.

Joints are re-evaluated every render from the **current** part positions, so if
a part is moved away, the joint is flagged **broken** (red in the joint list)
instead of drawing wrong geometry.

### Fastener layout and the edge inset

`spread` / `insetFits` (`model/joints.ts`): fasteners sit `inset` from each
end of the contact and are evenly spaced between. The typed inset is kept
whenever it fits — both ends fit (2·inset ≤ span) **and** neighbours stay at
least 3 diameters apart (`MIN_GAP_DIAMETERS`, the usual anti-split spacing).
Otherwise they split the span evenly (inset = span / 2n) and the Join panel
says why in plain words (`spacingNotes`, one note per direction):

* yellow: the typed inset was replaced, with the cause (doesn't fit, or would
  put them closer than 3 diameters) and the spacing used instead;
* red: even spread as far apart as possible they are closer than 3 diameters
  (e.g. 2 rows of 4 mm screws on a 19 mm edge, 9.5 mm apart), with what to do
  ("Use 1 row", "Use at most 21 nails"). (Before Session 15 the inset was always capped at
span / 2n, so a 100 mm inset on a 270 mm face silently became 45 mm.)

The contact strip under the view draws the face at true proportions with an
ordinate dimension line: ticks at 0, each fastener and the end, labelled with
the distance from the start (the numbers "Manual positions" takes); labels
that would overlap (measured in px) drop to further rows.

**Stagger rows** (screws and nails, param `stagger`, off by default): with 2+
rows, positions alternate between rows — row 1 takes the 1st, 3rd, 5th…
position, row 2 the 2nd, 4th…, and further rows repeat odd / even. The
positions themselves (count, inset, manual offsets) are unchanged; only which
row each one lands on. **First & last in every row** (`staggerEnds`, on
unless set false) keeps both end positions in all rows and alternates only
the ones between — the usual way to stagger. The toggles appear only with 2+
rows (`showIf` on the field; the second only when staggering). Dowels and
pocket screws don't offer it.

### Fastener library (Session 24)

`model/fasteners.ts`: stock sizes per type (metric wood screws, #6 / #8 /
#10 imperial, 18 ga brads, 15 / 16 ga finish and common nails, dowels, #8
pocket screws) plus the user's own entries (account settings, §BACKEND 2;
signed out: this session). The join panel's Fastener picker sets the joint's
`diameter` and `length` — those stay the joint's real settings, so projects
never depend on the library; the picker shows the entry matching the current
size, or "Custom size". "Save this size to my fasteners" names it.

### Join memory (Session 24)

`model/joinMemory.ts`: applying a join remembers its method and the settings
changed from the suggestion for those parts (not the geometry-driven ones it
just suggested). The next join starts with that method when it applies, and
with fresh suggestions for the new parts plus the remembered changes when they
still give a valid joint — a remembered screw length that wouldn't bite (and
the suggestion would) falls back to the suggested length. Switching method and
Swap A / B recall the same way; "Reset to suggested values" ignores it. Kept
in memory for the session only.

### Joint highlight from the joints list

Hovering a row in the joints list (mouse; keyboard focus too) sets
`hoverJoint`: the view tints that joint's part A orange and part B blue (as in
Join mode), shows every other part see-through, and draws the joint's
fasteners dark through the wood. Cleared on leave, and when the list unmounts
(e.g. Edit opens the Join panel). Ignored while joining or mating. Session 16.

### Hardware clashes

`findFastenerClashes` (`viewport/sceneData.ts`, run by `buildSceneData` on
the whole project): every screw / nail / dowel is a rod — its axis segment
plus its radius, in world coordinates. Two hit when their axes pass closer
than the sum of the radii (closest points between segments, after a box
pre-filter; 0.1 mm tolerance). Fasteners of the same joint are checked too
(e.g. too many in too little space). Rods are flat ended, not capsules: each
must also reach into the other's length (the other rod's span along the axis,
widened by its radius × the sine of the angle between them). So nail heads
meeting on a shared face — two copies of a box standing side by side — are
not a clash, while one nail driven into another in line, or crossing it, is.
Session 26, after a user report (24 false clashes between two boxes).

Shown: clashing fasteners red and visible through the wood, a red dot where
each pair meets, a red chip over the view, a warning on each affected joint
in the joints list, a live warning in the Join panel before Apply (the
preview project is checked; only clashes involving the joint being made /
edited are reported), and a warning toast if Apply adds clashes. Not
blocking: the user decides (change count / inset / length, or move parts).
Session 13.

**Fasteners through joinery cuts** (`findCutClashes`, Session 14): each
fastener rod is also tested against the cuts (mortise, dado / groove /
rabbet housing, half-lap notch) of joints in every part — in that part's
local frame, against the cut box grown by the rod's radius (slab test,
`segmentBoxEntry`). Exempt: cuts of the fastener's own joint and of any joint
between the *same two parts* (a screw through a half lap, a pin through a
tenon, a screw into a shelf in its dado are normal practice). Messages:
"N screws run into the cut of Mortise & tenon (Leg ↔ Rail)" on the screw
joint, "Its cut is crossed by N fasteners of Screws (Block ↔ Leg)" on the
cut joint; same red rods / dots / chip as fastener clashes.

## 7. State & undo

`useStore` (zustand) holds `project`, `selection`, `contextPath`, UI flags and
`history: { past: Project[], future: Project[] }`. Every mutation goes through
`commit(nextProject)` which pushes the previous immutable snapshot (cap 100).
Drag updates use a transient `dragOverride` (no history spam) and commit once on
pointer-up.

## 8. Persistence

> **Since Session 18 projects are stored in the user's account** (Cloudflare
> Worker + D1, Google sign-in) — see [BACKEND.md](BACKEND.md). Signed out,
> nothing is stored. The IndexedDB storage below is history: removed, and
> old browser projects are not migrated.

* **IndexedDB (Dexie)** database `woodler` (kept after the rename to Woodze —
  renaming the database would orphan projects already saved), tables:
  * `projects` — `{ id, name, updatedAt, data: Project }`
  * `meta` — `{ key, value }` (last opened project id)
* Autosave: debounced 800 ms after each commit; title shows "Saved / Saving…".
* Reusable components live inside each project. "Import component from file"
  is achieved through project import + copy (future: a global library table).

## 9. File format

`*.woodze.json` — plain JSON, human readable, diff-able in git:

```json
{
  "format": "woodze-project",
  "version": 1,
  "exportedAt": "2026-11-30T12:00:00.000Z",
  "app": "woodze 0.1.0",
  "project": { "...": "Project object as in §3" }
}
```

Import: parse → zod schema → version migration hook → referential integrity
check (all `defId`s exist, no cycles, root exists) → new project id (never
overwrite silently). Files from before the rename (`"format": "woodler-project"`,
`*.woodler.json`) still import (`LEGACY_FILE_FORMATS`).

## 10. UI / UX (tablet-first)

The visual design comes from the "Kerf — 3D woodworking app" design canvas
(claude.ai artifact, 6 artboards: Workspace, Join, New part, Make component +
library, Projects, Foundations). We kept the product name **Woodler** and
adopted everything else. In Session 17 the product was renamed **Woodze** and
got its own logo from the same canvas (artboard "7 · Woodze logo"): a W of four
boards with square-sawn ends and three mitered seams, light `#E7BE86` / dark
`#B07A45` wood alternating on an ink `#1F1C18` tile, plus the name in Space
Grotesk Bold. `Logo` / `LogoMark` in `src/ui/Icon.tsx` (heavier small-size cut
below 32 px), `public/favicon.svg`.

**Foundations**
* Tokens (`src/index.css :root`): ground `#F4F1EB`, panel `#FBFAF7`, viewport
  `#E8E3DA`, lines `#E2DCD1 / #CFC7BA`, ink `#1F1C18`, muted `#625B52`.
  **Orange `#C2410C` = what you're acting on** (selection, primary buttons,
  join part A); **blue `#1D63C9` = the app helping you** (snap guides, focus,
  join part B, info). ok `#2F7D4A`, danger `#B42318`.
* Type: Space Grotesk (titles), Inter (UI), JetBrains Mono (every number).
  Bundled via `@fontsource` — no network needed, works offline.
* Touch: 44 px minimum, 48 default, 52 primary; 4 px spacing grid.
* Inches display as `17¼″` (unicode fractions, sixteenths as `³⁄₁₆″`); every
  length field accepts `35 1/2`, `900mm`, `36-3/4`, `17¼″`.

**3D look** (`viewport/woodMaterial.ts`): unlit flat shader — each material is
three tones (top / side / front faces, chosen by world normal) plus a hairline
edge. Idle = hairline, hover = 2 px ink, selected = 3 px orange + a faint pass
drawn through other parts, join A/B = orange/blue, snap target = blue face
fill + dashed landing outline. Fasteners: ink heads with a white ring.

**Screens**
* **Workspace**: 60 px header (back to projects, name + save status, undo/redo,
  in/mm, Export); 84 px tool rail (Select, Select +, Rotate · Add part, Join,
  Component · Scene, Library, Cut list); viewport with snap chip (top-left),
  view switcher 3D/Front/Top/Side + fit + snapping + x-ray (top-right), dark
  selection toolbar (bottom) with "Touching N parts · M not joined" and an
  orange **Join…**; 320 px inspector (dimensions with ± hold-to-repeat,
  material, position, rotation, **contacts** with joined/not-joined state,
  joints, "Join to …" / "Make component").
* **Join mode**: header switches to a dark "Join mode" pill; the rest of the
  model is locked; 460 px panel with method cards (Suggested badge), a "Not
  possible for this contact" box with reasons, parameters, a screw-bite check
  ("Good bite: 32 mm into B"), and "Apply join · 6 screws". The viewport shows
  A/B chips and a flat **contact-face strip** with fastener positions and
  spacings.
* **New part**: modal with nominal→actual stock grid, sheet goods, custom size;
  big length field with ± steps (⅛″ / 1 mm), stock-locked width/thickness
  ("Rip to a custom size" unlocks), material, quantity, isometric preview.
* **Make component**: right panel with name, grouped contents, joints-inside
  chips; tapping parts adds/removes while it is open.
* **Library / Scene**: slide-in left panels (search, iso thumbnails, place copy).
* **Projects**: home page with thumbnails (captured from the viewport on save),
  counts, ⋯ menu (export, duplicate, rename, delete), sort, drop-a-file import.

**Responsive**: ≤ 900 px the inspector becomes a drawer (opened by the header
"Details" button, auto-opened for Join / Make component); ≤ 600 px the tool
rail becomes a bottom bar and the inspector a bottom sheet.

## 10b. Accessibility (Session 27)

Target WCAG 2.1 AA (covers Israel's IS 5568); public statement at
`/accessibility` (`public/accessibility.html`) — keep it true.

* **Focus**: `ui/a11y.ts` — `useMenu` (pop-up menus: first item focused on
  open, arrow keys / Home / End move, Escape closes and refocuses the
  trigger, outside press closes) and `useDialogFocus` (modal: focus in, Tab
  trapped, focus restored). Used by the project ⋯ menu, account menu, view
  menu and New part dialog. Starting a join focuses the join panel's heading.
* **Shortcuts**: single letters (R, J, M, N) work only while the 3D view
  (`.viewport`, `tabIndex=0`, clicking it focuses it natively) has focus —
  WCAG 2.1.4. Ctrl/⌘ combos, Delete and Escape work anywhere outside inputs.
* **Structure**: projects page is a `<main>`; the editor's project title is
  its `<h1>`; join title `<h2>`; every icon button has `aria-label`; file
  pickers have a label even when their text is hidden on phones.
* **Zoom / motion**: the viewport meta no longer blocks zoom (the 3D view
  keeps `touch-action: none`); `prefers-reduced-motion` turns off CSS
  animation and transitions.
* **Known limits** (in the statement): 3D view needs a pointer (alternatives:
  Scene list, Position fields, 90° buttons, cut list / CSV); free-angle
  rotation and mates need the 3D view; the PDF isn't tagged.
* **Checking**: `axe-core` (dev dependency) injected into the dev server
  page — `/node_modules/axe-core/axe.min.js`, then
  `axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']}})`
  — on the home page (signed in / out), editor, each panel, join panel,
  New part dialog, view menu, at desktop and 375 px. Session 27: all clean.

## 11. Folder structure

```
src/
  model/        pure TS: types, math, presets, units, project ops, geometry, contacts, joints, snapping, cutlist, file format
  store/        zustand store + history
  persistence/  Dexie db + autosave
  viewport/     R3F canvas, part meshes (CSG), joint visuals, drag & snap
  ui/           Workspace (header, rail, overlays), RightPanel (inspector, join,
                make component, cut list), SidePanels, NewPartDialog,
                ProjectsPage, controls, IsoPreview, Icon, Shell
docs/           this design, plan, progress log
```
