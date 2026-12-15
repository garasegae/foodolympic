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

// 햄버거 쌓기 프로토타입용 임시 색 토큰. 확정 아트(워홀)로 교체 대상.
// 씬 코드에 raw hex 금지 → 전부 여기로.
export const BURGER_PROTO = {
  sky: 0x2a3550,
  skyBottom: 0x151b2b,
  plate: 0xdfe4ee,
  plateRim: 0xffffff,
  base: 0xcaa15a, // 아래 번
  baseRim: 0xe8c583,
  // 재료 층 색(순환) — 패티/치즈/양상추/토마토 느낌
  layers: [0x7a4a2b, 0xf2c14e, 0x6fbf73, 0xe0574f, 0xb5651d, 0xf0e3c0] as number[],
  layerRim: 0x2a1b10,
  active: 0xffd27f, // 슬라이더(떨어뜨리기 전) 하이라이트
  activeRim: 0xffffff,
  ghost: 0x9aa6bf, // 낙하 가이드
  textDrop: '#ffe08a',
  textMiss: '#ff8a7a',
} as const;

export const plateColor = (mult: number): number =>
  mult >= 3 ? PAL.plate3 : mult === 2 ? PAL.plate2 : PAL.plate1;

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
