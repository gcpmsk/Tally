/**
 * Download + reassemble the installer in the browser.
 *
 * Cloudflare caps asset sizes (25 MiB on Pages, 5 MiB on Workers), so the
 * ~69 MiB installer is served as small parts. We fetch the parts, join them in
 * order, check the SHA-256 against the manifest, and only then hand the blob to
 * the browser as `setup.exe`.
 */

const $ = (id) => document.getElementById(id);

const ui = {
  btn: $('downloadBtn'),
  btnLabel: document.querySelector('#downloadBtn .btn-label'),
  btnSub: $('btnSub'),
  progress: $('progress'),
  fill: $('progressFill'),
  pct: $('progressText'),
  bytes: $('progressBytes'),
  status: $('status'),
  shaValue: $('shaValue'),
  shaBlock: $('shaBlock'),
  partsList: $('partsList'),
  factSize: $('factSize'),
  factVersion: $('factVersion'),
  factRelease: $('factRelease'),
  fileName: $('fileName'),
  copySha: $('copySha'),
  verifyPill: $('verifyPill'),
};

let manifest = null;

/* ── helpers ─────────────────────────────────────────────── */

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

function setStatus(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = `status${kind ? ` ${kind}` : ''}`;
}

function setProgress(done, total) {
  const pct = total ? Math.min(100, (done / total) * 100) : 0;
  ui.fill.style.width = `${pct}%`;
  ui.pct.textContent = `${pct.toFixed(0)}%`;
  ui.bytes.textContent = `${mb(done)} / ${mb(total)}`;
}

function hex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Constant-time-ish string compare (not security critical, just tidy). */
function sameHash(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ── manifest wiring ─────────────────────────────────────── */

async function loadManifest() {
  const res = await fetch('installer-manifest.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`manifest ${res.status}`);
  manifest = await res.json();

  // Builds leave the installer out unless WITH_INSTALLER=1, to keep deploys small and fast.
  if (manifest.excluded) {
    manifest = null;
    ui.btn.disabled = true;
    ui.btnLabel.textContent = 'Installer is deployment me nahi hai';
    ui.btnSub.textContent = 'Official: tallysolutions.com/download';
    setStatus('Is deployment me installer shamil nahi hai. Official site se download karein: https://tallysolutions.com/download/', 'bad');
    return;
  }

  ui.fileName.textContent = manifest.fileName;
  ui.factVersion.textContent = manifest.version;
  ui.factRelease.textContent = manifest.releaseLine;
  ui.factSize.textContent = `${mb(manifest.size)} · ${manifest.parts.length} parts`;
  ui.shaValue.textContent = manifest.sha256;
  ui.shaBlock.textContent = manifest.sha256;
  ui.btnSub.textContent = `${mb(manifest.size)} · ${manifest.parts.length} parts · SHA-256 verified`;
  ui.btnLabel.textContent = `Download ${manifest.fileName}`;

  ui.partsList.innerHTML = manifest.parts
    .map(
      (p, i) =>
        `<li><a href="${p.file}" download>setup.exe.part${String(i + 1).padStart(2, '0')}</a> ` +
        `<span class="size">${mb(p.size)} · sha256 ${p.sha256.slice(0, 16)}…</span></li>`,
    )
    .join('');

  ui.btn.disabled = false;
  setStatus('Ready. Download button dabayein — parts jodkar ek setup.exe ban jaayegi.');
}

/* ── the download ────────────────────────────────────────── */

async function fetchPart(url, onProgress) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);

  const total = Number(res.headers.get('content-length')) || 0;

  if (!res.body || !total) {
    // Fallback: no streaming support, read it whole.
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress(buf.byteLength);
    return buf;
  }

  const reader = res.body.getReader();
  const out = new Uint8Array(total);
  let offset = 0;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value, offset);
    offset += value.byteLength;
    onProgress(offset);
  }
  return offset === total ? out : out.subarray(0, offset);
}

async function download() {
  if (!manifest || ui.btn.disabled) return;

  ui.btn.disabled = true;
  ui.progress.hidden = false;
  ui.btnLabel.textContent = 'Downloading…';
  setStatus('Parts download ho rahe hain…');
  setProgress(0, manifest.size);

  const chunks = [];
  let done = 0;

  try {
    for (let i = 0; i < manifest.parts.length; i += 1) {
      const part = manifest.parts[i];
      ui.btnSub.textContent = `Part ${i + 1} of ${manifest.parts.length}`;
      const base = done;

      const bytes = await fetchPart(part.file, (loaded) => setProgress(base + loaded, manifest.size));

      // Verify each part as it lands, so a corrupt transfer is caught early.
      if (bytes.byteLength !== part.size) {
        throw new Error(`Part ${i + 1}: expected ${part.size} bytes, got ${bytes.byteLength}`);
      }
      chunks.push(bytes);
      done += bytes.byteLength;
      setProgress(done, manifest.size);
    }

    ui.btnLabel.textContent = 'Verifying SHA-256…';
    setStatus('SHA-256 check ho raha hai…');

    const all = new Uint8Array(done);
    let offset = 0;
    for (const c of chunks) {
      all.set(c, offset);
      offset += c.byteLength;
    }

    if (done !== manifest.size) {
      throw new Error(`Total size mismatch: ${done} ≠ ${manifest.size}`);
    }

    const digest = hex(await crypto.subtle.digest('SHA-256', all));

    if (!sameHash(digest, manifest.sha256)) {
      ui.verifyPill.textContent = 'checksum failed';
      ui.verifyPill.className = 'pill pill-bad';
      throw new Error(`SHA-256 mismatch — file delete kar dein aur dobara try karein.\n${digest}`);
    }

    // Save it
    const blob = new Blob([all], { type: 'application/vnd.microsoft.portable-executable' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = manifest.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);

    setProgress(manifest.size, manifest.size);
    setStatus(`✓ SHA-256 verified. ${manifest.fileName} save ho gaya — ab usse run karein (Run as administrator).`, 'ok');
    ui.btnLabel.textContent = `Download ${manifest.fileName} again`;
    ui.btnSub.textContent = `Verified · sha256 ${digest.slice(0, 16)}…`;
    ui.btn.disabled = false;
  } catch (err) {
    console.error(err);
    setStatus(`✗ ${err.message}`, 'bad');
    ui.btnLabel.textContent = 'Retry download';
    ui.btnSub.textContent = 'Kuch fail hua — dobara try karein';
    ui.btn.disabled = false;
  }
}

/* ── copy checksum ───────────────────────────────────────── */

ui.copySha.addEventListener('click', async () => {
  if (!manifest) return;
  try {
    await navigator.clipboard.writeText(manifest.sha256);
    ui.copySha.textContent = 'Copied';
    setTimeout(() => (ui.copySha.textContent = 'Copy'), 1500);
  } catch {
    ui.copySha.textContent = 'Copy failed';
  }
});

/* ── boot ────────────────────────────────────────────────── */

ui.btn.disabled = true;
ui.btnLabel.textContent = 'Download setup.exe';
setStatus('Manifest load ho raha hai…');

loadManifest().catch((err) => {
  console.error(err);
  ui.btn.disabled = true;
  setStatus(`✗ Manifest load nahi hua: ${err.message}`, 'bad');
});

ui.btn.addEventListener('click', download);
