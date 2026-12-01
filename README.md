# Woodze

Browser-based 3D designer for wood projects. Pure frontend — no backend, projects
live in your browser (IndexedDB) and can be exported / imported as `.woodze.json` (older `.woodler.json` files still import)
files. Tablet & touch friendly.

## What you can do

* **Add parts** — dimensional lumber (2x2, 2x4, 4x4…, real dressed sizes),
  1x boards, plywood / MDF panels, or custom sizes. Units: mm or inches
  (inputs accept `3 1/2"`, `89mm`, `8.9cm`, `2'`).
* **Move with snapping** — drag a piece and it slides flat on the floor; turn
  on Lift (↕ in the view toolbar) or hold Alt / Option to move it up / down.
  Parts are solid: drag one against another and it stops face to face; drag
  it over another and it sits on top (drag it off and it drops to the floor). It
  snaps face-to-face, to flush edges, to centres and to the floor.
* **Mate** — place parts exactly: tap a face (or a corner / edge middle) on the
  part to move, then one on the part it goes to, and pick Touch (face to face),
  Flush (same plane) or Meet (point to point). The part turns if needed; live
  preview, then Apply.
* **Join** — select two touching pieces → Join. Only joints that make sense for
  the contact are offered: screws, nails, pocket screws, dowels, butt + glue,
  dado, groove, rabbet, mortise & tenon, half lap. Each has editable parameters
  with sensible defaults, and a live preview. Housed joints really cut the wood
  (CSG); X-ray mode shows fasteners and hidden tenons.
* **Components** — turn a selection into a reusable component. Copies share
  the definition: double-tap one to edit it and every copy updates. Components
  can be nested and joined to parts or other components (their parts' faces are
  joinable). Explode turns one back into parts.
* **Cut list** — parts grouped with quantities, lengths include tenons / dado
  inserts, plus hardware counts. Download as CSV.
* **Projects** — autosaved locally, project browser, export / import files.
* Undo / redo for everything.

Shortcuts (keyboard optional): `Ctrl/Cmd+Z` undo, `Ctrl+Shift+Z` / `Ctrl+Y` redo,
`Ctrl+D` duplicate (`Ctrl+Shift+D` duplicate unique: copied components become new components), `Ctrl+A` select all, `Del` delete, `R` rotate (Shift+R about X),
`J` join, `M` mate, `N` new part, `Enter` edit component, `Esc` cancel / back.

UI design: based on the "Kerf" design canvas (warm workshop chrome, orange =
acting, blue = assisting). Details in [docs/DESIGN.md §10](docs/DESIGN.md).

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (vitest)
npm run build      # typecheck + production build into dist/
```

To try on a tablet on the same network: `npm run dev -- --host` and open the
printed LAN URL.

`dist/` is static (relative asset paths) — host it anywhere (GitHub Pages,
Netlify, S3…).

## Docs

* [docs/PLAN.md](docs/PLAN.md) — requirements → features, milestones, out of scope
* [docs/DESIGN.md](docs/DESIGN.md) — stack choices, data model, geometry, snapping, joints, persistence, file format
* [docs/PROGRESS.md](docs/PROGRESS.md) — session log: what was done, when and why
