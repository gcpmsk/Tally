/** A4 PDFs (tax invoice, vouchers, ledger statement, reminders) made in the browser. Text is drawn on a canvas, so Hindi names work too. */

/** One JPEG per A4 page wrapped into a PDF file. */
export function jpegPdf(pages, format = '') {
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let size = 0;
  const push = (x) => {
    const bytes = typeof x === 'string' ? encoder.encode(x) : x;
    chunks.push(bytes);
    size += bytes.length;
  };
  const object = (n, dict, stream) => {
    offsets[n] = size;
    push(`${n} 0 obj\n${dict}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };
  push('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  pages.forEach(({ bytes, width, height }, i) => {
    const page = 3 + i * 3;
    const size = format.startsWith('A5') ? [420,595] : format.startsWith('Thermal') ? [227,842] : [595,842];
    const draw = `q ${size[0]} 0 0 ${size[1]} 0 0 cm /I Do Q`;
    object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.join(' ')}] /Resources << /XObject << /I ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`);
    object(page + 1, `<< /Length ${draw.length} >>`, draw);
    object(page + 2, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>`, bytes);
  });
  const start = size;
  const count = 3 + pages.length * 3;
  push(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(size);
  chunks.reduce((at, c) => (out.set(c, at), at + c.length), 0);
  return out;
}



/**
 * An A4 document drawn block by block (150 dpi). Blocks:
 *   { title, sub }                                   centred heading
 *   { columns: [{ lines, w, image, imageSize }] }    boxes side by side; a line is text or { text, bold, size }
 *   { table: { cols: [{ label, w, align }], rows, foot, size } }   ruled table; the header repeats on a new page;
 *                                                    a cell is text or { text, bold, align }
 *   { lines: [...] }                                 paragraphs      { sign: { left, right, image } }      { gap }
 * Widths (`w`) are shares of the page width. Long text wraps.
 */
export function drawSheet(blocks, { footer = '', format = '' } = {}) {
  const strip = format.startsWith('Thermal');
  const W = strip ? 474 : 1240, H = 1754, M = strip ? 18 : 70, CW = W - 2*M;
  const pages = [];
  let canvas;
  let ctx;
  let y;
  const font = (size, bold) => { ctx.font = `${bold ? 'bold ' : ''}${size}px sans-serif`; };
  const put = (value, x, at, { size = 21, bold = false, align = 'left', max } = {}) => {
    font(size, bold);
    ctx.textAlign = align;
    ctx.fillText(String(value ?? ''), x, at, max);
  };
  const finish = () => {
    put(`${footer}${footer ? ' · ' : ''}Page ${pages.length + 1}`, W / 2, H - 40, { size: 17, align: 'center' });
    pages.push({ width: W, height: H, bytes: Uint8Array.from(atob(canvas.toDataURL('image/jpeg', 0.88).split(',')[1]), (c) => c.charCodeAt(0)) });
  };
  const page = () => {
    if (canvas) finish();
    canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.5;
    y = M;
  };
  /** Starts a new page when `height` does not fit; true when it did. */
  const room = (height) => (y + height > H - M - 20 ? (page(), true) : false);
  const wrap = (value, width, size, bold) => {
    font(size, bold);
    const out = [];
    for (const part of String(value ?? '').split('\n')) {
      let line = '';
      for (const word of part.split(' ')) {
        const next = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(next).width > width) { out.push(line); line = word; } else line = next;
      }
      out.push(line);
    }
    return out;
  };
  const shares = (list) => {
    const total = list.reduce((t, c) => t + (c.w || 1), 0);
    let x = M;
    return list.map((c) => { const at = x; const width = ((c.w || 1) / total) * CW; x += width; return [at, width]; });
  };
  const fit = (image, x, top, size) => {
    const scale = Math.min(size / image.width, size / image.height);
    ctx.drawImage(image, x, top, image.width * scale, image.height * scale);
  };

  const draw = {
    title({ title, sub }) {
      room(90);
      put(title, W / 2, y + 30, { size: 32, bold: true, align: 'center' });
      y += 46;
      if (sub) { put(sub, W / 2, y + 14, { size: 19, align: 'center' }); y += 30; }
      y += 8;
    },
    columns({ columns }) {
      const at = shares(columns);
      const cells = columns.map((c, i) => {
        const size = c.image ? c.imageSize ?? 150 : 0;
        const rows = (c.lines ?? []).filter((l) => l != null && l !== false && l !== '').map((l) => (typeof l === 'string' ? { text: l } : l))
          .flatMap((l) => wrap(l.text, at[i][1] - 28 - (size ? size + 14 : 0), l.size ?? 21, l.bold).map((text) => ({ ...l, text })));
        return { ...c, size, rows, height: Math.max(rows.reduce((t, l) => t + Math.round((l.size ?? 21) * 1.4), 0), size) + 26 };
      });
      const height = Math.max(...cells.map((c) => c.height));
      room(height);
      cells.forEach((c, i) => {
        const [x, width] = at[i];
        ctx.strokeRect(x, y, width, height);
        let top = y + 12;
        for (const l of c.rows) {
          const size = l.size ?? 21;
          put(l.text, x + 14, top + size, l);
          top += Math.round(size * 1.4);
        }
        if (c.image) fit(c.image, x + width - c.size - 12, y + 12, c.size);
      });
      y += height;
    },
    table({ table: { cols, rows, foot = [], size = 20 } }) {
      const at = shares(cols);
      const lh = Math.round(size * 1.35);
      const cellOf = (c) => (c && typeof c === 'object' ? c : { text: c ?? '' });
      const line = (cells, bold, shade) => {
        const parts = cells.map((c, i) => {
          const cell = cellOf(c);
          const align = cell.align ?? cols[i].align ?? 'left';
          return { ...cell, align, bold: bold || cell.bold, lines: align === 'left' ? wrap(cell.text, at[i][1] - 16, size, bold || cell.bold) : [String(cell.text)] };
        });
        const height = Math.max(...parts.map((c) => c.lines.length)) * lh + 14;
        if (room(height) && !shade) head();
        if (shade) { ctx.fillStyle = '#e6e6e6'; ctx.fillRect(M, y, CW, height); ctx.fillStyle = '#000'; }
        parts.forEach((c, i) => {
          const [x, width] = at[i];
          ctx.strokeRect(x, y, width, height);
          const tx = c.align === 'right' ? x + width - 8 : c.align === 'center' ? x + width / 2 : x + 8;
          c.lines.forEach((t, n) => put(t, tx, y + 7 + size + n * lh, { size, bold: c.bold, align: c.align, max: width - 12 }));
        });
        y += height;
      };
      const head = () => line(cols.map((c) => ({ text: c.label, align: c.align === 'right' ? 'right' : 'center' })), true, true);
      room(lh * 3);
      head();
      rows.forEach((r) => line(r, false));
      foot.forEach((r) => line(r, true));
    },
    lines({ lines, size = 21, bold = false }) {
      for (const l of lines.filter((x) => x != null && x !== false && x !== '').map((x) => (typeof x === 'string' ? { text: x } : x))) {
        const s = l.size ?? size;
        for (const t of wrap(l.text, CW, s, l.bold ?? bold)) {
          room(s * 1.5);
          put(t, M, y + s + 4, { size: s, bold: l.bold ?? bold });
          y += Math.round(s * 1.45);
        }
      }
    },
    sign({ sign: { left = [], right = [], image } }) {
      room(210);
      const top = y + 14;
      if (image) fit(image, W - M - 220, top, 110);
      right.forEach((t, i) => put(t, W - M, (i ? top + 150 : top + 22) + (i > 1 ? (i - 1) * 28 : 0), { size: 20, bold: i === 0, align: 'right' }));
      left.forEach((t, i) => put(t, M, top + 150 + i * 28, { size: 20 }));
      y = top + 190;
    },
    gap({ gap }) { y += gap; },
  };

  page();
  for (const block of blocks.filter(Boolean)) draw[Object.keys(draw).find((k) => k in block)](block);
  finish();
  return pages;
}

/** The phone's share sheet (WhatsApp, email…) when it takes files, else a download. */
export async function sharePdf(name, bytes, toast) {
  const file = new File([bytes], name, { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  toast('PDF download ho gayi. WhatsApp / email me attach karein.');
}
