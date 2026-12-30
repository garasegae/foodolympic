// 디자인 토큰 (프로토타입용 단일 출처). 색을 씬에 흩뿌리지 않는다.
// 확정 시안이 나오면 이 값만 교체한다.
export const PAL = {
  bgTop: 0x1b2330,
  bgBottom: 0x0e1116,
  field: 0x232d3d,
  launcher: 0x3a4660,
  launcherRim: 0x5b6b8c,
  sushi: 0xf2f2f2,
  sushiBand: 0xff6b6b,
  plate1: 0x6fcf97,
  plate2: 0xf2c94c,
  plate3: 0xeb5757,
  plateRim: 0xffffff,
  aimGood: 0x6fe3c4,
  aimWeak: 0x9aa6bf,
  obstacle: 0x8a5a2b,
  obstacleRim: 0xd99a5b,
  windArrow: 0x7fb4ff,
  medalGold: 0xf5c542,
  medalSilver: 0xcdd3dc,
  medalBronze: 0xcd7f32,
  medalRim: 0xffffff,
  text: '#f2f4f8',
  textDim: '#9aa6bf',
  perfect: '#ffe08a',
  accentText: '#6fe3c4',
} as const;


export const plateColor = (mult: number): number =>
  mult >= 3 ? PAL.plate3 : mult === 2 ? PAL.plate2 : PAL.plate1;

export const RHYTHM_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  miss: '#a04a35',
  kung: '#cf4a36',
  kungEdge: '#7d2417',
  deok: '#2f74b8',
  deokEdge: '#19446f',
  hot: '#fff0b0',
} as const;

export const SLICE_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  botch: '#a43c2e',
  failureTint: 0xff8270,
} as const;

export const CATCH_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  bad: '#a43c2e',
  failureTint: 0xff8270,
} as const;

export const SERVE_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  mistake: '#a43c2e',
} as const;

export const LATTE_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  miss: '#a43c2e',
} as const;

export const ROLL_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  partial: '#a07a35',
  mat: '#2f8f6b',
  matEdge: '#1c5c44',
  roll: '#f4e3b8',
  rollEdge: '#cf9f5a',
  fill: '#e07a4e',
  guide: '#8fd9bf',
} as const;

export const GRILL_FEEDBACK = {
  perfect: '#8a5507',
  cooked: '#176a51',
  under: '#9aa06a',
  burn: '#a43c2e',
  grill: '#3a3a42',
  grillEdge: '#1f1f25',
  raw: '#e79aa0',
  cooking: '#cf8f4a',
  done: '#9a5a2b',
  burned: '#3a2318',
} as const;

export const NOODLE_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  short: '#a07a35',
  broke: '#a43c2e',
  dough: '#f1d9a6',
  doughEdge: '#cf9f5a',
  strand: '#f4e3b8',
  target: '#2f8f6b',
  limit: '#a43c2e',
} as const;

export const TRIAL_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  bad: '#a43c2e',
  gold: '#a35c00',
  custard: '#ffd970',
  caramel: '#8a4418',
  smoke: '#5c544e',
} as const;

// 라테 메뉴판(수집 갤러리) 전용 컵/크레마/폼 색. 절차 렌더용(아트 발주 0원).
export const LATTE_MENU_COLOR = {
  cup: '#fff9e7',
  cupEdge: '#c9a86a',
  crema: '#c69662',
  coffee: '#7a4a24',
  coffeeEdge: '#4a2f17',
  foam: '#f7ecd2',
  foamShade: '#e7d2a6',
  locked: '#cdbb94',
} as const;

export const MENU_COLOR = {
  paper: '#fff5db',
  paperEdge: '#ad915b',
  courtTint: '#deefc9',
  inactive: '#eadcba',
  ink: '#3f2d1b',
  secondary: '#42633a',
  primary: '#176a51',
  primaryEdge: '#104937',
  shadow: '#173a28',
  brass: '#e6b264',
  white: '#fff9e7',
  overlay: '#142e22',
  sweat: '#bfe9ff',
  sweatEdge: '#3d86a8',
  wood: '#b9763a',
  woodLight: '#e3ad69',
  woodEdge: '#6c3a15',
  brassEdge: '#8a5a1e',
  ketchup: '#d2362b',
  ketchupEdge: '#9c2119',
} as const;
