import { useEffect, useState } from 'react';
import { formatLength, parseLength } from '../model/units';
import type { Units } from '../model/types';

/**
 * Text input for a length in mm, displayed in project units. Accepts mixed
 * input like `3 1/2"` or `89mm`. Commits on Enter / blur, reverts if invalid.
 */
export function LengthInput({
  value,
  units,
  onCommit,
  min,
  label,
  testId,
}: {
  value: number;
  units: Units;
  onCommit: (mm: number) => void;
  min?: number;
  label?: string;
  testId?: string;
}) {
  const shown = formatLength(value, units, { suffix: false });
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const mm = parseLength(text, units);
    if (mm === null || (min !== undefined && mm < min)) {
      setBad(true);
      setText(shown);
      setTimeout(() => setBad(false), 800);
      return;
    }
    if (Math.abs(mm - value) > 1e-6) onCommit(mm);
    else setText(shown);
  };
  return (
    <label className={`field ${bad ? 'bad' : ''}`}>
      {label && <span>{label}</span>}
      <div className="len">
        <input
          data-testid={testId}
          type="text"
          inputMode="decimal"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') {
              setText(shown);
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <em>{units === 'mm' ? 'mm' : 'in'}</em>
      </div>
    </label>
  );
}

/** Text input that commits on Enter / blur (one undo step instead of one per keystroke). */
export function TextInput({ value, onCommit, className, testId }: { value: string; onCommit: (v: string) => void; className?: string; testId?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      className={className}
      data-testid={testId}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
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
