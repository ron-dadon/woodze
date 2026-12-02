/** Small shared controls styled per the design (44px+ targets, mono numbers). */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { parseLength, prettyLength } from '../model/units';
import type { Units } from '../model/types';

/**
 * Length input in project units. Accepts `35 1/2`, `900mm`, `36-3/4`, `17¼″`…
 * Commits on Enter / blur; reverts (with a red flash) if it can't parse.
 */
export function LengthInput({
  value,
  units,
  onCommit,
  min,
  id,
  big,
  readOnly,
  testId,
  ariaLabel,
  noSuffix,
}: {
  /** show just the number (the unit is in a nearby label); typed units still work */
  noSuffix?: boolean;
  value: number;
  units: Units;
  onCommit: (mm: number) => void;
  min?: number;
  id?: string;
  big?: boolean;
  readOnly?: boolean;
  testId?: string;
  ariaLabel?: string;
}) {
  const shown = prettyLength(value, units, noSuffix ? { suffix: false } : undefined);
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  const [focused, setFocused] = useState(false);
  // keep the field in sync with external changes while not editing
  if (!focused && text !== shown) setText(shown);
  const commit = () => {
    setFocused(false);
    const mm = parseLength(text, units);
    if (mm === null || (min !== undefined && mm < min)) {
      setBad(true);
      setText(shown);
      setTimeout(() => setBad(false), 900);
      return;
    }
    if (Math.abs(mm - value) > 1e-6) onCommit(mm);
    else setText(shown);
  };
  return (
    <input
      id={id}
      aria-label={ariaLabel}
      data-testid={testId}
      className={`num-input ${big ? 'big' : ''} ${bad ? 'bad' : ''}`}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      readOnly={readOnly}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => {
        setFocused(true);
        e.target.select();
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setText(shown);
          setFocused(false);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** Shift-click / Shift-hold multiplies the step by this. */
export const SHIFT_MULTIPLIER = 10;

const HOLD_DELAY_MS = 400;

/**
 * − / + button. A click (mouse, touch, pen or keyboard) steps once; holding
 * repeats after a short delay, speeding up; Shift multiplies the step by 10.
 *
 * Stepping on `click` rather than `pointerdown` is deliberate: click is the one
 * event every input type delivers reliably, and letting the button take focus
 * commits anything half-typed in a neighbouring field before the step applies.
 */
export function HoldButton({ onStep, label, children }: { onStep: (multiplier: number) => void; label: string; children: ReactNode }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const repeated = useRef(false);
  const stepRef = useRef(onStep);
  useEffect(() => {
    stepRef.current = onStep;
  });
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  return (
    <button
      type="button"
      className="step-btn"
      aria-label={label}
      title={`${label} (Shift ×${SHIFT_MULTIPLIER}, hold to repeat)`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        repeated.current = false;
        const mult = e.shiftKey ? SHIFT_MULTIPLIER : 1;
        stop();
        const repeat = (delay: number) => {
          timer.current = setTimeout(() => {
            repeated.current = true;
            stepRef.current(mult);
            repeat(Math.max(40, delay * 0.8));
          }, delay);
        };
        repeat(HOLD_DELAY_MS);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onClick={(e) => {
        stop();
        // a hold already stepped; the click that ends it must not add one more
        if (repeated.current) {
          repeated.current = false;
          return;
        }
        stepRef.current(e.shiftKey ? SHIFT_MULTIPLIER : 1);
      }}
    >
      {children}
    </button>
  );
}

/** Integer / number stepper: [−][ value ][+]. */
export function Stepper({
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  label,
  testId,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label: string;
  testId?: string;
}) {
  const latest = useRef(value);
  latest.current = value;
  const set = (v: number) => onChange(Math.min(max, Math.max(min, Math.round(v / step) * step)));
  const decimals = step < 1 ? 2 : 0;
  return (
    <div className="stepper">
      <HoldButton label={`Decrease ${label}`} onStep={(m) => set(latest.current - step * m)}>
        −
      </HoldButton>
      <input
        className="num-input center"
        aria-label={label}
        data-testid={testId}
        type="number"
        inputMode="decimal"
        value={Number(value.toFixed(decimals))}
        step={step}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && e.target.value !== '') set(n);
        }}
      />
      <HoldButton label={`Increase ${label}`} onStep={(m) => set(latest.current + step * m)}>
        +
      </HoldButton>
    </div>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  mono,
  testIdPrefix,
  className,
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  mono?: boolean;
  testIdPrefix?: string;
  className?: string;
}) {
  return (
    <div className={`segmented ${mono ? 'mono' : ''} ${className ?? ''}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          data-testid={testIdPrefix ? `${testIdPrefix}-${o.value}` : undefined}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  on,
  onChange,
  title,
  sub,
  disabled,
  testId,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  title: string;
  sub?: string;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <button type="button" className="toggle-row" aria-pressed={on} disabled={disabled} onClick={() => onChange(!on)} data-testid={testId}>
      <span className={`switch ${on ? 'on' : ''}`} aria-hidden="true">
        <span />
      </span>
      <span className="toggle-text">
        <span>{title}</span>
        {sub && <small>{sub}</small>}
      </span>
    </button>
  );
}

/** Text input that commits on Enter / blur (one undo step instead of one per keystroke). */
export function TextInput({
  value,
  onCommit,
  className,
  id,
  testId,
  ariaLabel,
}: {
  value: string;
  onCommit: (v: string) => void;
  className?: string;
  id?: string;
  testId?: string;
  ariaLabel?: string;
}) {
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  if (!focused && text !== value) setText(value);
  return (
    <input
      id={id}
      aria-label={ariaLabel}
      className={className ?? 'text-input'}
      data-testid={testId}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        const v = text.trim();
        if (v && v !== value) onCommit(v);
        else setText(value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="section-title">{children}</h2>;
}

/** Material swatch: the material's three face tones. */
export function Swatch({ top, side, front, size = 22 }: { top: string; side: string; front: string; size?: number }) {
  return (
    <span className="swatch" style={{ width: size, height: size }} aria-hidden="true">
      <span style={{ background: top }} />
      <span style={{ background: side }} />
      <span style={{ background: front }} />
    </span>
  );
}

/**
 * Opens the system file picker. A <label> wrapping a visually-hidden file input
 * is used instead of `hiddenInput.click()`: some browsers (Safari / iPadOS, some
 * embedded webviews) won't open a picker for a `display:none` input triggered
 * from script, but always do for a direct tap on its label.
 */
export function FilePickButton({
  onFile,
  accept = '.json,application/json',
  className,
  children,
  testId,
  label = 'Open a project file',
}: {
  onFile: (file: File) => void;
  accept?: string;
  className?: string;
  children: ReactNode;
  testId?: string;
  /** accessible name; the visible text may be hidden on phones */
  label?: string;
}) {
  return (
    <label className={`file-pick ${className ?? ''}`}>
      <input
        type="file"
        aria-label={label}
        accept={accept}
        className="file-pick-input"
        data-testid={testId}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = ''; // allow picking the same file again
        }}
      />
      {children}
    </label>
  );
}
