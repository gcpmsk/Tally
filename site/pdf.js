/** Invoice PDF made in the browser. Text is drawn on a canvas, so Hindi names work too. */

/** One JPEG per A4 page wrapped into a PDF file. */
export function jpegPdf(pages) {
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
    const draw = 'q 595 0 0 842 0 0 cm /I Do Q';
    object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`);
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

const W = 1240;
const H = 1754;

/** { head: [], party: [], rows: [[item, hsn, qty, rate, gst, amount]], totals: [[label, value]], notes: [] } */
export function drawInvoice({ head, party, rows, totals, notes, logo, sign, qr, signer = '' }) {
  const pages = [];
  let canvas;
  let ctx;
  let y;
  const text = (value, x, { size = 24, bold = false, right = false, max = 1100 } = {}) => {
    ctx.font = `${bold ? 'bold ' : ''}${size}px sans-serif`;
    ctx.textAlign = right ? 'right' : 'left';
    ctx.fillText(String(value), x, y, max);
  };
  const finish = () => pages.push({ width: W, height: H, bytes: Uint8Array.from(atob(canvas.toDataURL('image/jpeg', 0.85).split(',')[1]), (c) => c.charCodeAt(0)) });
  const page = () => {
    if (canvas) finish();
    canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000';
    y = 90;
  };
  const line = (value, options, gap = 34) => {
    if (y > H - 80) page();
    text(value, 70, options);
    y += gap;
  };
  const row = (cells, bold) => {
    if (y > H - 80) page();
    [[70, 470], [560, 130], [830, 130, true], [970, 130, true], [1040, 70, true], [1170, 120, true]]
      .forEach(([x, max, right], i) => text(cells[i], x, { size: 22, bold, right, max }));
    y += 34;
  };
  /** Picture fitted in a box with its right edge at the margin. */
  const picture = (image, top, size, right = 1170) => {
    const scale = Math.min(size / image.width, size / image.height);
    ctx.drawImage(image, right - image.width * scale, top, image.width * scale, image.height * scale);
  };
  page();
  if (logo) picture(logo, 60, 170);
  if (qr) picture(qr, 50, 250, logo ? 980 : 1170);
  head.forEach((t, i) => line(t, i < 2 ? { size: i ? 36 : 28, bold: true } : {}, i < 2 ? 46 : 34));
  y += 16;
  party.forEach((t, i) => line(t, { bold: i === 0 }));
  y = Math.max(y + 20, qr ? 345 : logo ? 275 : 0); // the table starts below the pictures
  row(['Item', 'HSN', 'Qty', 'Rate', 'GST', 'Amount'], true);
  rows.forEach((r) => row(r));
  y += 16;
  totals.forEach(([label, value], i) => {
    if (y > H - 80) page();
    text(label, 900, { bold: i === totals.length - 1, right: true });
    text(value, 1170, { bold: i === totals.length - 1, right: true, max: 260 });
    y += 36;
  });
  y += 16;
  notes.forEach((t) => line(t, { size: 22 }));
  if (y > H - 260) page();
  if (sign) picture(sign, y, 140);
  y += sign ? 175 : 60;
  text(signer, 1170, { size: 22, right: true });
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
