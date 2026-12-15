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

// 음료 따르기 프로토타입 임시 도형 토큰(확정 시안 나오면 교체/삭제).
export const POUR_PROTO = {
  glassBody: '#eaf6ff',
  glassEdge: '#9ec7e0',
  liquid: '#f2a93b',
  liquidEdge: '#d6871f',
  foam: '#fff3dd',
  target: '#104937',
  overflow: '#eb5757',
} as const;

// 리듬 떡메 프로토타입 임시 도형 토큰(확정 시안 나오면 교체/삭제).
export const RHYTHM_PROTO = {
  lane: '#f6e2c0',
  laneEdge: '#c49a5e',
  note: '#e2574c',
  noteEdge: '#a8322a',
  hitRing: '#104937',
  perfect: '#f2b705',
  good: '#4a9e6d',
  miss: '#9aa6bf',
  accent: '#ffd98a',
} as const;

// 재료 썰기 프로토타입 임시 도형 토큰(확정 시안 나오면 교체/삭제).
export const SLICE_PROTO = {
  board: '#f3e3c2',
  boardEdge: '#c49a5e',
  item: '#bfe08a',
  itemEdge: '#7fae4b',
  target: '#104937',
  perfect: '#f2b705',
  good: '#4a9e6d',
  botch: '#eb5757',
  blade: '#cfd8e3',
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
} as const;
