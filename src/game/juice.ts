// 손맛(juice) 공용 레이어 — 렌더/연출 전용. 엔진·결정론·점수에 관여하지 않는다.
//  · 콤보 크레셴도: 연속 퍼펙트가 쌓일수록 피드백 큐를 반음씩 올림(FeedbackBus.firePitched).
//  · 올퍼펙트 피날레: 한 종목을 무결점으로 끝내면 결과 화면 위에 축하 연출을 올린다.
// 수치는 전부 juice.json(SSOT)에서 주입한다.
import type Phaser from 'phaser';
import { z } from 'zod';
import raw from '../content/juice.json';
import { FONT, toInt } from './art';
import { MENU_COLOR } from './palette';
import type { FeedbackBus } from './audio';

const JuiceSchema = z.object({
  combo: z.object({
    pitchSemitones: z.number().nonnegative(),
    maxSteps: z.number().int().nonnegative(),
    crowdEveryPerfects: z.number().int().positive(),
  }),
  finale: z.object({
    minJudgments: z.number().int().positive(),
    wordmarkHoldMs: z.number().positive(),
    sparkBursts: z.number().int().nonnegative(),
  }),
});

export const JUICE = JuiceSchema.parse(raw);

// FeedbackBus 생성 시 병합할 콤보-피치 믹스 파라미터.
export const COMBO_MIX = {
  comboPitchSemitones: JUICE.combo.pitchSemitones,
  comboPitchMaxSteps: JUICE.combo.maxSteps,
} as const;

// 리듀스모션 존중(연출 최소화). 미지원 환경은 false.
function reduceMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  catch { return false; }
}

export interface FinaleOpts {
  x: number;
  y: number;
  depth: number;
  label: string;
  color?: string;          // 배너 텍스트 색(기본 brass)
  fb?: FeedbackBus;        // 선택: 피날레 효과음 버스
  cue?: string;            // 선택: 효과음 큐 이름(반음 상승 재생)
}

// 무결점 종목 완료 축하 오버레이. 자체적으로 생성·트윈·정리까지 수행한다.
export function flawlessFinale(scene: Phaser.Scene, opts: FinaleOpts): void {
  const { x, y, depth, label } = opts;
  const bannerColor = opts.color ?? MENU_COLOR.brass;
  const reduce = reduceMotion();
  if (opts.fb && opts.cue) opts.fb.firePitched(opts.cue, JUICE.combo.maxSteps + 1);

  const banner = scene.add.text(x, y, label, {
    fontFamily: FONT, fontSize: '96px', color: bannerColor,
    stroke: MENU_COLOR.primaryEdge, strokeThickness: 10,
  }).setOrigin(0.5).setDepth(depth).setScale(reduce ? 1 : 0.2);

  if (reduce) {
    scene.tweens.add({ targets: banner, alpha: 0, delay: JUICE.finale.wordmarkHoldMs,
      duration: 320, onComplete: () => banner.destroy() });
    return;
  }

  scene.tweens.add({ targets: banner, scale: 1, duration: 360, ease: 'Back.easeOut' });
  scene.tweens.add({ targets: banner, y: y - 70, alpha: 0, delay: JUICE.finale.wordmarkHoldMs,
    duration: 420, ease: 'Sine.easeIn', onComplete: () => banner.destroy() });

  // 확장 링(들) — 스태거.
  const ringColors = [MENU_COLOR.brass, MENU_COLOR.primary];
  for (let i = 0; i < JUICE.finale.sparkBursts; i++) {
    const ring = scene.add.circle(x, y, 40, undefined, 0)
      .setStrokeStyle(8, toInt(ringColors[i % ringColors.length]), 0.9)
      .setDepth(depth - 1).setScale(0.3);
    scene.tweens.add({ targets: ring, scale: 2.6 + i * 0.5, alpha: 0, delay: i * 130,
      duration: 620, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
  }

  // 색종이 버스트(팔레트 색) — 방사 후 낙하·페이드.
  const confettiColors = [MENU_COLOR.brass, MENU_COLOR.primary, MENU_COLOR.paper, MENU_COLOR.white];
  const n = 18;
  for (let i = 0; i < n; i++) {
    const ang = (Math.PI * 2 * i) / n + Math.random() * 0.3;
    const dist = 150 + Math.random() * 140;
    const dot = scene.add.rectangle(x, y, 12, 16, toInt(confettiColors[i % confettiColors.length]))
      .setDepth(depth - 1).setAngle(Math.random() * 360);
    scene.tweens.add({
      targets: dot,
      x: x + Math.cos(ang) * dist,
      y: y + Math.sin(ang) * dist + 220,
      angle: dot.angle + (Math.random() * 540 - 270),
      alpha: 0,
      duration: 900 + Math.random() * 300,
      ease: 'Quad.easeIn',
      onComplete: () => dot.destroy(),
    });
  }
}
