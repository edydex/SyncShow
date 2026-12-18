'use strict';
// Copies libre.show's window from the libre.church repository into this app:
//   cd ../libre.church && npm run build:desktop
//   node scripts/vendor-libre-show-ui.js [path-to-libre.church]
// The window is the same app as libre.show on the web; this app serves it from libreshow://app/.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const source = path.resolve(process.argv[2] || process.env.LIBRE_CHURCH_SOURCE || path.join(__dirname, '..', '..', 'libre.church'));
const built = path.join(source, 'dist-desktop');
if (!fs.existsSync(path.join(built, 'index.html'))) {
  console.error(`No built window in ${built}. Run "npm run build:desktop" in libre.church first.`);
  process.exit(1);
}
const target = path.join(__dirname, '..', 'assets', 'libre-show-ui');
fs.rmSync(target, { recursive: true, force: true });
fs.cpSync(built, target, { recursive: true });
for (const extra of ['manifest.webmanifest', 'robots.txt']) fs.rmSync(path.join(target, extra), { force: true });

const vendor = path.join(__dirname, '..', 'src', 'services', 'libre-show', 'vendor');
fs.mkdirSync(vendor, { recursive: true });
fs.writeFileSync(path.join(vendor, 'merge.mjs'),
  `// Copied from libre.church src/show/merge.js by scripts/vendor-libre-show-ui.js. Do not edit here.\n${fs.readFileSync(path.join(source, 'src', 'show', 'merge.js'), 'utf8')}`);

let commit = 'unknown';
try {
  commit = execFileSync('git', ['-C', source, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['-C', source, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim();
  if (dirty) commit += '+changes';
} catch { /* not a git checkout */ }
fs.writeFileSync(path.join(target, 'SOURCE_COMMIT'), `libre.church ${commit}\n`);
console.log(`libre.show window copied from libre.church ${commit}.`);
