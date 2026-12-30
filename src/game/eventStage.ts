import Phaser from 'phaser';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import type { FeedbackBus } from './audio';
import type { TournamentCtx } from './tournamentFlow';
import { createEventHeaderControls, EVENT_HEADER } from './pause';

/** 종목 화면 위쪽의 점수판과 안내, 판정 글자(렌더 전용). */
const HUD = { depth: 100, y: 209, height: 128, barX: 57, barY: 250, barW: 604, barH: 12 } as const;
const HINT_Y = 1242;

export function readBestScore(key: string): number {
  try {
    const best = Number(localStorage.getItem(key));
    return Number.isFinite(best) && best > 0 ? best : 0;
  } catch { return 0; }
}

export function writeBestScore(key: string, score: number) {
  try { localStorage.setItem(key, String(score)); } catch { /* 세션 기록 유지 */ }
}

export function preloadStageShared(scene: Phaser.Scene) {
  for (const key of ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze']) {
    if (TEX[key] && !scene.textures.exists(key)) scene.load.image(key, TEX[key]);
  }
}

export function stageLabel(scene: Phaser.Scene, x: number, y: number, text: string, size: number, depth: number, color: string = MENU_COLOR.ink) {
  return scene.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color }).setOrigin(0.5).setDepth(depth);
}

export function stagePanel(scene: Phaser.Scene, x: number, y: number, width: number, height: number, depth: number) {
  const radius = Math.min(32, height / 2);
  const [left, top] = [x - width / 2, y - height / 2];
  return scene.add.graphics().setDepth(depth)
    .fillStyle(toInt(MENU_COLOR.shadow), 0.25).fillRoundedRect(left, top + 5, width, height, radius)
    .fillStyle(toInt(MENU_COLOR.paper)).fillRoundedRect(left, top, width, height, radius)
    .lineStyle(3, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(left, top, width, height, radius);
}

export interface StageHudOpts {
  event: 'pudding' | 'popcorn' | 'sort' | 'rhythm';
  copy: { title: string; round: string; score: string; combo: string };
  rounds: number;
  fb: FeedbackBus;
  athleteId: string;
  canPause: () => boolean;
  tournament?: TournamentCtx;
}

export class StageHud {
  private readonly root: Phaser.GameObjects.Container;
  private readonly round: Phaser.GameObjects.Text;
  private readonly score: Phaser.GameObjects.Text;
  private readonly combo: Phaser.GameObjects.Text;
  private readonly dots: Phaser.GameObjects.Graphics;
  private readonly bar: Phaser.GameObjects.Graphics;
  private readonly hint: Phaser.GameObjects.Container;
  private grade?: Phaser.GameObjects.Text;

  constructor(private readonly scene: Phaser.Scene, private readonly opts: StageHudOpts) {
    const x = scene.scale.width / 2;
    const d = HUD.depth;
    const title = stagePanel(scene, x, EVENT_HEADER.y, EVENT_HEADER.width, EVENT_HEADER.height, d);
    const name = stageLabel(scene, 56, EVENT_HEADER.y, opts.copy.title, 44, d + 1).setOrigin(0, 0.5);
    const controls = createEventHeaderControls(scene, {
      event: opts.event, fb: opts.fb, athleteId: () => opts.athleteId, canPause: opts.canPause, badge: false, tournament: opts.tournament,
    });
    const panel = stagePanel(scene, x, HUD.y, 656, HUD.height, d);
    this.round = stageLabel(scene, 57, 174, '', 35, d + 1).setOrigin(0, 0.5);
    this.score = stageLabel(scene, 661, 174, '', 39, d + 1).setOrigin(1, 0.5);
    this.combo = stageLabel(scene, 57, 217, '', 28, d + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.dots = scene.add.graphics();
    this.bar = scene.add.graphics();
    this.root = scene.add.container(0, 0, [title, name, ...controls, panel, this.round, this.score, this.combo, this.dots, this.bar]).setDepth(d);
    this.hint = scene.add.container(0, 0).setDepth(60);
  }

  refresh(state: { round: number; score: number; combo: number; done: number; total: number }) {
    const { copy, rounds } = this.opts;
    this.round.setText(`${copy.round} ${state.round + 1}/${rounds}`);
    this.score.setText(`${copy.score} ${state.score.toLocaleString('ko-KR')}`);
    this.combo.setText(state.combo > 1 ? `${copy.combo} ${state.combo}` : '');
    const step = Math.min(55, 400 / Math.max(1, state.total));
    const start = 661 - state.total * step;
    this.dots.clear();
    for (let i = 0; i < state.total; i++) {
      this.dots.fillStyle(toInt(i < state.done ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(start + i * step, 210, step - Math.min(7, step * 0.25), 14, Math.min(6, step * 0.3));
    }
  }

  /** 점수판 아래쪽 막대(0..1). hot이면 최고 점수 구간. */
  setBar(ratio: number, hot: boolean) {
    this.bar.clear().fillStyle(toInt(MENU_COLOR.inactive)).fillRoundedRect(HUD.barX, HUD.barY, HUD.barW, HUD.barH, 6);
    const w = HUD.barW * Phaser.Math.Clamp(ratio, 0, 1);
    if (w > 12) this.bar.fillStyle(toInt(hot ? MENU_COLOR.primary : MENU_COLOR.brass)).fillRoundedRect(HUD.barX, HUD.barY, w, HUD.barH, 6);
  }

  showHint(text?: string) {
    this.hint.removeAll(true);
    if (!text) return;
    const x = this.scene.scale.width / 2;
    const label = stageLabel(this.scene, x, HINT_Y, text, 30, 1);
    this.hint.add([stagePanel(this.scene, x, HINT_Y, label.width + 48, 60, 0), label]);
  }

  /** 판정 글자와 점수를 그 자리에 잠깐 띄운다. */
  flash(x: number, y: number, text: string, color: string, size: number, score: number, still: boolean) {
    this.grade?.destroy();
    const half = 150;
    const cx = Phaser.Math.Clamp(x, half, this.scene.scale.width - half);
    const label = stageLabel(this.scene, cx, y, text, size, 72, color).setStroke(MENU_COLOR.paper, 9);
    this.grade = label;
    const points = score === 0 ? undefined : stageLabel(this.scene, cx, y + size * 0.95, `${score > 0 ? '+' : ''}${score.toLocaleString('ko-KR')}`,
      34, 71, score > 0 ? MENU_COLOR.ink : color).setStroke(MENU_COLOR.paper, 8);
    this.scene.time.delayedCall(560, () => { label.destroy(); points?.destroy(); });
    if (still) return;
    label.setScale(0.7);
    this.scene.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    if (points) this.scene.tweens.add({ targets: points, y: points.y - 34, alpha: 0, delay: 200, duration: 340 });
  }

  hide() {
    this.root.setVisible(false);
    this.showHint();
    this.grade?.destroy();
  }
}
