/** Stroke icons (24px grid, 1.8 stroke) matching the design's icon style. */
const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  export: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  import: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  select: 'M5 3l14 8-6 2-3 6z',
  selectPlus: 'M5 3l10 6-5 1.5L8 16zM17 14v6M14 17h6',
  rotate: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4',
  addPart: 'M3 10h13v10H3zM19 3v6M16 6h6',
  join: 'M3 7h8v10H3zM13 7h8v10h-8zM8 12h8',
  component: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5',
  library: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  scene: 'M4 6h16M4 12h10M4 18h13',
  cutlist: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  magnet: 'M6 3v8a6 6 0 0 0 12 0V3M6 7h4M14 7h4',
  mate: 'M3 6h7v12H3zM14 6h7v12h-7zM12 3v18',
  lift: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4',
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
  drop: 'M12 15V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
};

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
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}

/** App mark: a saw-kerf "W"-ish board with an orange blade. */
export function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="2" y="2" width="36" height="36" rx="9" fill="#1F1C18" />
      <path d="M10 13l4 15 6-11 6 11 4-15" fill="none" stroke="#F4F1EB" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="18.5" y="6" width="3" height="9" rx="1.5" fill="#C2410C" />
    </svg>
  );
}
