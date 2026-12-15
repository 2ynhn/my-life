const { chromium } = require('playwright'); const fs = require('fs');
(async () => { const b = await chromium.launch();
  for (const [svg, png, bg, scale] of [['amber-mark.svg','amber-mark.png','transparent',4],['amber-wordmark-light.svg','amber-wordmark-light.png','#faf6ef',4],['amber-wordmark-dark.svg','amber-wordmark-dark.png','#1f1b16',4]]) {
    const src = fs.readFileSync(process.argv[2] + '/' + svg, 'utf8');
    const p = await b.newPage({ deviceScaleFactor: scale });
    await p.setContent(`<html><body style="margin:0;background:${bg}">${src}</body></html>`);
    const el = await p.$('svg'); await el.screenshot({ path: process.argv[2] + '/' + png, omitBackground: bg === 'transparent' }); }
  await b.close(); })();
