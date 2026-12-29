// node render.cjs → 결과 화면 진열용 음식 그림(옆에서 살짝 내려다본 모양)을 SVG로 쓰고 투명 PNG로 굽는다.
// webp 변환: python3 -c "import glob; from PIL import Image; [Image.open(f).save(f[:-3]+'webp',quality=90,method=6) for f in glob.glob('*.png')]" && rm *.png
const { createRequire } = require('module');
const fs = require('fs');
const { chromium } = createRequire('/opt/node-tools/')('playwright');

const svg = (w, h, body) => ({ w, h, text: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>` });
const grad = (id, stops, dir = 'x1="0" y1="0" x2="0" y2="1"') => `<linearGradient id="${id}" ${dir}>${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>`;
const dots = (list, fill, opacity = 1) => `<g fill="${fill}" opacity="${opacity}">${list.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>`;

// 찹쌀떡: 말랑하게 퍼진 반구 + 흰 가루
const CAKE = 'M10 86 C6 48 38 10 82 10 C126 10 154 48 150 86 C148 108 122 116 80 116 C38 116 12 108 10 86Z';
const POWDER = [[40, 46, 5], [58, 58, 3.4], [104, 46, 4.4], [122, 62, 3.6], [84, 64, 3], [30, 68, 3.4], [70, 42, 3.6], [98, 70, 3.2], [134, 80, 3], [50, 78, 2.8]];
const cake = (c) => svg(160, 124, `<defs><radialGradient id="b" cx=".38" cy=".2" r=".95"><stop offset="0" stop-color="${c.hi}"/><stop offset=".5" stop-color="${c.mid}"/><stop offset="1" stop-color="${c.low}"/></radialGradient><clipPath id="k"><path d="${CAKE}"/></clipPath></defs>
<path d="${CAKE}" fill="url(#b)"/><g clip-path="url(#k)"><path d="M4 92 Q80 126 156 92 V130 H4Z" fill="${c.shade}" opacity=".5"/><ellipse cx="84" cy="22" rx="50" ry="20" fill="#fff" opacity=".5"/>${dots(POWDER, '#fff', 0.62)}<path d="M26 60 Q34 30 66 20" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" opacity=".85"/></g>
<path d="${CAKE}" fill="none" stroke="${c.line}" stroke-width="5" stroke-linejoin="round"/>`);

// 패티: 윗면 격자 자국 + 도톰한 옆면. 익은 정도마다 색이 다르다.
const PATTY = 'M8 52 C8 24 46 10 95 10 C144 10 182 24 182 52 L180 78 C176 104 138 116 95 116 C52 116 14 104 10 78Z';
const patty = (c, extra = '') => svg(190, 126, `<defs>${grad('s', c.side)}${grad('t', c.top, 'x1="0" y1="0" x2=".6" y2="1"')}<clipPath id="k"><ellipse cx="95" cy="51" rx="84" ry="38"/></clipPath></defs>
<path d="${PATTY}" fill="url(#s)"/>${dots([[26, 86, 5], [52, 100, 6], [84, 104, 5], [116, 105, 6], [146, 97, 5], [168, 84, 5], [68, 95, 3], [132, 92, 3]], c.crumb, 0.7)}
<ellipse cx="95" cy="51" rx="84" ry="38" fill="url(#t)"/><g clip-path="url(#k)"><g stroke="${c.mark}" stroke-width="8" stroke-linecap="round">${[-60, -28, 4, 36, 68, 100].map((x) => `<path d="M${x + 20} 96 L${x + 74} 6"/>`).join('')}</g><path d="M26 44 Q46 20 92 18" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity="${c.shine}"/></g>${extra}
<path d="${PATTY}" fill="none" stroke="${c.line}" stroke-width="5" stroke-linejoin="round"/>`);
const BUTTER = `<path d="M62 58 Q54 46 74 42 L112 36 Q138 38 134 52 Q140 64 120 66 Q112 78 100 68 Q72 72 62 58Z" fill="#ffd95e"/><path d="M78 40 L108 34 L122 44 L92 52Z" fill="#fff0a8"/><path d="M78 40 L92 52 L92 62 L78 49Z" fill="#f2bd3a"/><path d="M92 52 L122 44 L122 53 L92 62Z" fill="#ffd34d"/>${dots([[50, 40, 3], [142, 44, 3], [60, 70, 3], [126, 74, 3], [104, 26, 3]], '#5f9a3c')}`;

// 채소 단면: 도마에 눕힌 도톰한 조각
const COIN = 'M7 40 C7 20 36 8 70 8 C104 8 133 20 133 40 L133 56 C133 76 104 88 70 88 C36 88 7 76 7 56Z';
const coin = (c, inside) => svg(140, 96, `<defs>${grad('s', c.side)}${grad('t', c.top, 'x1="0" y1="0" x2=".5" y2="1"')}</defs><path d="${COIN}" fill="url(#s)"/><ellipse cx="70" cy="40" rx="60" ry="30" fill="${c.rim}"/><ellipse cx="70" cy="40" rx="53" ry="25.5" fill="url(#t)"/>${inside}<path d="M24 34 Q36 20 62 17" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".7"/><path d="${COIN}" fill="none" stroke="${c.line}" stroke-width="4.5" stroke-linejoin="round"/>`);
const ring = (n, rx, ry, make) => Array.from({ length: n }, (_, i) => { const a = i / n * Math.PI * 2; return make(70 + Math.cos(a) * rx, 40 + Math.sin(a) * ry, a * 180 / Math.PI); }).join('');

// 라테 잔: 옆에서 내려다본 초록 잔 + 받침. 커피 윗면(가운데 126,60 · 반지름 88×42)에 직접 그린 그림을 얹는다.
const cup = svg(270, 206, `<defs>${grad('c', ['#4fae7e', '#2c8159', '#1c6444'], 'x1="0" y1="0" x2="1" y2=".4"')}${grad('p', ['#fffaf0', '#dfcfae'])}<radialGradient id="l" cx=".5" cy=".4" r=".7"><stop offset="0" stop-color="#c98a55"/><stop offset=".75" stop-color="#ad6b3a"/><stop offset="1" stop-color="#8a4f28"/></radialGradient></defs>
<ellipse cx="126" cy="172" rx="118" ry="29" fill="#b99c6c"/><ellipse cx="126" cy="166" rx="118" ry="29" fill="url(#p)" stroke="#8a6a3e" stroke-width="4"/><ellipse cx="126" cy="164" rx="76" ry="16" fill="#cbb78f" opacity=".7"/>
<path d="M214 74 C262 62 270 116 226 128 C214 132 204 130 200 126" fill="none" stroke="#174f36" stroke-width="25" stroke-linecap="round"/><path d="M214 74 C262 62 270 116 226 128 C214 132 204 130 200 126" fill="none" stroke="#3c9a6c" stroke-width="16" stroke-linecap="round"/>
<path d="M26 60 C28 124 62 172 126 172 C190 172 224 124 226 60Z" fill="url(#c)" stroke="#174f36" stroke-width="5" stroke-linejoin="round"/><path d="M46 104 C54 130 68 146 86 154" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" opacity=".45"/>
<ellipse cx="126" cy="60" rx="100" ry="50" fill="#fff6e2" stroke="#174f36" stroke-width="5"/><ellipse cx="126" cy="61" rx="88" ry="42" fill="url(#l)"/>`);

// 음료: 잔 위로 나오는 빨대와 과일, 윗면, 얼음, 넘쳤을 때의 웅덩이
const straw = svg(60, 220, `<defs><clipPath id="k"><path d="M22 214 L38 214 L44 8 L28 6Z"/></clipPath></defs><path d="M22 214 L38 214 L44 8 L28 6Z" fill="#fffaf0"/><g clip-path="url(#k)" stroke="#d9534a" stroke-width="13">${[0, 36, 72, 108, 144, 180, 216].map((y) => `<path d="M10 ${y + 14} L56 ${y - 10}"/>`).join('')}</g><path d="M22 214 L38 214 L44 8 L28 6Z" fill="none" stroke="#7c3b2c" stroke-width="4" stroke-linejoin="round"/>`);
const wedge = (c) => svg(110, 110, `<circle cx="55" cy="55" r="50" fill="${c.peel}" stroke="${c.line}" stroke-width="4"/><circle cx="55" cy="55" r="41" fill="#fff8e4"/><g fill="${c.flesh}">${Array.from({ length: 8 }, (_, i) => `<path transform="rotate(${i * 45} 55 55)" d="M55 49 L43 24 Q55 16 67 24Z" stroke="${c.flesh}" stroke-width="3" stroke-linejoin="round"/>`).join('')}</g><path d="M22 42 Q30 24 46 18" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".7"/>`);
const berry = svg(110, 110, `<path d="M55 104 C22 86 10 56 22 38 C34 22 76 22 88 38 C100 56 88 86 55 104Z" fill="#e8425a" stroke="#8e1f33" stroke-width="4" stroke-linejoin="round"/>${dots([[36, 52, 3], [55, 48, 3], [74, 52, 3], [44, 68, 3], [66, 68, 3], [55, 84, 3]], '#ffe08a')}<path d="M55 34 L34 14 L50 20 L55 6 L62 20 L78 14Z" fill="#5fa047" stroke="#38692a" stroke-width="4" stroke-linejoin="round"/><path d="M28 52 Q28 42 36 38" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".75"/>`);
const liquid = (c) => svg(220, 44, `<ellipse cx="110" cy="22" rx="106" ry="18" fill="${c.top}" stroke="${c.edge}" stroke-width="3"/><ellipse cx="86" cy="17" rx="52" ry="6" fill="#fff" opacity=".45"/>`);
const ice = svg(90, 84, `<path d="M12 26 L46 10 L80 24 L78 62 L46 78 L14 62Z" fill="#fff" opacity=".5"/><path d="M12 26 L46 10 L80 24 L46 40Z" fill="#fff" opacity=".6"/><path d="M12 26 L46 40 L80 24 M46 40 L46 78 M12 26 L46 10 L80 24 L78 62 L46 78 L14 62Z" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round" opacity=".85"/>`);
const puddle = (c) => svg(400, 90, `<path d="M24 50 C10 24 74 26 104 16 C160 2 214 14 262 12 C318 10 352 26 376 38 C400 54 360 74 306 74 C262 88 196 82 150 82 C96 84 34 78 24 50Z" fill="${c.body}" stroke="${c.edge}" stroke-width="4"/><path d="M58 44 Q110 26 176 28" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".6"/><ellipse cx="326" cy="44" rx="22" ry="6" fill="#fff" opacity=".45"/>`);
const drip = (c) => svg(300, 150, `<path d="M10 22 C60 34 240 34 290 22 L290 60 Q288 78 278 78 Q268 78 268 60 L266 48 Q258 42 250 50 L248 104 Q244 124 234 124 Q224 124 222 104 L220 52 Q190 46 160 48 L158 66 Q154 78 146 78 Q138 78 136 66 L134 48 Q104 46 82 52 L80 120 Q76 140 65 140 Q54 140 52 120 L50 50 Q42 42 34 48 L32 74 Q30 88 21 88 Q12 88 11 74Z" fill="${c.body}" stroke="${c.edge}" stroke-width="4" stroke-linejoin="round"/><path d="M61 70 V112 M230 66 V98" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".55"/>`);
const JUICE = {
  berry: { body: '#ee5b86', top: '#ff94b0', edge: '#b3345c' },
  citrus: { body: '#ffa63a', top: '#ffcb77', edge: '#c06d12' },
  lime: { body: '#a5cf3f', top: '#d0ea85', edge: '#648a1c' },
};

// 완성한 주문에 꽂는 깃발
const flag = svg(100, 150, `<path d="M22 146 L26 8" stroke="#7b4b1f" stroke-width="9" stroke-linecap="round"/><path d="M22 146 L26 8" stroke="#e9c18a" stroke-width="4" stroke-linecap="round"/><path d="M28 14 L92 32 L27 62Z" fill="#2c8159" stroke="#174f36" stroke-width="4.5" stroke-linejoin="round"/><path d="M36 25 L62 32" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".6"/>`);

const art = {
  cake_white: cake({ hi: '#ffffff', mid: '#fdf6ea', low: '#e6d3b8', shade: '#d3b48e', line: '#8a5a34' }),
  cake_pink: cake({ hi: '#ffeef0', mid: '#fbb9c3', low: '#e88797', shade: '#cf6377', line: '#94404f' }),
  cake_green: cake({ hi: '#eef6d2', mid: '#b4d183', low: '#82a855', shade: '#5f863c', line: '#4a6a2c' }),
  patty_raw: patty({ side: ['#e58a86', '#c25a5c'], top: ['#f7b0a8', '#e2807d'], crumb: '#f8c6bd', mark: '#d9706e', line: '#8c3438', shine: 0.5 }),
  patty_cooked: patty({ side: ['#a9643a', '#7c4323'], top: ['#cf8a55', '#a9653a'], crumb: '#c98a5a', mark: '#6e3a1e', line: '#4e2813', shine: 0.35 }),
  patty_perfect: patty({ side: ['#a9643a', '#7c4323'], top: ['#d9935a', '#b06a3c'], crumb: '#d49a66', mark: '#6e3a1e', line: '#4e2813', shine: 0.5 }, BUTTER),
  patty_burned: patty({ side: ['#4b4039', '#2c2521'], top: ['#5e524a', '#3a312c'], crumb: '#6d6057', mark: '#211b18', line: '#171210', shine: 0.12 }),
  coin_cucumber: coin({ side: ['#4f9440', '#2f6a2a'], top: ['#eaf6c2', '#c2e08c'], rim: '#5da24a', line: '#28551f' }, ring(9, 27, 12, (x, y, a) => `<ellipse cx="${x}" cy="${y}" rx="7" ry="3" transform="rotate(${a} ${x} ${y})" fill="#fbffe6" stroke="#9cc566" stroke-width="1.5"/>`)),
  coin_carrot: coin({ side: ['#f08a2c', '#cb6413'], top: ['#ffb45c', '#f7913a'], rim: '#f29a45', line: '#9a4710' }, `<ellipse cx="70" cy="40" rx="23" ry="11" fill="#ffcf86"/>${ring(10, 36, 17, (x, y) => `<circle cx="${x}" cy="${y}" r="2.6" fill="#ffd698"/>`)}`),
  coin_daikon: coin({ side: ['#f3f1e2', '#cfcfb2'], top: ['#ffffff', '#edeedd'], rim: '#dfe8c0', line: '#7e8a5c' }, `<ellipse cx="70" cy="40" rx="34" ry="16" fill="none" stroke="#dfe2cb" stroke-width="3"/>${ring(12, 20, 9, (x, y) => `<circle cx="${x}" cy="${y}" r="1.8" fill="#d5dac0"/>`)}`),
  latte_cup: cup,
  pour_straw: straw,
  pour_ice: ice,
  garnish_berry: berry,
  garnish_citrus: wedge({ peel: '#ff9d2e', flesh: '#ffb851', line: '#b8650f' }),
  garnish_lime: wedge({ peel: '#6fae35', flesh: '#b9dc62', line: '#47761d' }),
  serve_flag: flag,
};
for (const [name, c] of Object.entries(JUICE)) Object.assign(art, { [`juice_top_${name}`]: liquid(c), [`juice_puddle_${name}`]: puddle(c), [`juice_drip_${name}`]: drip(c) });

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  for (const [name, { w, h, text }] of Object.entries(art)) {
    fs.writeFileSync(`${__dirname}/${name}.svg`, text);
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${text}`);
    await page.screenshot({ path: `${__dirname}/${name}.png`, omitBackground: true });
  }
  await browser.close();
})();
