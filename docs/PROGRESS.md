# Woodler — Progress Log

Each session lists **when**, **what** was done, and **why**. Newest session at the bottom.

---

## Session 1 — 2026-11-30 (started 18:57 IST)

### 18:57 — Kick-off
* Empty folder. Initialised local git repo (`main` branch).
* Scaffolded Vite `react-ts` template (React 19, TypeScript 7, Vite 8).
* Installed: three, @react-three/fiber, @react-three/drei, zustand, dexie, zod,
  three-bvh-csg, three-mesh-bvh; dev: vitest, fake-indexeddb, jsdom, @types/three.
* **Why these**: see `docs/DESIGN.md §1`. Short version — R3F keeps the 3D scene
  and the UI driven by one store; IndexedDB beats localStorage on size and is
  async; zod protects imports; CSG lets joints visibly cut wood.
* Wrote `docs/DESIGN.md` (architecture, data model, algorithms) and
  `docs/PLAN.md` (requirements → features map, milestones).

### 19:03 — Core model + tests (commit `65a8038`)
* `src/model/`: types, units (mm/in parsing incl. fractions), presets (actual
  dressed lumber sizes), geometry (instance matrices, leaf flattening, path
  resolution), contacts (face contact / volume overlap in A's frame), joints
  catalog (10 types, applicability rules, defaults, CSG features), project ops
  (add / transform / rotate / duplicate / delete / make component / explode /
  connected selection / GC), snapping, cut list, file format (zod + integrity).
* **Why pure functions first**: the hard logic (geometry, joints, component
  re-basing) is testable without a browser; UI just calls ops and commits.
* 27 tests, all green on first run.

### 19:05 — Store, persistence, example project
* zustand store with snapshot undo/redo (cap 100), selection, edit context,
  drag state, join request, UI flags. `window.__woodler` exposed in dev only
  for automated verification.
* Dexie DB (`projects`, `meta`), 800 ms debounced autosave, restore last project.
* Built-in example ("two stools": legs + aprons with mortise & tenon, top screwed
  on, made into a component and placed twice). Used as the first-run project so
  new users see what the app does. Tests for example + IndexedDB (fake-indexeddb).

### 19:07–19:10 — Viewport + UI
* R3F canvas, orbit/pinch controls, infinite grid, axis gizmo.
* Part meshes = box ∪ joint additions − joint cuts via three-bvh-csg, cached by value.
* Pointer interaction (`viewport/interaction.ts`): tap select, drag-on-face with
  per-axis snapping (screen-space 14 px threshold), double-tap enters a component,
  a second finger cancels the drag (so pinch-zoom works mid-gesture).
* Panels: Add (presets + custom), Components library, Scene outliner with
  breadcrumb; Properties (dims, material, position, 90° rotations, joints list),
  Cut list (+CSV); Join panel (A/B colouring, swap, applicable types with
  reasons for disabled ones, generated parameter form, live preview).
* Floating thumb-reachable action bar; projects dialog; toasts; shortcuts.
* Responsive: side panels become drawers ≤ 900 px, right panel becomes a bottom
  sheet ≤ 600 px; 44 px touch targets.

### 19:11–19:19 — Verification in a real browser (built-in browser pane)
Drove the app at desktop (1400×900), tablet (768×1024) and phone (375×812):
* Example renders; select, drag (snapped exactly to x = 900 mm, end-to-end
  contact), multi-select, Join, mortise & tenon applied and visible in X-ray,
  enter component → edit top length → both copies updated, joined two
  *components* (top ↔ top, dowels), cut list numbers checked by hand, import
  round-trip via the real file input, bad file → readable error, make component
  / explode / undo / redo consistency, production build smoke test.

Bugs found and fixed during verification:
1. **Meshes didn't move after drag** (only screws did): mutated memoised
   Vector3s kept the same prop identity, so R3F never re-applied them. Now
   passes fresh arrays.
2. **Screws in end-to-end joints floated inside A** (head on A's far face 900 mm
   away). Head now sits at most 60 % of the screw length into A; default length
   uses a capped A thickness. Regression test added.
3. **Half lap offered for end-to-end boards** (would have moved B 900 mm).
   Stacked half-laps now require broad/edge faces.
4. **X-ray toggle did nothing**: three.js needs a program recompile when
   `transparent` flips; material is now keyed on it.
5. **Stray diagonal lines on cut parts**: EdgesGeometry treats CSG T-junctions as
   edges. Replaced with analytic crease detection (sample the 4 quadrants around
   each axis-aligned edge against box ∪ adds − cuts). Tests added.
6. **Outlines too thin** after (5) — switched to drei `Line` fat lines.
7. **Camera framing cropped in portrait**: used stale `camera.aspect`; now uses
   the canvas size.
8. **Phone width overflow** from the toolbar; toolbar now scrolls, brand shrinks.
9. UX: drawer auto-closes after adding a part on narrow screens; selection tint
   suppressed while joining so blue/orange A/B colours read clearly.

State at end of session: 32 unit tests green, `tsc -b` clean, production build
OK (three.js split into its own chunk), lint has only benign warnings.

### Known limitations / next ideas
* Joints need parts square to each other (90° multiples); free angles can be
  placed but not joined. Miters, dovetails, box joints, biscuits not yet.
* Drag snapping uses world AABBs — works for 90°-rotated parts, approximate for
  free-angle parts.
* Component library is per project (no cross-project library yet).
* No dimension annotations in the viewport yet.
* Single-threaded CSG: fine for furniture-sized projects (tens of parts).

---

## Session 1, part 2 — 2026-11-30 (19:20–19:37 IST): UI/UX redesign from the design canvas

**Request**: restyle the app using the "Kerf — 3D woodworking app" design canvas
(claude.ai artifact). Read all 6 artboards (Workspace, Join, New part, Make
component + library, Projects, Foundations) and implemented them. Kept the
product name *Woodler* (the canvas calls it Kerf) — renaming is a one-line change
if wanted. Full description in `docs/DESIGN.md §10`.

What changed and why:
* **Tokens & type** — whole stylesheet rebuilt on the Foundations palette
  (orange = acting, blue = assisting) and type (Space Grotesk / Inter /
  JetBrains Mono). Fonts are bundled with `@fontsource` so the app still needs no
  network (pure frontend, works offline).
* **Flat 3-tone wood** — new unlit shader picks top/side/front tone by world
  normal, like the design swatches; hover/selected/A-B/snap-target states as
  specified. Grid and background re-tinted to the viewport token.
* **Layout** — left tool rail, header with in/mm and Export, viewport overlays
  (snap chip, view switcher 3D/Front/Top/Side, dark selection toolbar with
  contact summary), inspector with ± steppers, position chips and a new
  **Contacts** list (touching parts, joined or not, tap to join).
* **Join mode** — model locked, method cards with "Suggested", "Not possible
  for this contact" reasons, screw-bite check, contact-face strip with fastener
  spacing, "Apply join · N screws".
* **New part dialog** — stock picker (nominal → actual), big length field,
  stock-locked width/thickness, quantity (adds N parts), isometric preview.
* **Make component** — now a panel (name, contents, joints inside) instead of an
  instant action; taps add/remove parts while open.
* **Projects page** — replaces the old modal: thumbnails captured from the
  viewport on save, part/component counts, ⋯ menu (export, duplicate, rename,
  delete), sort, drag-and-drop import.
* **Units** — inches now display as `17¼″`; parser accepts unicode fractions and
  ″/′ marks too (tests added).

Bugs found while verifying (built-in browser, 1194×834, 768×1024, 375×812):
1. Selected outline drawn through the part showed every hidden tenon edge →
   solid visible outline plus a faint see-through pass.
2. Hint text collided with the selection toolbar → hidden while selecting.
3. Phone: toolbar title overlapped its icons, save text overlapped undo →
   compact phone variants.
4. Projects saved before stats existed showed "0 parts" → computed on read.
5. **Snapping corner case**: a part could face-snap to the same neighbour on two
   axes at once, ending corner-to-corner (touching only along an edge). Now the
   closer face snap wins and the other axis falls back to edge/centre. Test added.
6. Dev-only: hot-reloading `interaction.ts` left the pointer handler unbound
   until a full reload → the binding effect now re-runs on hot reload.

State: 34 unit tests green, typecheck clean, production build OK.

---

## Session 2 — 2026-11-30 (19:53 IST): joint rule fix from user feedback

**Report**: joining two sheet tops edge to edge offered (and suggested) screws,
which can't be driven — the screw would have to cross 400 mm of plywood.

**Cause**: screws/nails were allowed for *any* face contact. Earlier I had
patched end-to-end screws by "countersinking" them deep into A, which hid the
real problem instead of rejecting the joint.

**Fix** (`src/model/joints.ts`):
* Screws / nails are only offered when A is shallow enough along the joint for
  the longest stock fastener to cross it and still bite into B (screws: A ≤
  115 mm; nails: A ≤ 80 mm). Otherwise they appear under "Not possible" with the
  reason and a pointer to dowels / pocket screws.
* Screw heads now sit on A's outer face (no more countersink hack); the bite
  check also flags a screw too short to reach B.
* Mortise & tenon is only offered when B is a board (not sheet goods).
* "Suggested" is now the first applicable of screws → dowels → pocket screws →
  glue, so the sheet edge case suggests dowels.
* Existing joints that break the new rule show as broken in the joint list.

Tests: replaced the old countersink test with three — board end-to-end, the
reported sheet edge-to-edge case, and a normal top-on-apron screw joint (still
allowed, head on the top face). 36 tests green. Checked in the browser on the
example stools: Pocket screws / Dowels (suggested) / Butt + glue only.

---

## Session 3 — 2026-11-30 (19:57 IST): stepper buttons + Import

**Report 1**: clicking − / + next to a length didn't change it; holding did. Also
asked: Shift-click should step ×10.
* Couldn't reproduce with a mouse, but the button was fragile: it stepped on
  `pointerdown` and called `preventDefault()`. Pointer-down handling differs
  across touch, trackpads and Safari, and because the button never took focus, a
  length field the user had just typed in stayed focused and kept showing its
  old text.
* Fix (`HoldButton` in `src/ui/controls.tsx`): a **click** does one step (works for
  mouse, touch, pen, keyboard). Holding starts repeating after 400 ms and speeds
  up; the click that ends a hold is ignored so it doesn't add an extra step. The
  button takes focus normally, so any half-typed value commits first.
  `touch-action: none` on the button keeps a held finger repeating.
* **Shift ×10**: 10 mm instead of 1 mm; in inches 1″ instead of ⅛″ (a whole inch
  reads better than 1¼″). Same for the quantity / count steppers. Hints updated.
* Verified: click 900 → 901, Shift-click → 911, hold repeats, release click not
  double counted.

**Report 2**: clicking Import did nothing.
* The button called `.click()` on a `hidden` (display:none) file input. Some
  browsers (Safari / iPadOS, some embedded webviews) refuse to open a file
  picker that way.
* Fix: new `FilePickButton` — a `<label>` wrapping a visually hidden (not
  display:none) file input, so the user's own tap opens the picker natively.
  Used for "Import file" and the drop zone (which now also says "or tap to
  choose one").
* Verified: the label click reaches the input, and importing a file loads it.

**Follow-up (2026-11-30 ~19:45 IST)**: user reported Import still did nothing in
Chrome while drag & drop worked. In Chrome the click reached the input and a
picked file imported fine, so no code change. Cause: the tab was one the
Claude-in-Chrome extension controls, which suppresses the native file dialog.
In a normal tab Import works (confirmed by the user).

## Session 4 — 2026-11-30 (evening, IST) — frame snapping

**Report**: building a rectangular frame from four 2x2s (two long, two short
rails), the short rail would not snap into the corner on the long board.

* **Reproduced** with a probe over `snapDelta` (rail near the corner, snap
  thresholds 8 / 20 / 40 / 80 mm). Two bugs:
  1. Face snaps treated boxes within the threshold as overlapping. The rail
     face-snapped in x against the *back* board's end and in z against the
     *front* board's side → it landed just past the ends (x = −38 mm),
     touching each long board only at a corner. The old guard only caught two
     face snaps against the *same* box.
  2. Zoomed out, 14 px ≈ 40–80 mm, wider than a 38 mm rail, and face priority
     beats a closer edge snap → the rail leapt across.
* **Fix** (`src/model/snapping.ts`): after picking per axis, every face snap
  must leave real overlap (> 0.5 mm) with its target on both other axes;
  failing ones are dropped farthest-first and the axis falls back to its next
  candidate. Snap distance capped at 40 % of the moving piece's thinnest side.
* **Tests**: frame corner lands flush from several offsets at all thresholds;
  no face snap ever leaves edge/corner-only contact; zoomed-out cap. Old
  corner test updated (snapping x alone there left the boards 8 mm apart in z,
  i.e. not touching — now correctly refused). 43 tests pass.
* **Verified in the browser** (top view, real drags, deliberately a few px
  off): both rails landed exactly at x −450..−412 / 412..450, z 38..438,
  flush with front and back; panel shows "Touching 2 parts".

## Session 5 — 2026-11-30 (late evening, IST) — dragging stays on the floor

**Report**: "no way a human can do that" — dragging a board moved it in all
three axes; it didn't stay flat on the surface.

* **Cause**: the drag plane followed the grabbed face (a design decision from
  Session 1). On a 2x2 most of what you see is side faces, so most grabs
  dragged on a vertical plane and lifted the part.
* **Fix 1 — floor drag** (`src/viewport/interaction.ts`): the drag plane is
  always horizontal through the grab point; only X/Z move.
* **Fix 2 — Lift mode**: new ↕ toggle in the view toolbar (`lift` in the
  store) or Alt / Option held: drag moves only up / down, on a vertical plane
  facing the camera. Hint text updated.
* **Fix 3 — solid parts** (`pushOut` in `src/model/snapping.ts`): browser
  testing showed a board dragged onto another sank into it (snap aligned an
  edge inside it). Now a dragged part is pushed back out to rest face to face,
  toward the side it came from. Overlaps present at drag start (half laps, a
  rail just rotated across a board) are allowed until the drag pulls clear.
* **Tests**: 3 new `pushOut` tests (46 total pass).
* **Verified in the browser, 3D view, real drags**: grabbing a board by its side
  keeps y = 0..38; dropping it on the long board stops it flush against it;
  rotating the short rail then two drags (a rough one, then a ~16 px nudge)
  put it exactly in the corner (x −450..−412, z 38..438); Lift moves only y
  (0 → 100) and undo restores it.

## Session 6 — 2026-11-30 (night, IST) — contact face drawing

**Report**: joining two 2x2s at a frame corner, the Join screen's bottom strip
seemed to say the joint was 19 mm × 38 mm; suspected misplaced fasteners.

* **Cause**: the "Contact face" strip always drew the face as a long thin bar,
  whatever its real shape, and its only label ("19 mm") is the distance from
  the edge to the first fastener. A 38 × 38 end looked like a 38-long sliver.
* **Checked the fasteners**: not misplaced. In A's frame both nails sit at the
  centre of the rail's 38 mm end (x −431), rows 9.5 mm in from each edge,
  running through A's 38 mm into B.
* **Fix** (`ContactStrip` in `src/ui/Workspace.tsx`, `.cs-*` CSS): the face is
  drawn at true proportions (square for 38 × 38), at most 96 px tall; very long,
  thin faces get a minimum height and say "height not to scale". Distances on
  both axes: along the top (edge → first fastener, then spacing) and on the left
  (bottom edge → first row, then row spacing); width on the right.
* **Verified in the browser**: 38 × 38 face shows as a square, one screw at
  19 / 19; nails with 2 rows show 9.5 mm and 19 mm.

**Follow-up — fasteners bunched together**: 2 nails per row with a 20 mm edge
inset on a 38 mm face landed at 18 and 20 mm (2 mm apart). `spread` clamped the
inset to "half the face minus 1 mm" instead of shrinking it to fit.
* Fix (`spread` in `src/model/joints.ts`, used for count and rows): if the
  inset doesn't fit, it becomes half a cell (span / 2n), so n fasteners split
  the face evenly (2 on 38 mm → 9.5 / 28.5). A single fastener stays centred;
  long faces keep the requested inset. 3 tests (49 total pass).
* Contact strip labels: the per-gap labels collided on small faces
  ("18 mm2 mm"); now one line per axis, e.g. "9.5 mm from edge · 19 mm apart".
* Verified in the browser: 2 × 2 nails form an even grid on the 38 × 38 face.

## Session 7 — 2026-11-30 (night, IST) — stacking parts on top of others

**Report**: standing a post on the top face of a frame was impossible.

* **Cause**: since Session 5 drags keep the part's height, and parts are
  solid, so a post on the floor was pushed off the frame sideways. The only
  way up was Lift, then slide, then Lift down — not discoverable.
* **Fix**: `restingHeight` / `isSupported` in `src/model/snapping.ts`, wired
  into the drag (`src/viewport/interaction.ts`). A resting piece sits on top
  of the highest part under the centre of its footprint and drops back to the
  floor when dragged off; the grab point stays under the cursor on a raised
  plane; height is re-checked after snapping / push-out. Partly-over (side)
  contact still stops face to face. A "face" guide is shown for the support.
  Hint text, README, DESIGN §5 updated.
* **Tests**: 5 new (54 total pass).
* **Verified in the browser**: frame of four 2x2s + a 600 mm standing post;
  dragged beside the back rail it stops flush outside; dragged over the
  corner it sits on top at y 38..638, flush with the corner on x and z;
  dragged off it drops to y 0.

## Session 8 — 2026-11-30 (night, IST) — full orbit, Mate tool

**Requests**: (1) orbit all the way round, e.g. look from below; (2) quickly
align a face of one part with a face of another; (3) manual snapping like
SolidWorks mates — face to face, or point to point (coincident).

* **Orbit**: removed the `maxPolarAngle` limit on OrbitControls (it stopped at
  the horizon). Verified: orbited under the floor and saw the board's
  underside.
* **Mate tool** (2 + 3 are one feature): `src/model/mate.ts` (pure solver),
  `src/ui/mateLogic.ts`, picking in `src/viewport/interaction.ts`, markers +
  live preview in `Viewport.tsx`, `MatePanel` in `RightPanel.tsx`, rail
  button + `M` shortcut, hint chip. Design in DESIGN §5b.
  - Faces mode: Touch / Flush; Points mode (nearest corner, edge midpoint or
    face centre of the tapped face): Meet. Optional gap and "Centre on the
    face". Parts turn when the faces aren't parallel.
  - Found while testing: a pure "along the normal" face mate (SolidWorks
    semantics) put a block into the board's top plane but *beside* the board.
    Now if the faces wouldn't overlap at all, the part slides the shortest way
    until they do — Touch always touches.
* **Tests**: `src/model/mate.test.ts` (10). 64 total pass.
* **Verified in the browser**: block's end face → board's top, Touch: block
  turned 90° and stood on the board (y 38..338, z within the board); Points:
  block's bottom-edge midpoint → board's corner, landed exactly; toast shows
  the turn; undo works per mate.

### Follow-up — 2026-12-01 (morning) — mate fixes

**Report**: post stood on a rail; mating the post's left face Flush with the
rail's outside end face put it in the wrong place. Also the picked face was
hard to see (whole part tinted, face only a faint overlay).

* **Cause**: the "slide into overlap" rule (added for Touch) also ran for
  Flush. The post's face (y 38..638) and the rail end (y 0..38) only share an
  edge, so the solver slid the post down into the rail. Flush now never
  slides sideways.
* **Also**: Touch on faces that point the same way meant a 180° turn about an
  arbitrary axis. Now the second face pick pre-selects Flush or Touch,
  whichever needs no half turn, and a half turn goes about the vertical
  (upright parts stay upright).
* **Visibility**: solid face patch + thick outline + normal arrow, faint
  see-through pass; hover preview of the face a tap would pick (mouse);
  lighter part tint while mating.
* **Tests**: 3 new in `mate.test.ts` (flush beside without sinking, type
  suggestion, upright half turn). 67 pass. **Browser**: rail + post → post's
  −x face to rail end: Flush auto-selected, post landed at x −400..−362,
  y 38..638 (flush, still on the rail).

## Session 9 — 2026-12-01 (morning) — box selection

**Request**: select several parts by dragging a selection area.

* `src/viewport/marquee.ts`: window / crossing rule, rect normalisation,
  corner projection. `useMarquee` + `MarqueeBox` in `Viewport.tsx`;
  `partAt` raycast + scene in the interaction env; `.marquee` styles; hint
  text and Gestures table row. Design in DESIGN §5c.
* Why Shift-drag / Select +: plain drag on empty space already orbits (and
  is the only one-finger orbit on touch), so box select needs a modifier on
  desktop and a mode on tablets; Select + already means "build a selection".
* **Tests**: `marquee.test.ts` (5, incl. real projection of two parts). 72
  pass.
* **Browser**: Select + drag left→right over 2 of 3 boards → 2 picked (the
  partly-covered third not); right→left over the tip of the third → 1; plain
  drag in Select still orbits (camera moved, nothing picked); Shift-drag shows
  the solid "Fully inside" box and picked 2.

## Session 10 — 2026-12-01 (morning) — duplicate unique

**Request**: duplicating a component links the copy (edits change all —
wanted), but also want a "duplicate unique" that makes a new, independent
component.

* `project.ts`: `copyDefinitionDeep`, `makeInstancesUnique`,
  `duplicateInstancesUnique`, `nextComponentName` ("Shelf 2"). Deep copy so
  editing a part *inside* the copy can't reach the original; internal sharing
  kept.
* UI: component inspector shows Duplicate / Duplicate unique, plus "Make this
  copy unique" when the component is used more than once; multi-select panel
  gets Duplicate unique when a component is selected; Ctrl+Shift+D; toasts.
  Fixed `onClick={duplicateSelection}` call sites (the click event would now
  be read as `unique`).
* **Tests**: `unique.test.ts` (3: linked vs unique, deep edit isolation with
  nested shared legs, make unique in place). 75 pass.
* **Browser**: Shelf → Duplicate → Duplicate unique: defs Shelf, Shelf,
  Shelf 2; shortening Shelf 2's boards to 300 left both Shelfs at 600; Make
  this copy unique on the linked copy → "Shelf 3"; undo restores the link.

## Session 11 — 2026-12-01 (morning) — joined parts move together

**Request**: joined parts (or components) must not be draggable on their own
— a joint connects them, so they move together.

* `jointGroup` + `translateInstances` in `project.ts`; the group is used by
  drag (`interaction.ts`), Rotate (`actions.ts`), inspector position
  (`RightPanel.tsx`), Mate (`mateLogic.ts`: rigid turn + shift for the group,
  `mateBlocked` when both picks are in one group) and joint creation's seat
  move (`joinLogic.ts`). Light orange outline on joined partners; inspector
  note "Joined to N other pieces … remove its joints to move it alone".
* **Tests**: `joinedMove.test.ts` (4). 79 pass.
* **Browser**: two screwed boards + a loose one. Dragging the lower board
  moved both (same delta), loose board unchanged; Rotate turned both 90°
  together, still stacked; typing X = 100 moved both. Note: the earlier
  "clicks don't select" during testing was the test clicking beside the board,
  not a bug.

## Session 12 — 2026-12-01 (morning) — Shift-drag axis lock

**Request**: holding Shift while dragging a part should lock the move to the
direction the drag started.

* `dominantFloorAxis` (snapping.ts); drag handler in `interaction.ts` keeps
  `lockAxis` while Shift is held, pins the other floor axis, restricts snap /
  push-out to the locked axis; keydown / keyup Shift re-run the last pointer
  position. `DragState.lock` → dashed axis line (Viewport) + lock chip
  (Workspace). Hint text mentions it.
* **Tests**: 1 new (80 pass).
* **Browser** (the test browser can't hold Shift during a real drag, so the
  drag was started through the app's own `onPartPointerDown` with real
  window pointer / key events): free move (85, 35) → Shift: locked X, z back
  to 0, chip "Locked to the X axis"; diagonal move stayed on X (240, 0);
  releasing Shift freed it (240, 200); Shift again + release → committed at
  x 240, z 0. Screenshot showed the blue dashed Z line and chip.

## Session 13 — 2026-12-01 (morning) — hardware clash warnings

**Request**: warn when joint hardware (screws, dowels…) runs into other
hardware — e.g. a third part screwed on, and its screws hit the first joint's.

* `findFastenerClashes` + `closestPoints` in `sceneData.ts`; `clash` flag on
  render fasteners, `clashes` per context joint, `clashes` list in scene data.
* UI: red fasteners (+ see-through red sleeve) and red dots in the view;
  `ClashChip` over the view; joints list rows marked with "N fasteners hit
  <joint>"; `JoinClashWarning` live in the Join panel; warning toast when a
  join adds clashes.
* **Tests**: `clashes.test.ts` (4: segment maths, single joint clean, screws
  from both sides into a middle board clash, short screws don't). 84 pass.
* **Browser**: three stacked 2x4s, bottom screwed into middle; joining the top
  one with default screws showed "5 screws hit the hardware of Screws
  (2x4 ↔ 2x4)" before Apply, red screws + dots in X-ray; after Apply: chip
  "10 fasteners hit other hardware", both joints flagged. Shortening only one
  joint to 50 mm still (correctly) clashed (70 mm screws reach 32 mm into the
  middle board, 50 mm from above reach down to 26 mm); both at 50 mm → all
  warnings gone.

## Session 14 — 2026-12-01 (morning) — hardware through joinery cuts

**Request** (follow-up to Session 13): also flag screws / dowels running
through joinery cuts, e.g. a screw through a mortise.

* `findCutClashes` + `segmentBoxEntry` in `sceneData.ts`; leaves record which
  joint (and which two parts) made each cut (`cutOwners`); clashes now have a
  `kind` (`fastener` | `cut`); `JointStatus.crossed` counts other joints'
  fasteners through a joint's cuts. Join panel, joints list and chip wording
  updated for both kinds.
* Decision: a fastener through a cut of the joint between the same two parts
  is not flagged (screw through a half lap, drawbore pin, screw into a
  housed shelf).
* **Tests**: 4 new (mortise crossed, near miss with radius, same-parts
  exemption, slab test). 88 pass.
* **Browser**: leg + rail (mortise & tenon) + a block screwed to the leg at
  the rail's height: one cut clash at (0, 500, −8); X-ray showed the red
  screw ending in a red dot at the mortise; chip "1 fastener hits other
  hardware or joinery"; Mortise row "Its cut is crossed by 1 fastener of
  Screws (Block ↔ Leg)", Screws row "1 fastener hits the cut of Mortise &
  tenon (Leg ↔ Rail)".

## Session 15 — 2026-12-01 (morning) — edge inset honoured, dimension line

**Report**: a 100 mm edge inset on a 270 mm, 3-screw joint was placed at
45 mm; 10 mm worked. Also wanted: a dimension line with ticks at each fastener
in the contact strip.

* **Cause**: `spread` capped the inset at span / 2n (270 / 6 = 45) — the fix
  from the earlier "fasteners 2 mm apart" report was too blunt. Now the inset
  is kept when both ends fit and fasteners stay ≥ 3 diameters apart
  (`insetFits`); otherwise even split plus a note in the Join panel
  (`insetNote`).
* **Dimension line** (`DimLine` in `Workspace.tsx`): ordinate ticks/labels
  from the start of the face; overlapping labels are staggered by measured
  pixel width (first try used a fixed % and overlapped on a narrow strip).
* Clash messages: joints inside components are named ("Screws (2x2 ↔ 2x2) in
  Frame") instead of the repeated "a joint inside a component".
* **Tests**: 2 new (100 mm inset kept → 100 / 135 / 170; too-tight insets fall
  back). 90 pass.
* **Browser**: 270 × 30 contact, 3 screws, 100 mm inset → "100 mm from edge ·
  35 mm apart", ticks 100 / 135 / 170 (135 on a second row); 130 mm inset →
  45 / 135 / 225 with the note explaining why.

## Session 16 — 2026-12-01 (morning) — highlight a joint from the list

**Request**: hovering a joint in the right panel should highlight it in 3D.

* `hoverJoint` in the store; joints-list rows set it on mouse enter / focus,
  clear on leave / blur / unmount; `.list-row.hovered` style.
* Viewport: hovered joint's parts get the A (orange) / B (blue) emphasis,
  everything else goes see-through, its fasteners get a dark see-through
  sleeve.
* **Browser**: three stacked boards, two screw joints; hovering the second
  row tinted top board orange, middle blue, bottom see-through, screws shown
  through the wood; moving away cleared it. 90 tests pass.

## Session 17 — 2026-12-01 (morning) — renamed to Woodze, new logo

**Request**: use the logo from the design canvas (artboard "7 · Woodze logo")
and rename the app to Woodze.

* Logo: `Logo` (ink tile) + `LogoMark` in `Icon.tsx`, polygons copied from the
  artboard (regular cut, and the heavier small-size cut below 32 px);
  `.logo-tile`; `public/favicon.svg` replaced (it was still Vite's default).
* Name: page title, loading text, Projects page brand and drop-zone text,
  package name, launch config, file format (`woodze-project`, `.woodze.json`),
  error messages, dev handles (`window.__woodze`, `__woodzeView`), docs.
* Kept on purpose: the IndexedDB name `woodler` (renaming would orphan saved
  projects); old `woodler-project` files still import (`LEGACY_FILE_FORMATS`,
  1 new test → 91 pass). The repo folder is still `woodler/`.

## Session 18 — 2026-12-01 (morning) — backend: Google sign-in, cloud projects

**Request**: build the backend on Cloudflare; social login only (Google for
now); keep working without signing in, but drop browser storage — signed out
you only export / import one project at a time, no project list.

Design: **docs/BACKEND.md** (written first). What was built:

* **Worker** (`worker/`): router, hand-written Google OAuth (state + PKCE,
  code exchange, userinfo), cookie sessions storing only a SHA-256 of the
  token, projects CRUD scoped by user (404 for others'), Origin check on
  writes, size limits, uploads validated by the same schema as file imports
  (moved to `src/model/projectSchema.ts`, no three.js). Dev sign-in for local
  work (needs `DEV_LOGIN=1` *and* localhost).
* **D1**: `migrations/0001_init.sql` (users, sessions, projects keyed by
  user + id). `wrangler.jsonc` (assets + Worker, `/api/*` to the Worker,
  SPA fallback). `.dev.vars.example`; `.dev.vars`, `.wrangler/` git-ignored.
* **Dev / build**: `@cloudflare/vite-plugin` runs the Worker inside `npm run
  dev` and builds it with the app; scripts `db:migrate:local|remote`,
  `deploy`, `cf-typegen`; `typecheck` covers the Worker.
* **Tests**: `@cloudflare/vitest-plugin` (the renamed
  `vitest-pool-workers`, which is deprecated) runs `worker/api.test.ts`
  inside workerd with a migrated local D1 — 11 tests: signed-out state,
  dev session + logout, hashed tokens, dev login refused off localhost,
  full Google flow with mocked Google (PKCE verifier + secret sent), forged
  state rejected, safe return paths, CRUD + thumbnail kept, cross-user
  isolation, validation, cross-site writes refused. Plus 3 for moving old
  browser projects. 104 pass.
* **App**: `persistence/api.ts`; `autosave.ts` rewritten (signed in →
  debounced PUT with thumbnail, resume most recent; signed out → example in
  memory, leave / replace warnings when not exported); IndexedDB code
  removed (`db.ts`); `legacy.ts` moves old browser projects into the account
  (deletes the browser copy only if every upload worked). Home screen split
  into signed-in (cloud list, account menu) and signed-out (sign-in card, the
  one open project, new / example / open file). Header: save status per
  mode, "Sign in to save".
* **Sign-in keeps your work**: the signed-out project, if edited or opened
  from a file, rides through the sign-in redirect in sessionStorage (this tab
  only, removed on return) and is saved to the account — no "leave site?"
  prompt for it.
* **Bug found while testing**: startup ran twice under React StrictMode (dev),
  so the second run created an extra example (and, before, subscribed
  autosave twice). `initPersistence` now runs once.
* **Browser** (dev sign-in, local D1): signed out home showed no list, the old
  browser projects banner, disabled Google button (no credentials yet), Dev
  sign-in; editing then signing in saved "Bench take 2" to the account and
  opened it; an edit autosaved to the server within ~1 s; signed-in Projects
  page listed the account's projects with thumbnails. Not run: the "Move to
  my account" click (blocked by the session's safety check because it deletes
  browser data; covered by unit tests), real Google sign-in (needs your OAuth
  client), deploying.

### Follow-up — 2026-12-01 — real Google sign-in confirmed

The user created a development OAuth client (Testing mode, redirect URIs for
localhost:5173 and :5178), put its keys in `.dev.vars` (never shared in chat,
git-ignored) and signed in with Google locally: works end to end.

### Follow-up — 2026-12-01 — old browser projects dropped

The user doesn't need projects from the IndexedDB era. Removed
`persistence/legacy.ts` (+ tests), the "Move to my account" banner, and the
`dexie` / `fake-indexeddb` packages. Old `.woodler.json` *files* still import.

## Session 19 — 2026-12-01 — deployed to Cloudflare

* User logged Wrangler in and set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
  as Worker secrets themselves.
* Created D1 `woodze` (id in `wrangler.jsonc`), applied `0001_init.sql`
  remotely, `npm run deploy`. First deploy uploaded but couldn't publish (no
  workers.dev subdomain yet); after the user's subdomain existed, added
  `workers_dev: true` (+ `preview_urls: false`) and redeployed.
* Live: https://woodze.rondadon1-6c5.workers.dev. Checked with curl: app +
  SPA deep links 200, `/api/auth/me` → google true / devLogin false, dev
  sign-in 404, projects 401 signed out, Google redirect uses the live
  callback URL. Remaining: the production OAuth client must list that
  callback URL; then sign in on the live site.

## Session 20 — 2026-12-01 — GitHub repo and automatic deploys

* Code pushed to https://github.com/ron-dadon/woodze; local branch renamed
  `main` → `master`, now the default branch (the user's "Master" ruleset
  targets the default branch; admin bypass). History scanned for secrets
  first: none (`.dev.vars` was always ignored).
* `.github/workflows/ci.yml`: **check** (lint, typecheck, tests, build) on
  every PR and push to `master`; **deploy** (remote D1 migrations, then
  `npm run deploy`) only on `master` after check passes. Verified with a fresh
  clone + `npm ci` running every check step, and `actionlint`.
* Needs repository secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts: Edit,
  D1: Edit) and `CLOUDFLARE_ACCOUNT_ID`, set by the user.

## Session 21 — 2026-12-01 — custom domain

* `woodze.dadonlabs.com` added as a Workers Custom Domain (`routes` with
  `custom_domain: true` in `wrangler.jsonc`); the workers.dev address stays
  on. Deployed from this machine; checked with curl: home, SPA deep link,
  `/api/auth/me` 200, Google redirect uses
  `https://woodze.dadonlabs.com/api/auth/google/callback`.
* The GitHub deploy token needs a Zone policy for `dadonlabs.com` (Workers
  Routes: Edit, DNS: Edit, Zone: Read) to keep the domain attached; the user
  adds it, and the Google client needs the new callback URI.

## Session 22 — 2026-12-01 — staggered screws and nails

* New "Stagger rows" toggle for screws and nails (`stagger` param,
  `layout` in `model/joints.ts`): with 2+ rows, row 1 gets positions 1, 3,
  5…, row 2 gets 2, 4…, odd / even rows repeat. DESIGN.md "Fastener layout".
* Tests: `model/stagger.test.ts` (2 and 4 rows, one row, dowels excluded).
  Checked in the app on the example stool (5 per row × 2 rows → 5 screws in
  a zigzag in the 3D view and the contact strip).

### Follow-up — clearer spacing notes, "first & last" stagger option

* The edge-inset warning was hard to read. `insetNote` → `spacingNotes`:
  one plain note per direction, in the project's units. Yellow when the
  inset was replaced (says why and the spacing used); red when the fasteners
  are still under 3 diameters apart after spreading, with a fix ("Use 1
  row."). The old text also implied the problem was solved when it wasn't.
* Stagger: "First & last in every row" (`staggerEnds`, default on) — ends in
  every row, the middle alternates. Stagger toggles show only with 2+ rows
  (`ParamField.showIf`); bool fields can default on (`defaultOn`).
* Checked in the app: 5 × 2 rows on the stool's 19 mm apron edge → red "Use
  1 row" note; stagger + ends → 7 screws; back to 1 row hides the toggles.

## Session 23 — 2026-12-01 — addresses: refresh keeps the page

* Bug: refreshing the projects page opened the most recent project (startup
  always loaded one into the editor; the URL never changed).
* Now the URL tracks the screen: `/`, `/p/<id>`, `/edit` (signed out).
  Startup reads it; screen / project changes push history; back / forward
  switch screens (saving first). `loadProject(p, screen)` can load without
  opening the editor; on the projects page a blank placeholder project is
  held and never saved. Deleting the open project no longer creates and
  opens a new blank one.
* Tests: `persistence/route.test.ts`. Checked in the app, signed out and
  with the local dev account: refresh on `/` stays on the list, refresh on
  `/p/<id>` reopens it, back / forward, New project gets its own address,
  an unknown id falls back to the list with a message.

## Session 24 — 2026-12-01 — feedback batch (14 items)

1. Projects page: no "Example: two stools" card (signed in or out).
2. Tool rail: Select + removed; long press adds to the selection / starts a
   box select on touch (DESIGN §5e).
3. Rotate mode with X / Y / Z rings and 15° / 22.5° snaps (DESIGN §5d).
4. Views: Iso, Front, Back, Left, Right, Top, Bottom in a cube-net picker;
   Persp / Ortho toggle keeps direction, target and visible size.
5. Lift toggle removed (Alt + drag still lifts; mates / Position for exact).
6. Snap icon: a tilted magnet (the upright U with pole marks read as a face).
7. Mate above Join on the rail.
8. Library thumbnails draw the component's real parts.
9. Cut list: Printable PDF (jsPDF, lazy-loaded): picture, parts with tick
   boxes, hardware.
10. Fastener library: stock sizes + own entries saved to the account
    (`user_settings`, migration 0002, `/api/settings`).
11. Join memory: last method + changed settings start the next join.
12. Header buttons and account chip: same height, radius and border.
13. Drop-a-file card removed (dropping anywhere on the page still works).
14. Tagline removed.

Checked in the app (local dev account): projects page, rail, magnet icon,
long-press box select (scripted), all seven views in both projections and
the target surviving the swap, library thumbnail, PDF output (opened in the
viewer), fastener pick / save / remove against the local API, ring drags
(−45° about Y with snap steps, 90° about X), undo. Not checked by script:
long press on a part (R3F's raycast needs real pointer coordinates).
Noticed: the suggested nail length for two 18 mm boards (50 mm) already
pokes through B — pre-existing.

## Session 25 — refresh inside a project broke on the live site

Report: refreshing on a project page (`/p/<id>`) left a blank page with
"Failed to load module script" in the console.

Cause: `vite.config.ts` had `base: './'` (relative asset URLs, a leftover
from before URL routing). On `/p/<id>` the browser resolved
`./assets/index.js` to `/p/assets/index.js`; that path doesn't exist, so the
single-page fallback answered with `index.html` (MIME `text/html`) and the
browser refused it as a module. The dev server always serves from `/`, so
it never showed there.

Fix: `base: '/'`. Checked with `vite preview` (Worker + built assets):
`/p/abc` now references `/assets/index-….js`, which answers 200
`text/javascript`.

## Session 26 — privacy policy, terms, account deletion

Request: privacy policy and terms pages to fill Google's OAuth branding
(moving the app out of Testing).

* `public/privacy.html`, `public/terms.html` (+ `legal.css`): static pages at
  `/privacy` and `/terms`, written from what the code actually does
  (BACKEND §6b). Terms add a "check before you cut" woodworking-safety
  disclaimer, as-is / liability limits, Israeli law. Operator "Woodze",
  contact woodze@dadonlabs.com (user's answers).
* **Delete account** (account menu → confirm): `DELETE /api/account`
  (`worker/account.ts`) removes user, projects, settings and sessions in one
  batch, clears the cookie. Google's user-data policy expects a way to
  delete; the policy promises it. 3 Worker tests.
* Links: footer on both home screens, a line under the sign-in card,
  `<noscript>` text + meta description in `index.html` (Google's check reads
  the home page without running scripts).
* Project delete prompt no longer says "from this browser".

Checked: `vite preview` (Worker + built assets) serves `/privacy`, `/terms`
200 and redirects `/privacy.html` → `/privacy`; dev server too; pages at
desktop width; footer and the account-delete confirm in the app (cancelled,
local dev account kept).

## Session 27 — privacy-law gaps, accessibility

Request: do what privacy law (GDPR, Israel) and accessibility law (Israel's
service-accessibility regulations, IS 5568) need.

Privacy:
* `docs/PRIVACY-RECORDS.md`: record of processing, handling email requests,
  72-hour breach plan.
* Google profile picture no longer stored or shown (initial instead), so no
  viewer's browser contacts Google; migration 0003 clears stored ones;
  policy updated. Worker test.

Accessibility (axe-core audit of every screen + keyboard checks; DESIGN §10b):
* Found and fixed: zoom blocked by the viewport meta; no `<main>` on the
  projects page; no `<h1>` in the editor; file input unnamed on phones;
  account button's name didn't start with its visible text; menus without
  Escape / arrows / focus return; New part dialog didn't take or trap focus;
  starting a join left focus behind; single-letter shortcuts active
  everywhere (WCAG 2.1.4: now only while the 3D view has focus); no
  reduced-motion handling.
* `/accessibility` statement page (standard, what was done, how to work
  without the 3D view, known limits, contact), linked with privacy / terms.

Checked: axe clean (WCAG 2.1 A/AA + best practice) on home signed in and
out, editor, Scene / Library / Cut list / Add part / Join, view menu, desktop
and 375 px, privacy page; keyboard: menus (focus, arrows, Escape returns),
dialog focus in / out, R on a toolbar button does nothing and on the 3D view
rotates (undone); a real click on the 3D view focuses it without a ring.

## Session 28 — view picker icons, deploy workflow split

* View picker: cube-face icons (`ViewIcon`) for each view direction and a
  converging/parallel cube (`ProjectionIcon`) for the perspective toggle,
  with aria-labels, tooltips and Left/Right arrow keys across the cube net.
* Deploy moved from a job in `ci.yml` to its own `deploy.yml`
  (`workflow_run` after CI succeeds on `master`), so pull requests no
  longer list an always-skipped "Deploy to Cloudflare" check. The required
  check "Lint, typecheck, test, build" keeps its name.

## Session 29 — UX review batch 1: overlaps and join state

From an external UX review (Dec 2026). Verified each finding in the running
app before fixing; this batch covers the build → join loop.

* **Overlap detection** (`model/overlaps.ts`): oriented-box separating-axis
  test, so parts crossing at any angle are caught. Contacts were only found
  between parts square to each other, so a board turned 30° through a stool's
  legs said "Not touching anything", and a square one said "Touching". Unjoined
  overlaps are tinted red in the view (every level, live during mate / rotate
  previews); joined pairs (half laps) are not flagged.
* **Pair status** (`pairStatus` in `ui/joinLogic.ts`): joined / touching /
  crossing / overlapping / apart, shared by the selection bar and inspector.
  Two selected parts no longer always say "Ready to join": after a join they
  say "Joined · Screws" with **Edit joint** (Add another joint in the
  inspector); apart, Join is disabled with a hint to drag together or Mate.
* One part: "Passes through …" warning in the bar; Contacts rows say so.
* Disabled Join on the dark selection bar is a clear neutral, not dim orange.

## Session 29b — portrait tablet layout, join view framing

* Portrait tablets (601–900 px wide, portrait): the inspector / join panel is
  a bottom sheet (46 dvh) instead of a side drawer that covered the part and
  the selection bar. The 3D view ends at the sheet so the model centres in
  what's visible; the selection bar sits just above it.
* Header at ≤ 900 px: the unlabeled panel icon is now a labeled **Details**
  (**Join settings** in join mode) button; Export and Sign in to save, which
  were hidden, are in a **⋯ More** menu.
* Join mode, every size: the 3D view ends above the contact-face card (its
  height is measured), so the joint is no longer hidden behind it.

## Session 29c — names, joint tap, smaller review items

* **Numbered names** (`model/names.ts`): siblings sharing a name are shown
  numbered in their order — "Stool #1 / #2", "Leg 2x2 #3", "Join 2x4 #1 to
  2x4 #2" — in the Scene list, joints list, contacts, selection bar, join
  title / chips and mate panel; the inspector says "#3 of 4". Display only:
  stored names are unchanged, so the cut list still groups identical parts.
  Numbers follow the current order (deleting #2 renumbers the rest); rename a
  part for a lasting name.
* Joints list: tap (touch / pen) a row to highlight that joint in the view,
  tap again to stop (a mouse already did this on hover).
* Size hint matches the unit (mm mode no longer suggests `35 1/2`, which
  would have meant 35.5 mm).
* Toasts sit at the bottom centre of the 3D view, above the selection bar /
  contact card / tablet sheet, instead of over the view buttons.
* Project name is editable in place in the editor header.
* New parts: the view frames them (they were placed off screen to the right).
* Context banner hidden while joining (covered the A / B chips; its Done
  would leave mid-join).
* Button icons no longer shrink to a dot beside long labels (Printable PDF).
* Mate kept as is (decision): Touch slides along the face normal only.

## Session 29d — metric stock, remaining review items

* **Stock follows the units**: in mm, Add part offers metric planed timber
  (45×45 … 45×195, 70×70, 95×95) and boards (18×44 … 27×95) by actual size;
  in inches, US nominal lumber (now 36″ / 24″ default lengths, not 900 mm →
  35 7/16″). Sheets in both; named "Plywood 3/4"" in inches.
* **Units remembered** (signed in): the last units chosen are saved in the
  account settings (`units`, alongside custom fasteners) and new projects
  start in them. Signed out nothing is stored, as the privacy policy says;
  policy and records updated to list the setting.
* **Inch fractions bug**: 11/16, 13/16, 15/16 with no whole inch were shown
  as 1 1/16″ etc. (the regex split "11/16" into 1 + 1/16) — 18 mm plywood
  read as 1 1/16″ thick. Two-digit fraction tops now print as plain
  "11/16″" (superscript ¹¹⁄₁₆ reads like 1 1/16).
* Screws: "Edge inset" → "Inset from ends"; the contact-face card says
  "centred · 19 mm from edge" for a single row (the review read the centred
  row as the inset being ignored).
* Component copies: Duplicate stays; Duplicate unique / Make this copy unique
  under "More copy options" with a line each on what they do.
* Rotation in words: "Standing on end", "Lying flat · along X", "On its edge ·
  turned 30°", "Upright"; the angles are in its tooltip.
* Position fields look editable (normal inputs), unit in the section title so
  values fit.
* Empty editor: "Add your first part" card in the view; gestures table folded
  (open it under "Gestures · touch and mouse").
* Start page: one Sign in (in the card); the open project's card is drawn from
  its parts instead of a cube.
* Thumbnails: not captured while something is selected / joining / mating
  (kept the stored one); leaving for the projects page clears the selection
  first, so the last thumbnail is clean.

## Session 29e — joint advice, drag fasteners

* **Joint advice** (`jointAdvice` in `model/joints.ts`): grain runs along a
  board's length; warns on screws / nails into end grain, glue-only butt
  joints on end grain, screws / nails into an MDF edge. Shown under the
  methods in the Join panel; the methods it applies to say "Weak here".
  Suggestion follows it: a board's end against a face suggests pocket
  screws, end to end suggests dowels (was screws). The joint is still allowed.
* **Drag fasteners** on the contact-face card (mouse, touch, or arrow keys
  with Shift ×10; snaps to 1 mm / 1/16″). Writes "Manual positions" (all rows
  at that spot move together; can't land on another fastener). "Back to even
  spacing" clears it. The card says "uneven spacing" instead of a misleading
  "N apart" when the gaps differ.
