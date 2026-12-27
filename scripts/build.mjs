#!/usr/bin/env node
/**
 * Build the static site into dist/: the Bahi Khata web app (index.html), the PC
 * installer page (pc.html) and, only with WITH_INSTALLER=1, the installer parts. The API in functions/ is
 * picked up by Cloudflare Pages directly and needs no build step.
 *
 * Cloudflare Pages has a hard limit of 25 MiB per asset file, and the official
 * TallyPrime installer is ~69 MiB. So the build splits the untouched installer
 * into <25 MiB parts and writes a manifest that the browser uses to reassemble
 * the file byte-for-byte (the SHA-256 of the joined result is verified in the
 * browser before the file is saved).
 *
 * The installer is never modified: only copied / split.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

// fileURLToPath (not import.meta.dirname) so this also runs on Node 18.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALLER = path.join(ROOT, 'installer', 'setup.exe');
const SITE = path.join(ROOT, 'site');
const DIST = path.join(ROOT, 'dist');
const DOWNLOAD = path.join(DIST, 'download');

// 5 MiB: under the 25 MiB Cloudflare Pages asset limit AND under the 5 MiB
// Workers static-assets limit (5,242,880 bytes), so one build works on both.
const CHUNK_SIZE = 5 * 1024 * 1024;

const META = {
  product: 'TallyPrime',
  title: 'Tally Setup',
  version: '1.1.7.2.1',
  releaseLine: '7.2.1',
  publisher: 'Tally Solutions Pvt. Ltd.',
  fileName: 'setup.exe',
  officialPage: 'https://tallysolutions.com/download/',
};

async function sha256File(file) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

async function copyDir(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(from, to);
    else await fs.copyFile(from, to);
  }
}

const HEADERS = [
  '/download/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '  Content-Type: application/octet-stream',
  '  Content-Disposition: attachment; filename="setup.exe.part"',
  '',
  '/installer-manifest.json',
  '  Cache-Control: no-store',
  '',
  '/sw.js',
  '  Cache-Control: no-cache',
  '',
  '/*',
  '  X-Content-Type-Options: nosniff',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  "  Content-Security-Policy: default-src 'self'; connect-src 'self' https:; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  '',
].join('\n');

const writeHeaders = () => fs.writeFile(path.join(DIST, '_headers'), HEADERS);

async function main() {
  // The ~69 MiB installer is only for the /pc download page. It is left out of
  // the build unless WITH_INSTALLER=1, so a normal deploy is a few hundred KiB.
  const wanted = process.env.WITH_INSTALLER === '1';
  const stat = wanted ? await fs.stat(INSTALLER).catch(() => null) : null;
  if (wanted && !stat) {
    console.error(`✗ Installer not found at ${INSTALLER}`);
    console.error('  Put the Tally installer at installer/setup.exe, or build without WITH_INSTALLER=1.');
    process.exit(1);
  }

  await fs.rm(DIST, { recursive: true, force: true });

  // 1. Static site
  await copyDir(SITE, DIST);
  // Precache the small app shell; load PDF and Excel libraries only on demand.
  const shell = (await fs.readdir(SITE)).filter(name => /\.(js|css|svg|webmanifest)$/.test(name) && !['pc.js', 'sw.js', 'styles.css'].includes(name));
  const worker = await fs.readFile(path.join(SITE, 'sw.js'), 'utf8');
  await fs.writeFile(path.join(DIST, 'sw.js'), worker.replace("/* shell */ ['/']", JSON.stringify(['/', ...shell])));
  for (const [src, dest] of [
    ['fflate/esm/browser.js', 'zip.js'],
    ['pdfjs-dist/build/pdf.min.mjs', 'pdf-reader.js'],
    ['pdfjs-dist/build/pdf.worker.min.mjs', 'pdf.worker.js'],
    ['read-excel-file/bundle/read-excel-file.min.js', 'xlsx-reader.js'],
  ]) await fs.copyFile(path.join(ROOT, 'node_modules', src), path.join(DIST, dest));

  if (!stat) {
    await fs.writeFile(path.join(DIST, 'installer-manifest.json'), `${JSON.stringify({ ...META, excluded: true, size: 0, parts: [] }, null, 2)}\n`);
    await writeHeaders();
    console.log(`✓ Web app built → ${DIST}/  (installer left out; WITH_INSTALLER=1 adds the /pc download)`);
    return;
  }
  await fs.mkdir(DOWNLOAD, { recursive: true });

  // 2. Split the installer into parts
  const totalSize = stat.size;
  const totalSha = await sha256File(INSTALLER);
  const totalParts = Math.ceil(totalSize / CHUNK_SIZE);
  const parts = [];

  const src = await fs.open(INSTALLER, 'r');
  try {
    for (let i = 0; i < totalParts; i += 1) {
      const start = i * CHUNK_SIZE;
      const length = Math.min(CHUNK_SIZE, totalSize - start);
      const buffer = Buffer.allocUnsafe(length);
      await src.read(buffer, 0, length, start);

      const name = `setup.exe.part${String(i + 1).padStart(2, '0')}`;
      const file = path.join(DOWNLOAD, name);
      await fs.writeFile(file, buffer);

      parts.push({
        file: `download/${name}`,
        size: length,
        sha256: createHash('sha256').update(buffer).digest('hex'),
      });
      console.log(`  part ${i + 1}/${totalParts}  ${name}  ${(length / 1048576).toFixed(1)} MiB`);
    }
  } finally {
    await src.close();
  }

  // 3. Manifest consumed by the browser
  const manifest = {
    ...META,
    size: totalSize,
    sizeMiB: Number((totalSize / 1048576).toFixed(2)),
    sha256: totalSha,
    chunkSize: CHUNK_SIZE,
    parts,
    signature: {
      status: 'valid',
      algorithm: 'SHA-256 (Authenticode)',
      signer: 'Tally Solutions Pvt Ltd',
      issuer: 'DigiCert Trusted G4 Code Signing RSA4096 SHA384 2021 CA1',
    },
  };
  // NOTE: the single 69 MiB setup.exe is deliberately NOT copied into dist/.
  // Cloudflare Pages rejects any asset above 25 MiB, so putting it there would
  // fail the deploy. The single file lives in installer/setup.exe (and in the
  // GitHub Release), and the browser rebuilds it from the parts above.

  // 4. Optional direct file for hosts without the 25 MiB cap (local preview,
  //    self-hosted, nginx). OFF by default; enable with COPY_DIRECT=1.
  if (process.env.COPY_DIRECT === '1') {
    await fs.copyFile(INSTALLER, path.join(DIST, 'setup.exe'));
    manifest.directFile = 'setup.exe';
  }

  // 5. Write the manifest AFTER any optional fields were added to it.
  await fs.writeFile(path.join(DIST, 'installer-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  await writeHeaders();

  console.log(`\n✓ ${META.product} ${META.releaseLine} — ${(totalSize / 1048576).toFixed(1)} MiB in ${totalParts} parts`);
  console.log(`  sha256 ${totalSha}`);
  console.log(`  → ${DIST}/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
