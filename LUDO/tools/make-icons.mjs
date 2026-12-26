/* Render the Ludo app icon SVG to PNG icons with headless Chrome. No npm dependencies.
   Run: node tools/make-icons.mjs */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SVG = join(ROOT, 'assets', 'logo', 'ludo-icon.svg');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TARGETS = [
  { file: 'favicon-32.png', size: 32, bg: 'transparent' },
  { file: 'apple-touch-icon.png', size: 180, bg: '#2a1a8f' },
  { file: 'icon-192.png', size: 192, bg: 'transparent' },
  { file: 'icon-512.png', size: 512, bg: 'transparent' }
];

function pngSize(path) {
  const b = readFileSync(path);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

if (!existsSync(CHROME)) {
  console.error('Chrome not found at ' + CHROME + '. Set CHROME to your Chrome path.');
  process.exit(1);
}
const svgUri = pathToFileURL(SVG).href;
const tmp = mkdtempSync(join(tmpdir(), 'ludo-icons-'));
try {
  for (const t of TARGETS) {
    const out = join(ROOT, t.file);
    const html = join(tmp, t.file + '.html');
    const bg = t.bg === 'transparent' ? 'transparent' : t.bg;
    writeFileSync(html,
      '<!doctype html><html><head><style>html,body{margin:0;padding:0;width:' + t.size + 'px;height:' + t.size + 'px;overflow:hidden;background:' + bg + ';}' +
      'img{display:block;width:' + t.size + 'px;height:' + t.size + 'px;}</style></head>' +
      '<body><img src="' + svgUri + '"></body></html>');
    execFileSync(CHROME, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--default-background-color=' + (t.bg === 'transparent' ? '00000000' : '00000000'),
      '--window-size=' + t.size + ',' + t.size,
      '--screenshot=' + out,
      pathToFileURL(html).href
    ], { stdio: 'ignore', timeout: 60000 });
    if (!existsSync(out)) throw new Error('Missing output ' + out);
    const dim = pngSize(out);
    console.log(t.file + ' ' + dim.w + 'x' + dim.h + (dim.w === t.size && dim.h === t.size ? ' OK' : ' SIZE MISMATCH'));
  }
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}
