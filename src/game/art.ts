// FOOD-A001 아트 매니페스트 — 에셋 URL(Vite) + assets.json/tokens.json(SSOT) 접근.
// 등록식·치수는 전부 디자인 납품물(art/_inbox/FOOD-A001-20261212)을 단일 출처로 삼는다.
import spec from '../../art/_inbox/FOOD-A001-20261212/assets.json';
import tokens from '../../art/_inbox/FOOD-A001-20261212/tokens.json';
// FOOD-A002 샘플 선납: 김밥 던지기 포즈 2컷 + 금메달 + 발사음. 등록식은 납품 assets.json(SSOT).
import specA2 from '../../art/_inbox/FOOD-A002-SAMPLE-R1-20261212/assets.json';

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
import urlJua from '../../art/_inbox/FOOD-A001-20261212/fonts/Jua-Regular.ttf?url';
// FOOD-A002 런타임 후보: 포즈 PNG + 금메달 PNG(1x/3x) + 발사음(OGG/MP3)
import urlGimbapAim from '../../art/_inbox/FOOD-A002-SAMPLE-R1-20261212/assets/char_gimbap_throw_aim.png?url';
import urlGimbapRelease from '../../art/_inbox/FOOD-A002-SAMPLE-R1-20261212/assets/char_gimbap_throw_release.png?url';
import urlMedalGold from '../../art/_inbox/FOOD-A002-SAMPLE-R1-20261212/assets/medal_gold.png?url';
import urlMedalGold3x from '../../art/_inbox/FOOD-A002-SAMPLE-R1-20261212/assets/medal_gold_3x.png?url';
import urlSfxLaunchOgg from '../../art/_inbox/FOOD-A002-SAMPLE-R1-20261212/audio/sfx_launch.ogg?url';
import urlSfxLaunchMp3 from '../../art/_inbox/FOOD-A002-SAMPLE-R1-20261212/audio/sfx_launch.mp3?url';

const svgUrl = (raw: string): string =>
  URL.createObjectURL(new Blob([raw], { type: 'image/svg+xml' }));

export interface ArtItem {
  framePx: [number, number];
  inkBoundsPx: [number, number, number, number];
  pivotPx: [number, number];
  frameWorld: [number, number];
  depth: number;
  frontDepth?: number;
  visibleWidthWorld?: number;
  scaleWorldPerPixel?: number;
  collisionRadiusWorld?: number;
  landedArtOffsetWorld?: [number, number];
  cupAnchorsPx?: [number, number][];
  nineSlicePx?: { left: number; right: number; top: number; bottom: number };
  innerEllipsePx?: { cx: number; cy: number; rx: number; ry: number };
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
  icon_pause: svgUrl(rawPause),
  icon_back: svgUrl(rawBack),
  icon_retry: svgUrl(rawRetry),
  // FOOD-A002: 김밥 던지기 포즈 + 금메달(고해상도 3x 사용)
  char_gimbap_aim: urlGimbapAim,
  char_gimbap_release: urlGimbapRelease,
  medal_gold: urlMedalGold3x,
};
// 메달 기본 해상도(1x) — 소형 표시/폴백용. 현재 런타임은 3x를 medal_gold로 사용.
export const MEDAL_GOLD_1X = urlMedalGold;

// 샘플 재생용 오디오 소스(name → 코덱별 URL). FeedbackBus가 해금 시 디코드.
export const AUDIO: Record<string, { ogg?: string; mp3?: string }> = {
  launch: { ogg: urlSfxLaunchOgg, mp3: urlSfxLaunchMp3 },
};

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
