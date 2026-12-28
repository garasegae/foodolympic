// node render.cjs → counter.svg, table.svg를 2배 크기 png로 굽는다.
// webp 변환: python3 -c "from PIL import Image; [Image.open(n+'.png').save(n+'.webp',quality=88,method=6) for n in ('counter','table')]"
const { createRequire } = require('module');
const { chromium } = createRequire('/opt/node-tools/')('playwright');
(async () => {
  const browser = await chromium.launch();
  for (const [name, height] of [['counter', 680], ['table', 1120]]) {
    const page = await browser.newPage({ viewport: { width: 720, height }, deviceScaleFactor: 2 });
    await page.setContent(`<style>body{margin:0}</style>${require('fs').readFileSync(`${__dirname}/${name}.svg`, 'utf8')}`);
    await page.screenshot({ path: `${__dirname}/${name}.png`, omitBackground: true });
  }
  await browser.close();
})();
