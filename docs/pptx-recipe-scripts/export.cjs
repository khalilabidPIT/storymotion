// Runs ipresent's PowerPoint exporter (server/pptx-export.cjs) on the converted deck.
const fs = require('node:fs');
const REPO = 'D:/ipresent';
require(REPO + '/server/log.cjs').setSilent(true);
const { exportPptx } = require(REPO + '/server/pptx-export.cjs');
const mode = process.argv[2] || 'editable';
const html = fs.readFileSync('C:/tmp/kgdeck/out/export_deck.html', 'utf8');
const out = process.argv[3] || 'C:/Users/Khalil_ABID/Downloads/Connect2_Migration_Factory_' + mode + '.pptx';
const ac = new AbortController();
exportPptx({ html, title: 'Connect 2.0 Migration Factory', mode }, ac.signal, (p) => {
  if (p && p.total) process.stdout.write('\r' + p.done + '/' + p.total);
}).then(({ file, report }) => {
  fs.writeFileSync(out, file);
  console.log('\nwritten', out, Math.round(file.length / 1024) + ' KB');
  console.log(JSON.stringify(report).slice(0, 1500));
}).catch((e) => { console.error('\nFAILED', e && e.stack || e); process.exit(1); });
