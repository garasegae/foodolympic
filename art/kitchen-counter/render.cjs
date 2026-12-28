// counter.svg → counter.png(투명, 2배). webp 변환: python3 -c "from PIL import Image; Image.open('counter.png').save('counter.webp',quality=88,method=6)"
const { createRequire } = require('module');
const { chromium } = createRequire('/opt/node-tools/')('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 720, height: 680 }, deviceScaleFactor: 2 });
  await page.setContent(`<style>body{margin:0}</style>${require('fs').readFileSync(__dirname + '/counter.svg', 'utf8')}`);
  await page.screenshot({ path: __dirname + '/counter.png', omitBackground: true });
  await browser.close();
})();
