/** Stroke icons (24px grid, 1.8 stroke) matching the design's icon style. */
const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  export: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  import: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  select: 'M5 3l14 8-6 2-3 6z',
  rotate: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4',
  addPart: 'M3 10h13v10H3zM19 3v6M16 6h6',
  join: 'M3 7h8v10H3zM13 7h8v10h-8zM8 12h8',
  component: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  library: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  scene: 'M4 6h16M4 12h10M4 18h13',
  cutlist: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  magnet: 'M5 3h4v8a3 3 0 0 0 6 0V3h4v8a7 7 0 0 1-14 0zM5 7h4M15 7h4',
  mate: 'M3 6h7v12H3zM14 6h7v12h-7zM12 3v18',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  edit: 'M4 20h4L19 9l-4-4L4 16z',
  check: 'M5 12l5 5 9-10',
  swap: 'M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7',
  enter: 'M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4',
  explode: 'M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3',
  connected: 'M6 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M18 6m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 18m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 7.5l4 8.5M17 7.5l-4 8.5M8 6h8',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3',
  device: 'M3 4h18v12H3zM8 20h8M12 16v4',
  warn: 'M12 3l10 18H2zM12 10v4M12 17.5v.5',
  chevronDown: 'M6 9l6 6 6-6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  panel: 'M4 4h16v16H4zM4 14h16',
  floor: 'M12 3v11M8 10l4 4 4-4M3 20h18',
  drop: 'M12 15V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
};

/** icons drawn upright on the grid, shown tilted (a magnet reads as one when slanted) */
const TILT: Record<string, string> = { magnet: 'rotate(-45 12 12)' };

export function Icon({ name, size = 20, stroke = 1.8 }: { name: string; size?: number; stroke?: number }) {
  if (name === 'more' || name === 'grip') {
    const dots = name === 'more' ? [[5, 12], [12, 12], [19, 12]] : [[9, 6], [15, 6], [9, 12], [15, 12], [9, 18], [15, 18]];
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        {dots.map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r={name === 'more' ? 1.8 : 1.6} />
        ))}
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ''} transform={TILT[name]} />
    </svg>
  );
}

/**
 * The Woodze mark (design canvas "7 · Woodze logo"): a W of four boards with
 * square-sawn ends and three mitered seams, light and dark wood alternating,
 * on an ink tile. Below ~32 px the heavier small-size cut is used (seams
 * close up, the two tones carry the boards).
 */
const W_BOARDS = [
  { pts: '8.79,6.75 1.09,6.75 9.06,41.25 13.25,41.25 13.25,26.07', light: true },
  { pts: '14.75,29.29 14.75,41.25 19.21,41.25 23.25,26.71 23.25,6.75 21.01,6.75', light: false },
  { pts: '28.79,41.25 33.25,41.25 33.25,29.29 26.99,6.75 24.75,6.75 24.75,26.71', light: true },
  { pts: '38.94,41.25 46.91,6.75 39.21,6.75 34.75,26.07 34.75,41.25', light: false },
];
const W_BOARDS_SMALL = [
  { pts: '9.39,6 0.15,6 8.46,42 14,42 14,25.99', light: true },
  { pts: '20.44,6 14.4,27.74 14,25.99 14,42 19.78,42 24,26.81 24,6', light: false },
  { pts: '28.22,42 34,42 34,25.99 33.6,27.74 27.56,6 24,6 24,26.81', light: true },
  { pts: '39.54,42 47.85,6 38.61,6 34,25.99 34,42', light: false },
];
export const WOOD_LIGHT = '#E7BE86';
export const WOOD_DARK = '#B07A45';

/** Just the W (no tile), e.g. for one-colour use. */
export function LogoMark({ width, small, light = WOOD_LIGHT, dark = WOOD_DARK }: { width: number; small?: boolean; light?: string; dark?: string }) {
  return (
    <svg width={width} height={(width * 35) / 46} viewBox="1 6.5 46 35" aria-hidden="true">
      {(small ? W_BOARDS_SMALL : W_BOARDS).map((b) => (
        <polygon key={b.pts} points={b.pts} fill={b.light ? light : dark} />
      ))}
    </svg>
  );
}

/** App icon tile: the W on ink, corner radius ≈ 22% like the design. */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <span className="logo-tile" style={{ width: size, height: size, borderRadius: Math.round(size * 0.225) }} aria-hidden="true">
      <LogoMark width={Math.round(size * 0.65)} small={size < 32} />
    </span>
  );
}

/*
 * View-direction icons: a small wire cube (front face square, depth receding
 * up-right) with the face you'll look at filled in (accent colour via .vi-face), the way CAD view menus
 * show them. Faces hidden from this corner (back, left, bottom) keep their
 * dashed edges so the fill reads as "behind". Iso shades the three faces
 * you see from the default corner.
 */
const CUBE_FACE = {
  front: 'M4 9h11v11H4z',
  back: 'M9 4h11v11H9z',
  top: 'M4 9l5-5h11l-5 5z',
  bottom: 'M4 20l5-5h11l-5 5z',
  right: 'M15 9l5-5v11l-5 5z',
  left: 'M4 9l5-5v11l-5 5z',
} as const;
export type CubeView = keyof typeof CUBE_FACE | 'iso';
const CUBE_VISIBLE = 'M4 9h11v11H4zM4 9l5-5h11v11l-5 5M15 9l5-5';
const CUBE_HIDDEN = 'M9 4v11M9 15H20M9 15l-5 5';

export function ViewIcon({ view, size = 24 }: { view: CubeView; size?: number }) {
  const hiddenFace = view === 'back' || view === 'left' || view === 'bottom';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      {view === 'iso' ? (
        <>
          <path className="vi-face" d={CUBE_FACE.top} fill="currentColor" fillOpacity={0.3} stroke="none" />
          <path className="vi-face" d={CUBE_FACE.front} fill="currentColor" fillOpacity={0.75} stroke="none" />
          <path className="vi-face" d={CUBE_FACE.right} fill="currentColor" fillOpacity={0.5} stroke="none" />
        </>
      ) : (
        <path className="vi-face" d={CUBE_FACE[view]} fill="currentColor" fillOpacity={hiddenFace ? 0.45 : 0.75} stroke="none" />
      )}
      <path d={CUBE_HIDDEN} strokeWidth={hiddenFace ? 1.3 : 1} strokeDasharray="1.6 1.8" opacity={hiddenFace ? 1 : 0.55} />
      <path d={CUBE_VISIBLE} />
    </svg>
  );
}

/**
 * Projection icons. Orthographic: a cube whose depth edges stay parallel.
 * Perspective: the back face shrinks and the depth edges converge toward a
 * vanishing point (marked with a dot).
 */
export function ProjectionIcon({ mode, size = 24 }: { mode: 'perspective' | 'orthographic'; size?: number }) {
  const ortho = mode === 'orthographic';
  const front = ortho ? 'M3 10h10v10H3z' : 'M2 8h12v12H2z';
  const rest = ortho ? 'M3 10l6-6h10v10l-6 6M13 10l6-6' : 'M2 8l10-2h6v6l-4 8M14 8l4-2';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={front} fill="currentColor" fillOpacity={0.3} />
      <path d={rest} />
      {!ortho && <circle cx={22} cy={4} r={1.2} fill="currentColor" stroke="none" />}
    </svg>
  );
}
