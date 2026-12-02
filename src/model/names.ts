/**
 * Display names for parts and component copies. Copies share a name ("Leg
 * 2x2", "Stool"), so lists, joints and the join title couldn't tell them
 * apart. Where siblings at one level share a name they are shown numbered in
 * their order ("Leg 2x2 #1" … "#4", "Stool #2"). Display only: stored names
 * are unchanged (the cut list groups identical parts by name).
 */
import type { AssemblyDef, Project } from './types';

/** Labels for all children of an assembly (cheap: one pass over its children). */
export function labelsOf(project: Project, asm: AssemblyDef): Map<string, string> {
  const base = (c: AssemblyDef['children'][number]) => c.name ?? project.definitions[c.defId]?.name ?? '?';
  const count = new Map<string, number>();
  for (const c of asm.children) count.set(base(c), (count.get(base(c)) ?? 0) + 1);
  const seen = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const c of asm.children) {
    const b = base(c);
    if ((count.get(b) ?? 0) < 2) labels.set(c.id, b);
    else {
      const n = (seen.get(b) ?? 0) + 1;
      seen.set(b, n);
      labels.set(c.id, `${b} #${n}`);
    }
  }
  return labels;
}

/** The name of a child of an assembly, numbered if a sibling has the same name. */
export function displayName(project: Project, assemblyId: string, instanceId: string): string {
  const asm = project.definitions[assemblyId];
  if (!asm || asm.kind !== 'assembly') return '?';
  return labelsOf(project, asm).get(instanceId) ?? '?';
}

/** Names along an instance path from an assembly ("Stool #2 › Leg 2x2 #3"). */
export function pathNames(project: Project, assemblyId: string, path: string[]): string[] {
  const out: string[] = [];
  let a = assemblyId;
  for (const id of path) {
    const asm = project.definitions[a];
    if (!asm || asm.kind !== 'assembly') break;
    const inst = asm.children.find((c) => c.id === id);
    if (!inst || !project.definitions[inst.defId]) break;
    out.push(displayName(project, a, id));
    a = inst.defId;
  }
  return out;
}

export function pathLabel(project: Project, assemblyId: string, path: string[]): string {
  return pathNames(project, assemblyId, path).join(' › ');
}
