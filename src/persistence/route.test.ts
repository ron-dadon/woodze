import { describe, expect, it } from 'vitest';
import { parsePath, pathFor } from './route';

describe('addresses', () => {
  it('reads the screen from the path', () => {
    expect(parsePath('/')).toEqual({ screen: 'projects' });
    expect(parsePath('/p/prj_abc')).toEqual({ screen: 'editor', id: 'prj_abc' });
    expect(parsePath('/p/prj_abc/')).toEqual({ screen: 'editor', id: 'prj_abc' });
    expect(parsePath('/edit')).toEqual({ screen: 'editor', id: null });
    expect(parsePath('/p/')).toEqual({ screen: 'projects' });
    expect(parsePath('/something/else')).toEqual({ screen: 'projects' });
    expect(parsePath('/p/%E0%A4%A')).toEqual({ screen: 'projects' }); // bad escape
  });

  it('writes the path for a screen', () => {
    expect(pathFor('projects', 'prj_1', true)).toBe('/');
    expect(pathFor('editor', 'prj_1', true)).toBe('/p/prj_1');
    expect(pathFor('editor', 'prj_1', false)).toBe('/edit');
    expect(parsePath(pathFor('editor', 'a b/c', true))).toEqual({ screen: 'editor', id: 'a b/c' });
  });
});
