const puppeteer = require('D:/ipresent/node_modules/puppeteer-core');
(async () => {
  const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1600, height: 900 });
  await p.goto('file:///C:/tmp/kgdeck/out/export_deck.html#6', { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 2500));
  const out = await p.evaluate(() => {
    const st = document.getElementById('ipx-stage').getBoundingClientRect(), sc = st.width / 1600;
    const R = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round((r.left - st.left) / sc), y: Math.round((r.top - st.top) / sc), w: Math.round(r.width / sc), h: Math.round(r.height / sc) }; };
    const nodes = Array.from(document.querySelectorAll('.s6 .lnode circle')).map(R);
    const app = R(document.getElementById('s6app'));
    return { nodes, app };
  });
  console.log(JSON.stringify(out));
  await b.close();
})();
