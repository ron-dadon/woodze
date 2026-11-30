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
