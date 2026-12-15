// 성적표 카드 — 서버 0. 오프스크린 2D 캔버스로 공유용 PNG를 만든다.
// 게임 캔버스를 스냅샷하지 않고 전용 레이아웃으로 그려 버튼·여백 없이 깔끔하게.
import { MENU_COLOR, PAL } from './palette';
import type { MedalTier } from '../engine/medal';

export interface ScorecardData {
  title: string;                       // 카드 제목(푸드림픽 성적표)
  modeLabel: string;                   // 자유/오늘의 대회
  athleteName: string;
  rank: number;
  rankUnit: string;                    // "위"
  tally: Record<MedalTier, number>;    // 금/은/동/none
  points: number;
  pointsUnit: string;                  // "점"
  date: string;                        // 2026.12.15
  streak?: number;                     // 오늘의 대회 연속 일수(있으면 표시)
  streakLabel?: string;                // "연속"
  streakUnit?: string;                 // "일"
  wordmark: string;                    // 하단 브랜드(푸드림픽)
}

const W = 720;
const H = 1040;
const MEDAL_FILL: Record<'gold' | 'silver' | 'bronze', number> = {
  gold: PAL.medalGold, silver: PAL.medalSilver, bronze: PAL.medalBronze,
};
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// 폰트 로딩 완료를 기다린 뒤 그린다(Jua 미로딩 시 폴백 폰트로 깨짐 방지).
export async function renderScorecard(data: ScorecardData): Promise<HTMLCanvasElement> {
  try { await (document as Document & { fonts?: FontFaceSet }).fonts?.ready; } catch { /* 무시 */ }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d')!;
  const font = (size: number) => `${size}px Jua, sans-serif`;
  const cx = W / 2;

  // 배경 + 테두리
  c.fillStyle = MENU_COLOR.courtTint;
  c.fillRect(0, 0, W, H);
  c.fillStyle = MENU_COLOR.paper;
  roundRect(c, 32, 32, W - 64, H - 64, 44); c.fill();
  c.lineWidth = 6; c.strokeStyle = MENU_COLOR.paperEdge; c.stroke();

  // 헤더 바
  c.fillStyle = MENU_COLOR.primary;
  roundRect(c, 32, 32, W - 64, 132, 44); c.fill();
  c.fillStyle = MENU_COLOR.primary;
  c.fillRect(32, 120, W - 64, 44); // 하단 모서리 각지게
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = MENU_COLOR.white; c.font = font(52);
  c.fillText(data.title, cx, 98);

  // 선수 · 모드
  c.fillStyle = MENU_COLOR.secondary; c.font = font(30);
  c.fillText(`${data.athleteName}  ·  ${data.modeLabel}`, cx, 220);

  // 큰 순위
  c.fillStyle = MENU_COLOR.primaryEdge; c.font = font(150);
  c.fillText(`${data.rank}${data.rankUnit}`, cx, 360);

  // 메달 집계 — 디스크 3종
  const tiers: ('gold' | 'silver' | 'bronze')[] = ['gold', 'silver', 'bronze'];
  const spacing = 190;
  tiers.forEach((t, i) => {
    const mx = cx + (i - 1) * spacing;
    const my = 540;
    c.beginPath(); c.arc(mx, my, 58, 0, Math.PI * 2);
    c.fillStyle = hex(MEDAL_FILL[t]); c.fill();
    c.lineWidth = 5; c.strokeStyle = hex(PAL.medalRim); c.stroke();
    c.fillStyle = MENU_COLOR.ink; c.font = font(40);
    c.fillText(`×${data.tally[t]}`, mx, 636);
  });

  // 포인트
  c.fillStyle = MENU_COLOR.ink; c.font = font(46);
  c.fillText(`${data.points}${data.pointsUnit}`, cx, 724);

  // 스트릭(오늘의 대회)
  if (data.streak && data.streak > 0) {
    const label = `${data.streakLabel ?? ''} ${data.streak}${data.streakUnit ?? ''}`.trim();
    c.fillStyle = MENU_COLOR.brass;
    roundRect(c, cx - 150, 772, 300, 70, 35); c.fill();
    c.fillStyle = MENU_COLOR.ink; c.font = font(38);
    c.fillText(label, cx, 808);
  }

  // 날짜 + 브랜드
  c.fillStyle = MENU_COLOR.secondary; c.font = font(30);
  c.fillText(data.date, cx, 912);
  c.fillStyle = MENU_COLOR.primary; c.font = font(44);
  c.fillText(data.wordmark, cx, 966);

  return canvas;
}

// 저장(공유 가능하면 공유, 아니면 다운로드). 반환: 'shared' | 'downloaded' | 'failed'.
export async function saveScorecard(canvas: HTMLCanvasElement, filename: string): Promise<'shared' | 'downloaded' | 'failed'> {
  const blob: Blob | null = await new Promise((res) => canvas.toBlob((b) => res(b), 'image/png'));
  if (!blob) return 'failed';
  const file = new File([blob], filename, { type: 'image/png' });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean; share?: (d: { files: File[]; title?: string }) => Promise<void> };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try { await nav.share({ files: [file], title: filename }); return 'shared'; }
    catch { /* 취소/실패 → 다운로드 폴백 */ }
  }
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return 'downloaded';
  } catch { return 'failed'; }
}
