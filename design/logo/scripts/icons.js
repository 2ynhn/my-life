// 앱 아이콘: 짙은 바탕 가운데 M 보석. [파일, 크기, 모서리 둥글기 비율, 보석 높이 비율]
const { chromium } = require('playwright'); const fs = require('fs');
const [dir, out] = process.argv.slice(2);
const mark = fs.readFileSync(dir + '/amber-mark.svg', 'utf8').replace(/width="\d+" height="\d+"/, 'width="100%" height="100%"');
const list = [['icon.png', 512, 0.22, 0.62], ['icon-192.png', 192, 0.22, 0.62], ['icon-512.png', 512, 0.22, 0.62],
              ['apple-icon.png', 180, 0, 0.6], ['icon-maskable-512.png', 512, 0, 0.5]];
(async () => { const b = await chromium.launch();
  for (const [name, size, r, k] of list) {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    const h = size * k, w = h * 910 / 930;
    await p.setContent(`<html><body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px;background:#1f1b16;border-radius:${size*r}px;display:flex;align-items:center;justify-content:center">
      <div style="width:${w}px;height:${h}px;margin-top:${size*0.03}px">${mark}</div></div></body></html>`);
    await p.screenshot({ path: out + '/' + name, omitBackground: r > 0 }); }
  await b.close(); })();
