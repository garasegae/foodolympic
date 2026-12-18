// 라테 메뉴판 공유 카드 — 서버 0. 오프스크린 2D 캔버스로 공유용 PNG를 만든다(자랑 훅, D-035 Q2).
// 게임 캔버스를 스냅샷하지 않고 전용 레이아웃으로 6디자인+등급을 깔끔하게 그린다.
import { MENU_COLOR, LATTE_MENU_COLOR as LC, PAL } from './palette';
import { saveScorecard } from './scorecard';
import type { LatteContent } from '../engine/latte';
import type { LatteMenuSave } from '../meta/latteMenu';

const W = 720;
const H = 960;
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const GRADE_FILL: Record<string, number> = { gold: PAL.medalGold, silver: PAL.medalSilver, bronze: PAL.medalBronze };
const GRADE_LABEL: Record<string, string> = { gold: '금', silver: '은', bronze: '동' };

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

export interface LatteMenuCardCopy {
  cardTitle: string;
  cardFooter: string;
  progress: string; // "수집 {collected}/{total}"
  goldLine: string; // "금메달 {gold}/{total}"
  locked: string;
}

/** 6디자인 메뉴판 카드를 그린다(폰트 로딩 후). 순수 렌더(상태 불변). */
export async function renderLatteMenuCard(
  content: LatteContent,
  save: LatteMenuSave,
  copy: LatteMenuCardCopy,
): Promise<HTMLCanvasElement> {
  try { await (document as Document & { fonts?: FontFaceSet }).fonts?.ready; } catch { /* 무시 */ }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d')!;
  const font = (size: number) => `${size}px Jua, sans-serif`;
  const cx = W / 2;
  const designs = content.designs;
  const total = designs.length;
  const grades = Object.values(save);
  const collected = grades.length;
  const gold = grades.filter((g) => g === 'gold').length;

  // 배경 + 패널
  c.fillStyle = MENU_COLOR.courtTint; c.fillRect(0, 0, W, H);
  c.fillStyle = MENU_COLOR.paper; roundRect(c, 28, 28, W - 56, H - 56, 40); c.fill();
  c.lineWidth = 6; c.strokeStyle = MENU_COLOR.paperEdge; c.stroke();

  // 헤더 바
  c.fillStyle = MENU_COLOR.primary; roundRect(c, 28, 28, W - 56, 118, 40); c.fill();
  c.fillRect(28, 104, W - 56, 42);
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = MENU_COLOR.white; c.font = font(48);
  c.fillText(copy.cardTitle, cx, 86);

  // 진행 요약
  c.fillStyle = MENU_COLOR.secondary; c.font = font(30);
  c.fillText(
    `${copy.progress.replace('{collected}', String(collected)).replace('{total}', String(total))}   ·   ${copy.goldLine.replace('{gold}', String(gold)).replace('{total}', String(total))}`,
    cx, 188,
  );

  // 6컵 그리드(3열 × 2행)
  const cols = 3;
  const marginX = 70;
  const cellW = (W - marginX * 2) / cols;
  const rowY = [340, 600];
  const cupR = 74;
  const box = cupR * 1.34;
  designs.forEach((design, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const mx = marginX + cellW * (col + 0.5);
    const my = rowY[row] ?? rowY[0];
    const grade = save[String(i)];

    // 컵(커피 + 크레마 테두리)
    c.beginPath(); c.arc(mx, my, cupR, 0, Math.PI * 2);
    c.fillStyle = grade ? LC.coffee : LC.locked; c.fill();
    c.lineWidth = 7; c.strokeStyle = grade ? LC.crema : LC.cupEdge; c.stroke();

    // 디자인 폼 스트로크(정규화 → 컵 박스)
    c.save();
    c.beginPath(); c.arc(mx, my, cupR - 6, 0, Math.PI * 2); c.clip();
    c.strokeStyle = grade ? LC.foam : LC.foamShade;
    c.lineWidth = 8; c.lineJoin = 'round'; c.lineCap = 'round';
    c.globalAlpha = grade ? 1 : 0.5;
    for (const stroke of design.strokes) {
      c.beginPath();
      stroke.forEach((p, k) => {
        const px = mx + (p[0] - 0.5) * box;
        const py = my + (p[1] - 0.5) * box;
        if (k === 0) c.moveTo(px, py); else c.lineTo(px, py);
      });
      c.stroke();
    }
    c.restore();

    // 등급 배지(우상단 디스크 + 한글 등급) 또는 미완성
    if (grade) {
      const bx = mx + cupR * 0.72;
      const by = my - cupR * 0.72;
      c.beginPath(); c.arc(bx, by, 28, 0, Math.PI * 2);
      c.fillStyle = hex(GRADE_FILL[grade]); c.fill();
      c.lineWidth = 4; c.strokeStyle = hex(PAL.medalRim); c.stroke();
      c.fillStyle = MENU_COLOR.ink; c.font = font(30);
      c.fillText(GRADE_LABEL[grade], bx, by + 2);
    }

    // 이름(미완성이면 locked 라벨)
    c.fillStyle = grade ? MENU_COLOR.ink : MENU_COLOR.secondary;
    c.font = font(30);
    c.fillText(grade ? design.name : copy.locked, mx, my + cupR + 34);
  });

  // 푸터
  c.fillStyle = MENU_COLOR.primary; c.font = font(38);
  c.fillText(copy.cardFooter, cx, H - 70);

  return canvas;
}

/** 카드를 그려 공유(불가하면 다운로드). 반환: 'shared' | 'downloaded' | 'failed'. */
export async function shareLatteMenuCard(
  content: LatteContent,
  save: LatteMenuSave,
  copy: LatteMenuCardCopy,
): Promise<'shared' | 'downloaded' | 'failed'> {
  const canvas = await renderLatteMenuCard(content, save, copy);
  return saveScorecard(canvas, 'latte-menu.png');
}
