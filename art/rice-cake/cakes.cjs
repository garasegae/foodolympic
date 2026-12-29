// node cakes.cjs → 결과 화면에 쌓는 떡 그림을 SVG에서 투명 PNG로 굽는다(옆에서 살짝 내려다본 모양).
// webp 변환: python3 -c "from PIL import Image; [Image.open(n+'.png').save(n+'.webp',quality=90,method=6) for n in ('white','pink','green')]"
const { createRequire } = require('module');
const fs = require('fs');
const { chromium } = createRequire('/opt/node-tools/')('playwright');

const BODY = 'M10 86 C6 48 38 10 82 10 C126 10 154 48 150 86 C148 108 122 116 80 116 C38 116 12 108 10 86Z';

// 찹쌀떡: 말랑하게 퍼진 반구 + 흰 가루
const mochi = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="124" viewBox="0 0 160 124">
<defs>
 <radialGradient id="b" cx=".38" cy=".2" r=".95"><stop offset="0" stop-color="${c.hi}"/><stop offset=".5" stop-color="${c.mid}"/><stop offset="1" stop-color="${c.low}"/></radialGradient>
 <clipPath id="k"><path d="${BODY}"/></clipPath>
</defs>
<path d="${BODY}" fill="url(#b)"/>
<g clip-path="url(#k)">
 <path d="M4 92 Q80 126 156 92 V130 H4Z" fill="${c.shade}" opacity=".5"/>
 <ellipse cx="84" cy="22" rx="50" ry="20" fill="#fff" opacity=".5"/>
 <g fill="#fff">${[[40,46,5],[58,58,3.4],[104,46,4.4],[122,62,3.6],[84,64,3],[30,68,3.4],[70,42,3.6],[98,70,3.2],[134,80,3],[50,78,2.8]].map(([x,y,r]) => `<circle cx="${x}" cy="${y}" r="${r}" opacity=".62"/>`).join('')}</g>
 <path d="M26 60 Q34 30 66 20" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" opacity=".85"/>
</g>
<path d="${BODY}" fill="none" stroke="${c.line}" stroke-width="5" stroke-linejoin="round"/></svg>`;

const cakes = {
  white: mochi({ hi: '#ffffff', mid: '#fdf6ea', low: '#e6d3b8', shade: '#d3b48e', line: '#8a5a34' }),
  pink: mochi({ hi: '#ffeef0', mid: '#fbb9c3', low: '#e88797', shade: '#cf6377', line: '#94404f' }),
  green: mochi({ hi: '#eef6d2', mid: '#b4d183', low: '#82a855', shade: '#5f863c', line: '#4a6a2c' }),
};
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 160, height: 124 }, deviceScaleFactor: 1 });
  for (const [name, svg] of Object.entries(cakes)) {
    fs.writeFileSync(`${__dirname}/${name}.svg`, svg);
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${svg}`);
    await page.screenshot({ path: `${__dirname}/${name}.png`, omitBackground: true });
  }
  await browser.close();
})();
