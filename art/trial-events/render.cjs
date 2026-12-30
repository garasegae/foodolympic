// node render.cjs → 팝콘 잡기·재료 나누기·리듬 떡메(+보관 중인 푸딩 나르기) 그림을 SVG로 쓰고 투명 PNG로 굽는다. 화풍은 art/result-shelf와 같다.
// webp 변환: python3 -c "import glob; from PIL import Image; [Image.open(f).save(f[:-3]+'webp',quality=90,method=6) for f in glob.glob('*.png')]" && rm *.png
const { createRequire } = require('module');
const fs = require('fs');
const { chromium } = createRequire('/opt/node-tools/')('playwright');

const svg = (w, h, body) => ({ w, h, body, text: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>` });
const grad = (id, stops, dir = 'x1="0" y1="0" x2="0" y2="1"') => `<linearGradient id="${id}" ${dir}>${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>`;
const glow = (id, stops, at = 'cx=".4" cy=".3" r=".8"') => `<radialGradient id="${id}" ${at}>${stops.map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`).join('')}</radialGradient>`;
const at = (x, y, s, item, deg = 0) => `<g transform="translate(${x} ${y}) rotate(${deg}) scale(${s}) translate(${-item.w / 2} ${-item.h / 2})">${item.body}</g>`;

// 커스터드 푸딩: 아래가 넓은 몸통 + 흘러내리는 캐러멜
const BODY = 'M54 24 C40 60 26 104 16 138 C12 160 60 172 120 172 C180 172 228 160 224 138 C214 104 200 60 186 24Z';
const pudding = svg(240, 180, `<defs>${grad('pb', ['#fff0b0', '#ffd970', '#f2b440'])}${grad('pc', ['#a85a22', '#7a3a12'])}<clipPath id="pk"><path d="${BODY}"/></clipPath></defs>
<path d="${BODY}" fill="url(#pb)"/><g clip-path="url(#pk)"><path d="M150 20 C176 60 190 110 188 176 H240 V20Z" fill="#dd9a2c" opacity=".42"/><path d="M62 74 C52 100 46 120 42 140" fill="none" stroke="#fffbe0" stroke-width="12" stroke-linecap="round" opacity=".85"/></g>
<path d="M54 24 C52 8 86 6 120 6 C154 6 188 8 186 24 C190 38 194 52 192 62 C188 74 176 72 174 58 C170 48 160 50 158 62 C156 90 138 92 136 66 C132 52 118 52 114 64 C110 82 94 80 92 62 C88 50 78 52 74 66 C70 80 52 76 50 60 C49 48 52 36 54 24Z" fill="url(#pc)"/>
<ellipse cx="120" cy="22" rx="62" ry="12" fill="#c47a35" opacity=".8"/><path d="M76 20 Q98 12 122 13" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".75"/>
<path d="${BODY.slice(0, -1)}" fill="none" stroke="#7c4314" stroke-width="5" stroke-linejoin="round"/><path d="M54 24 C52 8 86 6 120 6 C154 6 188 8 186 24" fill="none" stroke="#5b2a0c" stroke-width="5" stroke-linecap="round"/>`);
// 맨 위 장식: 생크림 + 체리
const cherry = svg(110, 110, `<defs>${glow('cr', ['#ff8d86', '#e5383f', '#b31c2b'])}</defs>
<path d="M14 88 C6 70 22 62 32 64 C34 48 52 46 58 52 C70 44 86 52 82 64 C98 62 106 78 96 90 C84 104 26 104 14 88Z" fill="#fffaf0" stroke="#b08c62" stroke-width="4" stroke-linejoin="round"/><path d="M28 84 Q54 94 84 82" fill="none" stroke="#e4d2b4" stroke-width="5" stroke-linecap="round"/>
<path d="M58 34 C60 18 70 10 84 6" fill="none" stroke="#4f7a2c" stroke-width="5" stroke-linecap="round"/><circle cx="55" cy="48" r="20" fill="url(#cr)" stroke="#7d1420" stroke-width="4"/><path d="M44 44 Q47 36 54 35" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".85"/>`);
// 쓰러져 퍼진 푸딩
const splat = svg(300, 110, `<defs>${grad('sb', ['#ffe28a', '#f2b440'])}${grad('sc', ['#a85a22', '#7a3a12'])}</defs>
<path d="M12 78 C2 58 44 56 58 48 C66 26 104 34 122 26 C150 10 178 24 196 32 C222 26 244 40 248 54 C286 54 302 76 284 88 C262 106 190 98 150 102 C96 106 26 104 12 78Z" fill="url(#sb)" stroke="#7c4314" stroke-width="5" stroke-linejoin="round"/>
<path d="M86 48 C92 34 116 42 128 34 C150 20 176 32 190 40 C214 38 224 52 206 60 C186 60 184 74 166 70 C150 60 140 76 124 72 C104 74 80 64 86 48Z" fill="url(#sc)"/><path d="M34 72 Q52 60 72 60" fill="none" stroke="#fffbe0" stroke-width="8" stroke-linecap="round" opacity=".85"/><path d="M118 44 Q138 32 158 36" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".6"/>`);
// 도착 자리에 까는 매트
const mat = svg(400, 90, `<ellipse cx="200" cy="49" rx="194" ry="36" fill="#8f6a3a" opacity=".35"/><ellipse cx="200" cy="44" rx="194" ry="36" fill="#2c8159" stroke="#174f36" stroke-width="5"/><ellipse cx="200" cy="43" rx="174" ry="28" fill="none" stroke="#dff0cf" stroke-width="5" stroke-dasharray="16 11" stroke-linecap="round"/>`);

// 팝콘: 여러 겹으로 터진 덩어리. 테두리를 먼저 깔고 속을 덮어 한 덩어리로 보이게 한다.
const LOBES = [[62, 50, 27], [98, 40, 29], [128, 66, 26], [116, 100, 28], [78, 112, 27], [44, 86, 26], [86, 76, 30]];
const puff = (id, c, lobes = LOBES) => svg(170, 150, `<defs>${glow(id, c.fill)}</defs><g fill="${c.line}">${lobes.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r + 5}"/>`).join('')}</g><g fill="url(#${id})">${lobes.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>
<g fill="none" stroke="${c.fold}" stroke-width="5" stroke-linecap="round"><path d="M46 62 Q58 70 56 84"/><path d="M84 52 Q96 58 108 52"/><path d="M116 82 Q106 88 108 100"/><path d="M62 98 Q74 94 82 104"/></g><path d="M76 78 Q90 68 100 80 Q98 90 86 88 Q76 88 76 78Z" fill="${c.core}" opacity=".75"/><g fill="#fff" opacity="${c.shine}"><ellipse cx="52" cy="38" rx="9" ry="6" transform="rotate(-30 52 38)"/><ellipse cx="92" cy="24" rx="11" ry="6"/><ellipse cx="34" cy="78" rx="6" ry="8"/></g>${c.extra ?? ''}`);
const PLAIN = { fill: ['#ffffff', '#fff8e2', '#f3dfae'], line: '#a5772f', fold: '#e6c684', core: '#f5c552', shine: 0.9 };
const plain = puff('pf', PLAIN);
const plainB = puff('pg', PLAIN, [[54, 70, 28], [82, 42, 27], [116, 52, 28], [128, 88, 26], [98, 112, 29], [62, 106, 26], [90, 78, 30]]);
const STAR = (x, y, r) => `<path d="M${x} ${y - r} L${x + r * 0.26} ${y - r * 0.26} L${x + r} ${y} L${x + r * 0.26} ${y + r * 0.26} L${x} ${y + r} L${x - r * 0.26} ${y + r * 0.26} L${x - r} ${y} L${x - r * 0.26} ${y - r * 0.26}Z" fill="#fff" stroke="#b87410" stroke-width="2.5" stroke-linejoin="round"/>`;
const gold = puff('pd', { fill: ['#fff3b8', '#ffc93c', '#ef9a17'], line: '#8a4c06', fold: '#d9820f', core: '#c2620c', shine: 0.85, extra: STAR(134, 34, 19) + STAR(34, 116, 14) });
const burnt = puff('pe', { fill: ['#6e625a', '#443a34', '#2a2320'], line: '#120e0c', fold: '#1d1714', core: '#8d3b1b', shine: 0.12, extra: '<g fill="none" stroke="#5c544e" stroke-width="6" stroke-linecap="round" opacity=".75"><path d="M60 20 Q50 10 60 2"/><path d="M104 14 Q114 6 106 -4"/></g>' });
const kernel = svg(100, 90, `<defs>${glow('kn', ['#fff0a0', '#ffc02e', '#e08c10'])}</defs><path d="M50 8 C72 8 92 34 90 56 C88 76 70 84 50 84 C30 84 12 76 10 56 C8 34 28 8 50 8Z" fill="url(#kn)" stroke="#8a4c06" stroke-width="5"/><path d="M36 70 Q50 60 64 70 Q58 82 50 82 Q42 82 36 70Z" fill="#fff2cd"/><path d="M26 44 Q30 26 44 20" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".85"/>`);

// 위에서 본 팬 + 양쪽 손잡이
const pan = svg(700, 620, `<defs>${glow('pi', ['#4b545c', '#363d45', '#272d34'], 'cx=".45" cy=".4" r=".7"')}${grad('pr', ['#3b9168', '#1c6444'])}</defs>
<ellipse cx="350" cy="326" rx="296" ry="284" fill="#173a28" opacity=".28"/>
<g fill="none" stroke-linecap="round"><path d="M64 238 C4 246 4 374 64 382 M636 238 C696 246 696 374 636 382" stroke="#134631" stroke-width="42"/><path d="M64 238 C4 246 4 374 64 382 M636 238 C696 246 696 374 636 382" stroke="#2f8a60" stroke-width="28"/></g>
<ellipse cx="350" cy="310" rx="296" ry="288" fill="url(#pr)" stroke="#134631" stroke-width="7"/><ellipse cx="350" cy="312" rx="268" ry="260" fill="#1b2026"/><ellipse cx="350" cy="316" rx="260" ry="252" fill="url(#pi)"/>
<path d="M112 232 C146 134 236 78 330 74" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" opacity=".18"/><path d="M78 226 C112 122 214 46 320 38" fill="none" stroke="#c9f0d8" stroke-width="9" stroke-linecap="round" opacity=".7"/><path d="M560 432 C522 506 446 550 366 556" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" opacity=".08"/>`);

// 팝콘 통: 뒤판과 앞판 사이에 팝콘을 담는다.
const tubBack = svg(200, 210, '<ellipse cx="100" cy="30" rx="88" ry="22" fill="#a83227" stroke="#6d1c14" stroke-width="5"/><ellipse cx="100" cy="36" rx="76" ry="16" fill="#7a2119"/>');
const FRONT = 'M12 30 C20 58 180 58 188 30 L166 190 C160 206 40 206 34 190Z';
const tubFront = svg(200, 210, `<defs><clipPath id="tk"><path d="${FRONT}"/></clipPath>${grad('ts', ['#fff', '#173a28'], 'x1="0" y1="0" x2="1" y2="0"')}</defs><path d="${FRONT}" fill="#fff6e2"/><g clip-path="url(#tk)"><g fill="#dc4436"><path d="M4 20 L36 20 L54 210 L30 210Z"/><path d="M66 20 L92 20 L94 210 L74 210Z"/><path d="M116 20 L142 20 L130 210 L110 210Z"/><path d="M168 20 L200 20 L176 210 L150 210Z"/></g><path d="M130 20 H200 V210 H120Z" fill="#5a1b12" opacity=".14"/><path d="M34 60 L46 184" stroke="#fff" stroke-width="9" stroke-linecap="round" opacity=".5"/></g><path d="${FRONT}" fill="none" stroke="#6d1c14" stroke-width="5" stroke-linejoin="round"/>`);

// 재료 나누기: 나무 상자(뒤판·앞판 사이에 재료를 담는다)와 재료가 내려오는 벨트
const crateBack = svg(240, 200, '<path d="M20 12 H220 L228 96 H12Z" fill="#6b4122" stroke="#4a2a12" stroke-width="5" stroke-linejoin="round"/><path d="M30 22 H210 L214 90 H26Z" fill="#8a5a31"/><path d="M28 52 H212" stroke="#6b4122" stroke-width="5"/>');
const crateFront = (edge, tint) => svg(240, 200, `<defs>${grad('cf', ['#e2ac68', '#c88a47'])}</defs><path d="M6 66 H234 L222 190 Q221 196 214 196 H26 Q19 196 18 190Z" fill="url(#cf)" stroke="#5b3416" stroke-width="5" stroke-linejoin="round"/><path d="M12 108 H228 M15 152 H225" stroke="#9c6430" stroke-width="4"/><path d="M6 66 H234 L232 88 H8Z" fill="${edge}" stroke="#5b3416" stroke-width="5" stroke-linejoin="round"/><path d="M20 73 H150" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".45"/><rect x="28" y="100" width="184" height="80" rx="16" fill="${tint}" stroke="#5b3416" stroke-width="4"/>`);
const crateA = crateFront('#d8503f', '#fff1e4');
const crateB = crateFront('#3f7fc4', '#eef5ff');
const belt = svg(190, 440, `<defs>${grad('bl', ['#3d464d', '#566169', '#3d464d'], 'x1="0" y1="0" x2="1" y2="0"')}</defs><rect x="10" y="12" width="176" height="426" rx="26" fill="#5b3416" opacity=".25"/><rect x="4" y="4" width="182" height="428" rx="26" fill="#2c8159" stroke="#174f36" stroke-width="5"/><rect x="20" y="16" width="150" height="404" rx="14" fill="url(#bl)"/><path d="M12 30 V400" stroke="#c9f0d8" stroke-width="4" stroke-linecap="round" opacity=".55"/>`);
const slat = svg(150, 44, '<path d="M8 22 H142" stroke="#2b3238" stroke-width="5" stroke-linecap="round"/><path d="M8 27 H142" stroke="#fff" stroke-width="2.5" stroke-linecap="round" opacity=".16"/>');
// 리듬 떡메: 두 줄 홈이 파인 떡판과 '덕' 떡(쿵 떡은 FOOD-D001 rhythm_note를 쓴다)
const groove = (x, edge, tint) => `<rect x="${x - 47}" y="24" width="94" height="664" rx="40" fill="${tint}" stroke="${edge}" stroke-width="5"/><path d="M${x - 34} 70 V640" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".16"/>`;
const board = svg(250, 712, `<defs>${grad('rb', ['#2f8f63', '#1f6b4a'])}</defs><rect x="8" y="10" width="238" height="700" rx="44" fill="#173a28" opacity=".28"/><rect x="4" y="4" width="238" height="700" rx="44" fill="url(#rb)" stroke="#123c29" stroke-width="6"/><path d="M22 50 V640" stroke="#c9f0d8" stroke-width="4" stroke-linecap="round" opacity=".4"/>${groove(71, '#7d2417', '#5a3a30')}${groove(175, '#19446f', '#2f4358')}`);
const LEAF = Array.from({ length: 8 }, (_, i) => { const a = (i * 45 - 90) * Math.PI / 180, b = a + Math.PI / 8; const p = (r, t) => `${(120 + r * Math.cos(t)).toFixed(1)} ${(120 + r * Math.sin(t)).toFixed(1)}`; return `${i ? 'L' : 'M'}${p(112, a)} L${p(92, b)}`; }).join(' ') + 'Z';
const deok = svg(240, 240, `<defs>${glow('dl', ['#7db9ee', '#2f74b8'])}${glow('dd', ['#fffdf4', '#f1e4cb', '#dcc6a0'])}</defs><path d="${LEAF}" fill="url(#dl)" stroke="#19446f" stroke-width="7" stroke-linejoin="round"/><circle cx="120" cy="120" r="76" fill="url(#dd)" stroke="#8f6f49" stroke-width="5"/><path d="M72 108 Q82 74 114 66" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" opacity=".9"/>`);
const shine = svg(200, 200, `<defs>${glow('sg', ['#fff6c0', '#ffd23f', '#ffd23f00'], 'cx=".5" cy=".5" r=".5"')}</defs><circle cx="100" cy="100" r="98" fill="url(#sg)"/>${STAR(162, 42, 24)}${STAR(36, 150, 18)}${STAR(44, 44, 13)}`);
const food = (name, x, y, s) => `<image x="${x}" y="${y}" width="${s}" height="${s}" href="data:image/png;base64,${fs.readFileSync(`${__dirname}/../_inbox/FOOD-F001/assets/catch_item_${name}.png`).toString('base64')}"/>`;
const arrow = (d) => `<path d="${d}" fill="#fffaf0" stroke="#174f36" stroke-width="7" stroke-linejoin="round"/>`;

const plate = '<ellipse cx="150" cy="238" rx="116" ry="22" fill="#fffaf0" stroke="#2c8159" stroke-width="8"/>';
const art = {
  pudding_body: pudding, pudding_cherry: cherry, pudding_splat: splat, pudding_mat: mat,
  pop_plain_a: plain, pop_plain_b: plainB, pop_gold: gold, pop_burnt: burnt, pop_kernel: kernel,
  pop_pan: pan, pop_tub_back: tubBack, pop_tub_front: tubFront,
  sort_crate_back: crateBack, sort_crate_a: crateA, sort_crate_b: crateB, sort_belt: belt, sort_slat: slat, sort_shine: shine,
  rhythm_board: board, rhythm_deok: deok,
  hub_sort: svg(300, 280, at(78, 186, 0.6, crateBack) + food('apple', 38, 92, 84) + at(78, 186, 0.6, crateA) + food('apple', 53, 183, 50) + at(222, 186, 0.6, crateBack) + food('blueberry', 180, 92, 84) + at(222, 186, 0.6, crateB) + food('blueberry', 197, 183, 50)
    + arrow('M104 28 L104 44 L142 44 L142 64 L104 64 L104 80 L74 54Z') + arrow('M196 28 L196 44 L158 44 L158 64 L196 64 L196 80 L226 54Z')),
  hub_pudding: svg(300, 280, plate + at(150, 158, 0.95, pudding) + at(150, 52, 0.8, cherry)),
  hub_popcorn: svg(300, 280, at(150, 168, 1, tubBack) + at(96, 84, 0.72, plain) + at(204, 82, 0.72, plainB, 20) + at(150, 58, 0.78, plainB) + at(122, 112, 0.66, gold) + at(182, 114, 0.66, plain, 40) + at(150, 168, 1, tubFront)),
};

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
