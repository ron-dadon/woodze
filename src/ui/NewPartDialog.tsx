/** "New part" dialog (design "3 · New part"): pick stock, set the cut length, quantity. */
import { useEffect, useRef, useState } from 'react';
import { useDialogFocus } from './a11y';
import { useStore } from '../store/useStore';
import { defaultPresetId, MATERIALS, PRESETS, presetsFor, sheetLabel, type Preset } from '../model/presets';
import { prettyLength } from '../model/units';
import type { PartType } from '../model/types';
import { Icon } from './Icon';
import { HoldButton, LengthInput, SectionTitle, Stepper, Swatch } from './controls';
import { IsoBox } from './IsoPreview';
import { addPartFromSpec } from './actions';

interface Draft {
  presetId: string | null; // null = custom
  name: string;
  partType: PartType;
  length: number;
  width: number;
  thickness: number;
  material: string;
  qty: number;
  unlocked: boolean;
}

const defaultName = (p: Preset) => (p.partType === 'board' ? p.label : p.label.split(' (')[0]);

const fromPreset = (p: Preset, keep?: Partial<Draft>): Draft => {
  const prev = PRESETS.find((x) => x.id === keep?.presetId);
  // keep a name the user typed; replace one that was just the previous stock's name
  const typed = keep?.name && (!prev || keep.name !== defaultName(prev)) && keep.name !== 'Part';
  return {
  presetId: p.id,
  name: typed ? keep!.name! : defaultName(p),
  partType: p.partType,
  length: keep?.length && keep.partType === p.partType ? keep.length : p.length,
  width: p.width,
  thickness: p.thickness,
  material: p.material,
  qty: keep?.qty ?? 1,
  unlocked: false,
  };
};

/** Nominal label + actual size the way the design shows it (`¾ × 3½`). */
function actual(p: Preset, units: 'mm' | 'in') {
  return `${prettyLength(p.thickness, units, { suffix: false })} × ${prettyLength(p.width, units, { suffix: units === 'mm' })}`;
}

export function NewPartDialog() {
  const open = useStore((s) => s.newPartOpen);
  const units = useStore((s) => s.project.units);
  const set = useStore((s) => s.set);
  const [d, setD] = useState<Draft>(() => fromPreset(PRESETS.find((p) => p.id === defaultPresetId(units))!));
  // the stock list follows the units: start over on the default when the chosen stock isn't offered
  const offered = presetsFor(units);
  if (d.presetId && !offered.some((p) => p.id === d.presetId)) setD(fromPreset(PRESETS.find((p) => p.id === defaultPresetId(units))!, { qty: d.qty }));
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && set({ newPartOpen: false });
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, set]);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(open, dialogRef);
  if (!open) return null;

  const boards = offered.filter((p) => p.partType === 'board');
  const sheets = offered.filter((p) => p.partType === 'panel');
  const preset = PRESETS.find((p) => p.id === d.presetId);
  const locked = !!preset && !d.unlocked;
  const look = MATERIALS[d.material] ?? MATERIALS.pine;
  const close = () => set({ newPartOpen: false });
  const add = () => {
    addPartFromSpec(
      { name: d.name.trim() || 'Part', partType: d.partType, length: d.length, width: d.width, thickness: d.thickness, material: d.material, preset: d.presetId ?? undefined },
      d.qty,
    );
    close();
  };
  // 1 mm or ⅛″; Shift: 10 mm or 1″
  const stepFor = (m: number) => (units === 'in' ? (m > 1 ? 25.4 : 25.4 / 8) : m);
  const stockName = preset ? (preset.partType === 'board' ? preset.label : preset.label.split(' (')[0]) : 'custom';
  const summary = `${d.qty} × ${d.name || 'part'} · ${look.label} ${stockName} · ${prettyLength(d.length, units, { suffix: false })} × ${prettyLength(d.width, units, { suffix: false })} × ${prettyLength(d.thickness, units)}`;

  return (
    <div className="modal-bg" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog new-part" role="dialog" aria-modal="true" aria-labelledby="np-title" data-testid="new-part" ref={dialogRef}>
        <div className="dialog-head">
          <h1 id="np-title">New part</h1>
          <span className="soft hide-phone">Pick stock, then set the cut length</span>
          <span className="grow" />
          <button className="icon-btn" aria-label="Close" onClick={close}>
            <Icon name="close" size={22} />
          </button>
        </div>
        <div className="dialog-body np-body">
          <div className="np-stock">
            <SectionTitle>{units === 'in' ? 'Boards · nominal → actual' : 'Boards · thickness × width, mm'}</SectionTitle>
            <div className="stock-grid three" role="radiogroup" aria-label="Board stock">
              {boards.map((p) => (
                <button key={p.id} role="radio" aria-checked={d.presetId === p.id} className="stock" onClick={() => setD(fromPreset(p, d))} data-testid={`preset-${p.id}`}>
                  <span className="strong">{p.label}</span>
                  {p.system === 'imperial' && <span className="mono tiny soft">{actual(p, units)}</span>}
                </button>
              ))}
            </div>
            <SectionTitle>Sheet goods</SectionTitle>
            <div className="stock-grid two" role="radiogroup" aria-label="Sheet stock">
              {sheets.map((p) => (
                <button key={p.id} role="radio" aria-checked={d.presetId === p.id} className="stock" onClick={() => setD(fromPreset(p, d))} data-testid={`preset-${p.id}`}>
                  <span className="strong">{sheetLabel(p, units)}</span>
                  <span className="mono tiny soft">{prettyLength(p.thickness, units)} thick</span>
                </button>
              ))}
            </div>
            <button
              className={`dashed-btn ${d.presetId === null ? 'on' : ''}`}
              onClick={() => setD({ ...d, presetId: null, unlocked: true, name: d.name || 'Part' })}
              data-testid="custom-size"
            >
              <Icon name="plus" /> Custom size
            </button>
          </div>

          <div className="np-form">
            <div className="np-fields">
              <label className="field">
                <span>Name</span>
                <input className="text-input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} data-testid="np-name" />
              </label>
              <div className="field">
                <label htmlFor="np-len">Length · cut to</label>
                <div className="big-len">
                  <LengthInput id="np-len" big value={d.length} units={units} min={1} onCommit={(v) => setD({ ...d, length: v })} testId="np-length" />
                  <HoldButton label="Shorter" onStep={(m) => setD((x) => ({ ...x, length: Math.max(1, x.length - stepFor(m)) }))}>
                    −
                  </HoldButton>
                  <HoldButton label="Longer" onStep={(m) => setD((x) => ({ ...x, length: x.length + stepFor(m) }))}>
                    +
                  </HoldButton>
                </div>
                <small className="hint">
                  Steps by {units === 'in' ? '⅛″' : '1 mm'} · Shift for {units === 'in' ? '1″' : '10 mm'} · hold to repeat
                </small>
              </div>
              <div className="two-col">
                <label className="field">
                  <span>Width</span>
                  <LengthInput value={d.width} units={units} min={1} readOnly={locked} onCommit={(v) => setD({ ...d, width: v })} testId="np-width" />
                </label>
                <label className="field">
                  <span>Thickness</span>
                  <LengthInput value={d.thickness} units={units} min={1} readOnly={locked} onCommit={(v) => setD({ ...d, thickness: v })} testId="np-thickness" />
                </label>
              </div>
              {locked ? (
                <p className="hint row">
                  <Icon name="lock" size={16} /> Set by {stockName} stock.{' '}
                  <button className="link-btn" onClick={() => setD({ ...d, unlocked: true })}>
                    Rip to a custom size
                  </button>
                </p>
              ) : (
                <p className="hint">Any size you like — it’s your stock.</p>
              )}
              <div className="two-col">
                <label className="field">
                  <span>Material</span>
                  <div className="select-wrap">
                    <Swatch top={look.top} side={look.side} front={look.front} />
                    <select value={d.material} onChange={(e) => setD({ ...d, material: e.target.value })}>
                      {Object.entries(MATERIALS).map(([k, m]) => (
                        <option key={k} value={k}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    <Icon name="chevronDown" size={18} />
                  </div>
                </label>
                <div className="field">
                  <span>Quantity</span>
                  <Stepper label="Quantity" value={d.qty} min={1} max={50} onChange={(v) => setD({ ...d, qty: v })} testId="np-qty" />
                </div>
              </div>
            </div>
            <div className="np-preview">
              <IsoBox size={[d.length, d.thickness, d.width]} material={d.material} width={220} height={196} label={`Preview of ${d.name}`} />
            </div>
          </div>
        </div>
        <div className="dialog-foot">
          <span className="soft small grow hide-phone">{summary}</span>
          <button className="btn big" onClick={close}>
            Cancel
          </button>
          <button className="btn big primary" onClick={add} data-testid="np-add">
            Add {d.qty} {d.qty === 1 ? 'part' : 'parts'}
          </button>
        </div>
      </div>
    </div>
  );
}
