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
} as const;

export const SLICE_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  botch: '#a43c2e',
  failureTint: 0xff8270,
} as const;

// 받기(Catch) 프로토 토큰. 확정 아트가 나오면 교체.
export const CATCH_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  bad: '#a43c2e',
  basket: 0xe6b264, // 바구니/접시 몸통
  basketRim: 0xfff9e7,
  goodItem: 0x6fcf97, // 좋은 재료(프로토 원형)
  goodItemRim: 0x3f8a5e,
  badItem: 0xeb5757, // 폭탄/상한 재료
  badItemRim: 0x8a2f2f,
  failureTint: 0xff8270,
} as const;

// 서빙(Serve) 프로토 토큰. 재료 칩은 인덱스별 색(확정 아트 전 임시).
export const SERVE_FEEDBACK = {
  perfect: '#8a5507',
  good: '#176a51',
  mistake: '#a43c2e',
  failureTint: 0xff8270,
  chips: [0xf2994a, 0xf2c94c, 0x6fcf97, 0xeb5757, 0x9b7bd4, 0x56ccf2, 0xbb6b3a, 0xf2a3c7] as number[],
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
