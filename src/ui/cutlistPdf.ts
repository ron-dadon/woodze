/**
 * Printable cut list (PDF). jsPDF is loaded only when asked for, so it adds
 * nothing to the app's startup. A4 portrait: title, date and units, a
 * picture of the model (from the 3D view), the parts table and the hardware.
 */
import type { CutList } from '../model/cutlist';
import { MATERIALS } from '../model/presets';
import { prettyLength } from '../model/units';
import type { Units } from '../model/types';

const fastenerName = (kind: string) => (kind === 'pocket' ? 'Pocket screw' : kind[0].toUpperCase() + kind.slice(1));

/** The 3D view as a JPEG (canvas keeps its drawing buffer), or null. */
function viewImage(): { data: string; w: number; h: number } | null {
  const c = document.querySelector<HTMLCanvasElement>('.viewport canvas');
  if (!c || !c.width || !c.height) return null;
  try {
    return { data: c.toDataURL('image/jpeg', 0.85), w: c.width, h: c.height };
  } catch {
    return null;
  }
}

export async function downloadCutListPdf(name: string, cl: CutList, units: Units) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210;
  const H = 297;
  const M = 15;
  let y = M;
  const len = (v: number) => prettyLength(v, units);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text(name, M, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text(`Cut list · ${new Date().toLocaleDateString()} · ${units === 'mm' ? 'millimetres' : 'inches'} · lengths include tenons and ends housed in dados`, M, y + 12);
  doc.setTextColor(0);
  y += 18;

  const img = viewImage();
  if (img) {
    const boxW = W - 2 * M;
    const boxH = 80;
    const s = Math.min(boxW / img.w, boxH / img.h);
    const iw = img.w * s;
    const ih = img.h * s;
    doc.addImage(img.data, 'JPEG', M + (boxW - iw) / 2, y, iw, ih);
    y += ih + 8;
  }

  // a table that continues on new pages, repeating its header
  const table = (title: string, head: string[], widths: number[], rows: string[][], alignRight: boolean[]) => {
    const rowH = 7;
    const header = () => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setFillColor(236, 231, 222);
      doc.rect(M, y, W - 2 * M, rowH, 'F');
      let x = M;
      head.forEach((h, i) => {
        doc.text(h, alignRight[i] ? x + widths[i] - 2 : x + 2, y + 4.8, { align: alignRight[i] ? 'right' : 'left' });
        x += widths[i];
      });
      y += rowH;
      doc.setFont('helvetica', 'normal');
    };
    if (y + 20 > H - M) {
      doc.addPage();
      y = M;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(title, M, y + 4);
    y += 8;
    header();
    rows.forEach((r, n) => {
      if (y + rowH > H - M) {
        doc.addPage();
        y = M;
        header();
      }
      if (n % 2) {
        doc.setFillColor(248, 246, 242);
        doc.rect(M, y, W - 2 * M, rowH, 'F');
      }
      let x = M;
      r.forEach((c, i) => {
        if (head[i] === 'Cut') {
          // a box to tick off pieces in the shop
          doc.setDrawColor(150);
          doc.rect(x + (widths[i] - 4) / 2, y + 1.5, 4, 4);
        } else {
          const text = doc.splitTextToSize(c, widths[i] - 4)[0] ?? '';
          doc.text(text, alignRight[i] ? x + widths[i] - 2 : x + 2, y + 4.8, { align: alignRight[i] ? 'right' : 'left' });
        }
        x += widths[i];
      });
      y += rowH;
    });
    y += 6;
  };

  table(
    'Parts',
    ['Qty', 'Name', 'Material', 'Length', 'Width', 'Thickness', 'Cut'],
    [12, 50, 34, 26, 22, 24, 12],
    cl.parts.map((r) => [String(r.qty), r.name, MATERIALS[r.material]?.label ?? r.material, len(r.length), len(r.width), len(r.thickness), '']),
    [true, false, false, true, true, true, false],
  );

  if (cl.fasteners.length)
    table(
      'Hardware',
      ['Qty', 'Fastener', 'Diameter', 'Length'],
      [12, 60, 40, 40],
      cl.fasteners.map((f) => [String(f.qty), fastenerName(f.kind), `Ø ${f.diameter} mm`, `${f.length} mm`]),
      [true, false, true, true],
    );

  doc.setFontSize(9);
  doc.setTextColor(110);
  doc.text(`${cl.jointCount} joints${cl.brokenJoints ? ` · ${cl.brokenJoints} broken` : ''} · made with Woodze`, M, Math.min(y + 2, H - M));

  doc.save(`${name.replace(/[^\w\- ]+/g, '').trim() || 'project'} cut list.pdf`);
}
