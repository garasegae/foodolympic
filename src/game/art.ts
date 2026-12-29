// FOOD-A001 아트 매니페스트 — 에셋 URL(Vite) + assets.json/tokens.json(SSOT) 접근.
// 등록식·치수는 전부 디자인 납품물(art/_inbox/FOOD-A001-20261212)을 단일 출처로 삼는다.
import spec from '../../art/_inbox/FOOD-A001-20261212/assets.json';
import tokens from '../../art/_inbox/FOOD-A001-20261212/tokens.json';
// FOOD-A002 전체 제작본: 3선수 포즈/표정 + 메달3종 + 장애물 + 관중 + FX + 토글 + SFX. 등록식 SSOT.
import specA2 from '../../art/_inbox/FOOD-A002-FULL-R1-20261213/assets.json';
import specA3 from '../../art/_inbox/FOOD-A003-WINDSOCK-R1-20261213/assets.json';
import audioSpec from '../../art/_inbox/FOOD-A002-FULL-R1-20261213/audio.json';
import motionSpec from '../../art/_inbox/FOOD-A002-FULL-R1-20261213/motion.json';
import { MENU_COLOR } from './palette';
// Vite 동적 누락 방지: 폴더 전체를 glob로 명시 묶음(INTEGRATION.md 권고). 런타임은 PNG 사용.
const A2_IMG = import.meta.glob(
  '../../art/_inbox/FOOD-A002-FULL-R1-20261213/assets/*.png',
  { eager: true, query: '?url', import: 'default' },
) as Record<string, string>;
const A2_AUD = import.meta.glob(
  '../../art/_inbox/FOOD-A002-FULL-R1-20261213/audio/*.{ogg,mp3}',
  { eager: true, query: '?url', import: 'default' },
) as Record<string, string>;
// FOOD-A003 바람자루(윈드삭): 약/보통/강 × 좌/우 6PNG. 등록식 SSOT=assets.json.
const A3_IMG = import.meta.glob(
  '../../art/_inbox/FOOD-A003-WINDSOCK-R1-20261213/assets/*.png',
  { eager: true, query: '?url', import: 'default' },
) as Record<string, string>;
const a3img = (name: string): string => {
  for (const [p, u] of Object.entries(A3_IMG)) if (p.endsWith('/' + name)) return u;
  throw new Error('A003 이미지 누락: ' + name);
};
const a2img = (name: string): string => {
  for (const [p, u] of Object.entries(A2_IMG)) if (p.endsWith('/' + name)) return u;
  throw new Error('A002 이미지 누락: ' + name);
};
const a2aud = (name: string): string | undefined => {
  for (const [p, u] of Object.entries(A2_AUD)) if (p.endsWith('/' + name)) return u;
  return undefined;
};

import urlBg from '../../art/_inbox/FOOD-A001-20261212/assets/bg_festival_day.png?url';
import urlGimbap from '../../art/_inbox/FOOD-A001-20261212/assets/char_gimbap_idle.png?url';
import urlHotdog from '../../art/_inbox/FOOD-A001-20261212/assets/char_hotdog_idle.png?url';
import urlMacaron from '../../art/_inbox/FOOD-A001-20261212/assets/char_macaron_idle.png?url';
import urlLauncher from '../../art/_inbox/FOOD-A001-20261212/assets/launcher_body.png?url';
import urlP1 from '../../art/_inbox/FOOD-A001-20261212/assets/plate_x1.png?url';
import urlP2 from '../../art/_inbox/FOOD-A001-20261212/assets/plate_x2.png?url';
import urlP3 from '../../art/_inbox/FOOD-A001-20261212/assets/plate_x3.png?url';
import urlSushi from '../../art/_inbox/FOOD-A001-20261212/assets/sushi_projectile.png?url';
import urlPanel from '../../art/_inbox/FOOD-A001-20261212/assets/ui_panel_cream.png?url';
// SVG는 ?raw로 받아 런타임 Blob URL로 만든다 — Vite의 data-URI 인라인 시
// Phaser load.svg가 atob에서 깨지는 문제를 회피(인라인 정책과 무관하게 동작).
import rawMaskP1 from '../../art/_inbox/FOOD-A001-20261212/assets/plate_x1_front_mask.svg?raw';
import rawMaskP2 from '../../art/_inbox/FOOD-A001-20261212/assets/plate_x2_front_mask.svg?raw';
import rawMaskP3 from '../../art/_inbox/FOOD-A001-20261212/assets/plate_x3_front_mask.svg?raw';
import rawWind from '../../art/_inbox/FOOD-A001-20261212/assets/icon_wind_right.svg?raw';
import rawPause from '../../art/_inbox/FOOD-A001-20261212/assets/icon_pause.svg?raw';
import rawBack from '../../art/_inbox/FOOD-A001-20261212/assets/icon_back.svg?raw';
import rawRetry from '../../art/_inbox/FOOD-A001-20261212/assets/icon_retry.svg?raw';
// 재료 썰기 하자(폭탄) 프로토 플레이스홀더(FOOD-E001). 정식 대체 발주는 FOOD-E002.
import rawSliceBomb from '../../art/_inbox/FOOD-E001/assets/slice_bomb.svg?raw';
import urlJua from '../../art/_inbox/FOOD-A001-20261212/fonts/Jua-Regular.ttf?url';

// base64 data 주소는 Phaser가 네트워크 요청 없이 풀어 읽어, blob 주소와 달리 연결이 제한된 웹 환경에서도 나온다.
const svgUrl = (raw: string): string =>
  `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(raw)))}`;

export interface ArtItem {
  framePx: [number, number];
  inkBoundsPx: [number, number, number, number];
  pivotPx: [number, number];
  frameWorld: [number, number];
  depth: number;
  frontDepth?: number;
  visibleWidthWorld?: number;
  visibleDiameterWorld?: number;
  scaleWorldPerPixel?: number;
  collisionRadiusWorld?: number;
  landedArtOffsetWorld?: [number, number];
  cupAnchorsPx?: [number, number][];
  nineSlicePx?: { left: number; right: number; top: number; bottom: number };
  innerEllipsePx?: { cx: number; cy: number; rx: number; ry: number };
}

// motion.json SSOT 타입. 숫자 타이밍·좌표만 코드가 소비, 나머지 문자열은 규칙 메모.
export interface MotionSpec {
  version: string;
  designWorld: [number, number];
  athlete: {
    feetWorld: [number, number];
    pivotPx: [number, number];
    releaseMs: number;
    happyMs: number;
    sadMs: number;
    faceMode: string;
    priority: string[];
    focusUsage: string;
    resetOn: string[];
    staleTimerRule: string;
    bandRoute: string;
  };
  crowd: {
    base: string;
    oldBackgroundFallback: string;
    sides: { left: { anchorWorld: [number, number] }; right: { anchorWorld: [number, number] } };
    depth: number;
    railForegroundDepth: number;
    railForegroundSource: string;
    railClipPolygons: [number, number][][];
    events: Record<string, 'cheer' | 'boo'>;
    returnIdleMs: number;
    idleMotion: { translateYWorld: number; periodMs: number };
    cheerMotion: { translateYWorld: number; repeat: number; durationMs: number };
    booMotion: { translateXWorld: number; repeat: number; durationMs: number };
    maxActiveReaction: number;
    restartRule: string;
  };
  perfect: {
    id: string;
    frameWorld: [number, number];
    durationMs: number;
    anchorRule: string;
    scaleKeyframes: [number, number][];
    fadeStartMs: number;
    maxConcurrent: number;
  };
  spark: {
    ids: string[];
    frameWorld: [number, number];
    count: number;
    durationMs: number;
    spreadWorld: number;
    reusePool: boolean;
  };
  reduceMotion: { athlete: string; crowd: string; perfect: string; spark: string; engine: string };
  toggles: {
    worldIconViewport: [number, number];
    svgViewBox: [number, number, number, number];
    touchCssPxMinimum: number;
    label: string;
    onOffDifference: string;
  };
}

export const ART: Record<string, ArtItem> = {
  ...(spec.items as unknown as Record<string, ArtItem>),
  ...(specA2.items as unknown as Record<string, ArtItem>),
};

export const COLOR = tokens.color;
export const TOK = tokens;
export const FONT = 'Jua';

// 텍스처 키 → 에셋 URL. 키는 Phaser load.image/svg 키로 그대로 쓴다.
export const TEX: Record<string, string> = {
  bg: urlBg,
  launcher: urlLauncher,
  sushi: urlSushi,
  panel: urlPanel,
  char_gimbap: urlGimbap,
  char_hotdog: urlHotdog,
  char_macaron: urlMacaron,
  plate_x1: urlP1,
  plate_x2: urlP2,
  plate_x3: urlP3,
  plate_x1_mask: svgUrl(rawMaskP1),
  plate_x2_mask: svgUrl(rawMaskP2),
  plate_x3_mask: svgUrl(rawMaskP3),
  wind: svgUrl(rawWind),
  icon_pause: svgUrl(rawPause.replace(/color="[^"]+"/, `color="${MENU_COLOR.white}"`)),
  icon_back: svgUrl(rawBack),
  icon_retry: svgUrl(rawRetry),
  slice_bomb: svgUrl(rawSliceBomb),
  // ---- FOOD-A002 전체본(런타임 PNG) ----
  // 던지기 포즈: 씬 키 char_<id>_<pose> ← 파일 char_<id>_throw_<pose>
  char_gimbap_aim: a2img('char_gimbap_throw_aim.png'),
  char_gimbap_release: a2img('char_gimbap_throw_release.png'),
  char_hotdog_aim: a2img('char_hotdog_throw_aim.png'),
  char_hotdog_release: a2img('char_hotdog_throw_release.png'),
  char_macaron_aim: a2img('char_macaron_throw_aim.png'),
  char_macaron_release: a2img('char_macaron_throw_release.png'),
  // 표정(전신 교체) — 키=파일 스템
  char_gimbap_face_focus: a2img('char_gimbap_face_focus.png'),
  char_gimbap_face_happy: a2img('char_gimbap_face_happy.png'),
  char_gimbap_face_sad: a2img('char_gimbap_face_sad.png'),
  char_hotdog_face_focus: a2img('char_hotdog_face_focus.png'),
  char_hotdog_face_happy: a2img('char_hotdog_face_happy.png'),
  char_hotdog_face_sad: a2img('char_hotdog_face_sad.png'),
  char_macaron_face_focus: a2img('char_macaron_face_focus.png'),
  char_macaron_face_happy: a2img('char_macaron_face_happy.png'),
  char_macaron_face_sad: a2img('char_macaron_face_sad.png'),
  // 메달(고해상도 3x를 128world로 표시)
  medal_gold: a2img('medal_gold_3x.png'),
  medal_silver: a2img('medal_silver_3x.png'),
  medal_bronze: a2img('medal_bronze_3x.png'),
  // 장애물 2종
  obstacle_01: a2img('obstacle_01.png'),
  obstacle_02: a2img('obstacle_02.png'),
  // 관중 좌우 3상태
  crowd_left_idle: a2img('crowd_left_idle.png'),
  crowd_left_cheer: a2img('crowd_left_cheer.png'),
  crowd_left_boo: a2img('crowd_left_boo.png'),
  crowd_right_idle: a2img('crowd_right_idle.png'),
  crowd_right_cheer: a2img('crowd_right_cheer.png'),
  crowd_right_boo: a2img('crowd_right_boo.png'),
  // 깨끗한 배경(관중 레이어와 함께 교체)
  bg_clean: a2img('bg_festival_day_clean.png'),
  // FX: PERFECT 워드마크 + spark 3종
  fx_perfect: a2img('fx_perfect.png'),
  fx_spark_01: a2img('fx_spark_01.png'),
  fx_spark_02: a2img('fx_spark_02.png'),
  fx_spark_03: a2img('fx_spark_03.png'),
  // 토글 아이콘(꺼짐은 대각선으로 색 없이도 구분)
  icon_sound_on: a2img('icon_sound_on.png'),
  icon_sound_off: a2img('icon_sound_off.png'),
  icon_haptic_on: a2img('icon_haptic_on.png'),
  icon_haptic_off: a2img('icon_haptic_off.png'),
  // ---- FOOD-A003 바람자루(윈드삭) 6컷 — 키=id ----
  windsock_weak_right: a3img('windsock_weak_right.png'),
  windsock_weak_left: a3img('windsock_weak_left.png'),
  windsock_mid_right: a3img('windsock_mid_right.png'),
  windsock_mid_left: a3img('windsock_mid_left.png'),
  windsock_strong_right: a3img('windsock_strong_right.png'),
  windsock_strong_left: a3img('windsock_strong_left.png'),
};

// 오디오 소스(큐 id → 코덱별 URL). audio.json(SSOT)에서 생성. FeedbackBus가 해금 시 디코드.
export const AUDIO: Record<string, { ogg?: string; mp3?: string }> = {};
for (const cue of (audioSpec as { cues: { id: string; fileBase: string }[] }).cues) {
  AUDIO[cue.id] = { ogg: a2aud(`${cue.fileBase}.ogg`), mp3: a2aud(`${cue.fileBase}.mp3`) };
}

// 믹싱 파라미터(SSOT) — 마스터 게인·관중 재트리거 쿨다운 등.
export const AUDIO_MIX = ((audioSpec as { mixing?: Record<string, unknown> }).mixing ?? {}) as {
  masterGain?: number;
  crowdMaxConcurrent?: number;
  crowdRetriggerCooldownMs?: number;
};

// 모션/타이밍 SSOT(마스크 폴리곤·반응 시간·리듀스모션 등). motion.json 그대로 노출.
export const MOTION = motionSpec as unknown as MotionSpec;

// FOOD-A003 윈드삭 등록식(SSOT=assets.json): 방향별 피벗/프레임/월드크기/공통 밑동 앵커/뎁스.
export interface WindsockItem {
  framePx: [number, number];
  pivotPx: [number, number];
  frameWorld: [number, number];
  anchorWorld: [number, number];
  depth: number;
  direction: 'left' | 'right';
  strength: 'weak' | 'mid' | 'strong';
}
export const WINDSOCK = (specA3 as unknown as { items: Record<string, WindsockItem> }).items;

// '#rrggbb' → 0xRRGGBB
export const toInt = (s: string): number => parseInt(s.replace('#', ''), 16);

// Phaser origin(0~1) = pivot / frame
export const originOf = (a: ArtItem): [number, number] =>
  [a.pivotPx[0] / a.framePx[0], a.pivotPx[1] / a.framePx[1]];

// 접시: 살아있는 halfWidth 기준 균등 스케일(가시 잉크폭 기준).
export const plateScale = (a: ArtItem, halfWidth: number): number =>
  (2 * halfWidth) / (a.inkBoundsPx[2] - a.inkBoundsPx[0]);

// Jua 폰트 로딩(실패 시 시스템 폰트로 폴백).
export async function loadJua(): Promise<void> {
  try {
    const face = new FontFace(FONT, `url(${urlJua})`);
    await face.load();
    (document as unknown as { fonts: FontFaceSet }).fonts.add(face);
  } catch {
    /* 폰트 로딩 실패는 치명적이지 않음 — 시스템 폰트로 진행 */
  }
}
