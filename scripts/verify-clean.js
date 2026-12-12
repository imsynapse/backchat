// Scans everything in dist/ (including inside the DMG, the zip and app.asar) for
// personal details of whoever runs the build: login name, full name, home folder,
// git name/email. Exits non-zero if anything is found. Run: npm run verify
const { execFileSync, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };

const needles = new Set();
const add = (s) => { if (s && s.length >= 3) needles.add(s); };
const info = os.userInfo();
add(info.username);
add(info.homedir);
if (process.platform === 'darwin') {
  const full = sh('id', ['-F']);
  add(full);
  full.split(/\s+/).forEach((p) => p.length >= 4 && add(p));
}
add(sh('git', ['config', '--get', 'user.name']));
add(sh('git', ['config', '--get', 'user.email']));
const terms = [...needles];
const bufs = terms.flatMap((t) => [Buffer.from(t, 'utf8'), Buffer.from(t, 'utf16le')]);

let hits = 0;
function scanFile(file, label) {
  let data;
  try { data = fs.readFileSync(file); } catch { return; }
  for (const b of bufs) if (data.includes(b)) { console.log(`  FOUND in ${label}`); hits++; return; }
}
function scanTree(dir, label) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const l = path.join(label, e.name);
    if (terms.some((t) => e.name.includes(t))) { console.log(`  FOUND in file name ${l}`); hits++; }
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) scanTree(p, l);
    else if (e.isFile()) {
      scanFile(p, l);
      if (e.name.endsWith('.asar')) scanAsar(p, l);
    }
  }
}
function scanAsar(file, label) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-asar-'));
  try {
    require('@electron/asar').extractAll(file, tmp);
    scanTree(tmp, label + '!');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
// com.apple.provenance (added by macOS 15+ to files written by command-line tools) and
// com.apple.macl (added once a file is opened in Finder) can't be removed. Both are opaque
// local IDs with no names or paths, and neither is sent when the file is uploaded.
function xattrs(target, skipRoot) {
  const out = sh('xattr', ['-lr', target]).split('\n')
    .filter((l) => l && !/com\.apple\.(provenance|macl):/.test(l) && !(skipRoot && l.startsWith(target + ': ')))
    .join('\n');
  if (out) { console.log(`  extended attributes left on ${path.basename(target)}:\n    ` + out.split('\n').slice(0, 5).join('\n    ')); hits++; }
}

console.log(`Checking dist/ for ${terms.length} personal terms (not printed)…`);
for (const f of fs.readdirSync(dist)) {
  const p = path.join(dist, f);
  if (f === 'builder-debug.yml' || f === 'builder-effective-config.yaml') { fs.rmSync(p); continue; } // local build logs
  if (fs.statSync(p).isDirectory()) { scanTree(p, f); continue; }
  scanFile(p, f);
  if (f.endsWith('.dmg')) {
    const mnt = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-dmg-'));
    execFileSync('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mnt, p], { stdio: 'ignore' });
    // (the volume root itself carries the volume-icon flag, so it's skipped)
    try { scanTree(mnt, f + '!'); xattrs(mnt, true); } finally { execFileSync('hdiutil', ['detach', mnt, '-force'], { stdio: 'ignore' }); }
  }
  if (f.endsWith('.zip')) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-zip-'));
    try { execFileSync('ditto', ['-x', '-k', p, tmp]); scanTree(tmp, f + '!'); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  if (f.endsWith('.deb')) {
    // .deb = ar archive holding control.tar.* (package info) and data.tar.* (the files)
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-deb-'));
    try {
      execFileSync('ar', ['x', p], { cwd: tmp });
      for (const part of fs.readdirSync(tmp).filter((n) => n.includes('.tar'))) {
        const out = path.join(tmp, part.split('.')[0]);
        fs.mkdirSync(out);
        execFileSync('tar', ['-xf', path.join(tmp, part), '-C', out]);
        const owners = sh('tar', ['-tvf', path.join(tmp, part)]);
        if (terms.some((t) => owners.includes(t))) { console.log(`  FOUND owner name in ${f}!${part}`); hits++; }
      }
      scanTree(tmp, f + '!');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  if (process.platform === 'darwin') {
    sh('xattr', ['-c', p]); // after mounting, which adds its own attributes
    xattrs(p);
  }
}
if (hits) { console.error(`✗ ${hits} problem(s) found`); process.exit(1); }
console.log('✓ No personal information found in the build output.');
