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
