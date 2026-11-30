# Woodler — Plan

## Goal (v1)
Pure-frontend, tablet-friendly 3D designer for wood projects. Requirements from the
product owner, and how v1 meets each:

| # | Requirement | v1 delivery |
|---|---|---|
| R1 | Create boards (2x4, 2x2…) and panels (plywood…) with length/width/thickness | Preset library (nominal lumber with actual dimensions, sheet goods) + custom; editable dims in Properties |
| R2 | Drag two pieces next to each other, snapping on faces and edges | Face-plane drag, face/edge/centre snapping with screen-space threshold, visual guides |
| R3 | "Join" with method choice: screws, nails, groove, dado, half lap, mortise & tenon… (where relevant) | Join dialog lists only applicable joint types for the detected contact; 10 joint types |
| R4 | Each method configurable with sensible defaults | Per-type parameter schema with computed defaults (count, length, spacing, depth, offsets) |
| R5 | Convert selected parts / connected parts to reusable components | Make component, Select connected, component library, insert, edit, explode |
| R6 | Components' faces & edges behave like parts (joinable) | Unified model: parts and components are definitions placed by instances; joints address leaf parts by path |
| R7 | Save / load projects locally | IndexedDB (Dexie) with autosave; project browser |
| R8 | Export / import to files | `.woodler.json` versioned + zod-validated |
| R9 | Tablet & touch friendly | Touch orbit/pinch, drag-on-face moving, ≥44 px targets, multi-select toggle, responsive drawers |

Extras that make it usable: undo/redo, cut list (incl. tenon/dado length
additions and fastener counts), mm/inch units, duplicate, delete.

## Milestones
1. **Docs + scaffold** — design, plan, progress log, Vite/React/TS, git.
2. **Model core** — types, math, presets, units, project ops (add, transform, delete, duplicate, make component, explode), unit tests.
3. **Geometry** — flatten leaves, contacts, snapping, joints features, cut list, tests.
4. **Store + persistence** — zustand + history, Dexie, autosave, file export/import, tests.
5. **Viewport** — canvas, part meshes with CSG cuts, selection, drag & snap, joint visuals.
6. **UI** — toolbar, add panel, outliner, properties, join dialog, components, projects dialog, cut list, responsive layout.
7. **Verify** — unit tests, typecheck, production build, drive the real app in a browser (desktop + tablet viewport), fix.
8. **Wrap** — README, progress log, commit.

## Out of scope for v1 (candidates for v2)
* Dovetails / box joints / biscuits, angled (non-90°) joints, miters.
* Global (cross-project) component library; component thumbnails.
* Sheet-goods cutting optimiser / board-feet pricing.
* Measurement / dimension annotations in the viewport.
* Cloud sync (planned GitHub repo is code only).
