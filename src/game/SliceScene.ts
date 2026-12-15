import Phaser from 'phaser';
import {
  validateSliceContent,
  makeSliceRound,
  resolveSlice,
  sliceMedal,
  slicePointsToNext,
  sliceModsFromStats,
  NEUTRAL_SLICE_MODS,
  type SliceContent,
  type SliceRound,
  type SliceMods,
  type SliceResult,
} from '../engine/slice';
import { validateCharacters } from '../engine/characters';
import rawChars from '../content/characters.json';
import { MENU_COLOR, SLICE_PROTO } from './palette';
import { ART, FONT, MOTION, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import rawSlice from '../content/slice-cut.json';
import menu from '../content/menu.json';

const BEST_KEY = 'foodolympic.slice.best.v1';
// 가로로 놓인 재료(도마 위). 확정 시안 나오면 교체.
const ITEM = { cx: 360, cy: 724, halfW: 300, h: 134 };
const MIN_SWIPE = 70; // 이보다 짧은 제스처는 썰기로 안 침(무시, 무패널티)
const SWIPE_BAND = { top: 320, bottom: 1070 }; // 이 세로 구간의 다운만 썰기 시작(HUD/허브 버튼 회피)
const D = { board: 8, item: 16, target: 18, half: 22, athlete: 20, blade: 40, fx: 60, hud: 100, done: 200 };
const COPY = menu.slice;
type Phase = 'playing' | 'rounddone' | 'done';
type Pose = 'idle' | 'happy' | 'sad';
type Grade = 'perfect' | 'good' | 'botch';

/** 스와이프(썰기) 입력을 기하로 측정해 슬라이스 엔진에 주입하고, 판정·점수·메달을 표시한다. */
export class SliceScene extends Phaser.Scene {
  private content!: SliceContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: SliceRound;
  private curCut = 0;
  private combo = 0;
  private totalScore = 0;
  private athleteId = 'gimbap';
  private mods: SliceMods = NEUTRAL_SLICE_MODS;

  private dragging = false;
  private dragStart = { x: 0, y: 0 };

  private boardGfx!: Phaser.GameObjects.Graphics;
  private itemRect?: Phaser.GameObjects.Rectangle;
  private targetGfx!: Phaser.GameObjects.Graphics;
  private bladeGfx!: Phaser.GameObjects.Graphics;
  private athlete!: Phaser.GameObjects.Image;
  private athleteTimer?: Phaser.Time.TimerEvent;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private hintText!: Phaser.GameObjects.Text;
  private hintPanel!: Phaser.GameObjects.Graphics;

  constructor() {
    super('slice');
  }

  init(data: { athleteId?: string } = {}) {
    this.content = validateSliceContent(rawSlice);
    this.best = this.readBest();
    this.seed = Date.now() >>> 0; // 씬 시드(렌더 입력 — 엔진 밖)
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? 'gimbap';
    // 선택 선수 스탯 → 썰기 보정(정밀=위치 퍼펙트창, 안정=위치 허용, 파워=점수배수).
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.athleteId) ?? roster[0];
    this.mods = sliceModsFromStats(athlete.stats, this.content);
    this.athleteTimer = undefined;
    this.totalScore = 0;
    this.combo = 0;
    this.curCut = 0;
    this.dragging = false;
    this.itemRect = undefined;
  }

  preload() {
    const id = this.athleteId;
    const shared = ['bg_clean', 'fx_perfect', 'fx_spark_01', 'medal_gold', 'medal_silver',
      'medal_bronze', `char_${id}_face_happy`, `char_${id}_face_sad`];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    if (!this.textures.exists(`char_${id}`)) this.load.image(`char_${id}`, TEX[`char_${id}`]);
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.boardGfx = this.add.graphics().setDepth(D.board);
    this.targetGfx = this.add.graphics().setDepth(D.target);
    this.bladeGfx = this.add.graphics().setDepth(D.blade);
    this.drawBoard();
    this.athlete = this.add.image(0, 0, `char_${this.athleteId}`).setDepth(D.athlete);
    this.setAthlete('idle');
    this.buildHud();

    this.input.on('pointerdown', this.onDown, this);
    this.input.on('pointermove', this.onMove, this);
    this.input.on('pointerup', this.onUp, this);
    this.input.on('pointerupoutside', this.onUp, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerdown', this.onDown, this);
      this.input.off('pointermove', this.onMove, this);
      this.input.off('pointerup', this.onUp, this);
      this.input.off('pointerupoutside', this.onUp, this);
      document.body.classList.remove('game-overlay');
    });
    this.startRound(0);
  }

  private readBest(): number {
    try {
      const best = Number(localStorage.getItem(BEST_KEY));
      return Number.isFinite(best) && best > 0 ? best : 0;
    } catch {
      return 0;
    }
  }

  private drawBoard() {
    const g = this.boardGfx.clear();
    const w = ITEM.halfW * 2 + 108;
    const h = ITEM.h + 108;
    const left = ITEM.cx - w / 2;
    const top = ITEM.cy - h / 2;
    g.fillStyle(toInt(SLICE_PROTO.board), 0.96).fillRoundedRect(left, top, w, h, 30);
    g.lineStyle(5, toInt(SLICE_PROTO.boardEdge), 0.9).strokeRoundedRect(left, top, w, h, 30);
  }

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(242, 79, 420, 100, D.hud);
    const title = this.label(56, 79, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const hub = this.action(588, 79, 200, 100, COPY.hub, D.hud, true, () => this.scene.start('hub'));
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.comboText = this.label(57, 222, '', 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...hub, matchPanel,
      this.roundText, this.scoreText, this.comboText, this.progress]).setDepth(D.hud);
    this.hintText = this.label(x, 1128, COPY.swipe, 32, D.fx + 1);
    this.hintPanel = this.panel(x, 1128, this.hintText.width + 48, 66, D.fx);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    this.comboText.setText(this.combo > 1 ? `${COPY.combo} ${this.combo}` : '');
    const count = this.round.cuts;
    const step = Math.min(55, 470 / count);
    this.progress.clear();
    for (let i = 0; i < count; i++) {
      const filled = i < this.curCut;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(168 + i * step, 250, step - Math.min(7, step * 0.25), 15, 6);
    }
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.combo = 0;
    this.curCut = 0;
    this.round = makeSliceRound(this.content, this.seed, index);
    this.phase = 'playing';
    this.refreshHud();
    this.hintText.setVisible(true);
    this.hintPanel.setVisible(true);
    this.showItem();
  }

  /** 현재 재료(curCut) 비주얼 생성: 재료 사각 + 목표 컷선. */
  private showItem() {
    this.itemRect?.destroy();
    const w = ITEM.halfW * 2;
    this.itemRect = this.add.rectangle(ITEM.cx, ITEM.cy, w, ITEM.h, toInt(SLICE_PROTO.item))
      .setStrokeStyle(5, toInt(SLICE_PROTO.itemEdge)).setDepth(D.item);
    if (!this.reduceMotion) {
      this.itemRect.setScale(0.9, 1);
      this.tweens.add({ targets: this.itemRect, scaleX: 1, duration: 160, ease: 'Back.easeOut' });
    }
    this.drawTarget();
  }

  private targetX(): number {
    return ITEM.cx - ITEM.halfW + this.round.targets[this.curCut] * ITEM.halfW * 2;
  }

  private drawTarget() {
    const g = this.targetGfx.clear();
    const tx = this.targetX();
    const top = ITEM.cy - ITEM.h / 2 - 16;
    const bot = ITEM.cy + ITEM.h / 2 + 16;
    // 점선 목표 컷선
    g.lineStyle(5, toInt(SLICE_PROTO.target), 0.95);
    const dash = 16;
    for (let y = top; y < bot; y += dash * 2) {
      g.lineBetween(tx, y, tx, Math.min(y + dash, bot));
    }
    // 위 삼각 마커
    g.fillStyle(toInt(SLICE_PROTO.target), 0.95);
    g.fillTriangle(tx - 14, top - 20, tx + 14, top - 20, tx, top - 2);
  }

  // ---- 입력(스와이프) ----
  private onDown(p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (this.phase !== 'playing') return;
    if (over.some((o) => o.getData?.('ui'))) return;
    if (p.worldY < SWIPE_BAND.top || p.worldY > SWIPE_BAND.bottom) return;
    this.dragging = true;
    this.dragStart = { x: p.worldX, y: p.worldY };
    burgerFeedback.unlock();
  }

  private onMove(p: Phaser.Input.Pointer) {
    if (!this.dragging) return;
    const g = this.bladeGfx.clear();
    g.lineStyle(6, toInt(SLICE_PROTO.blade), 0.9).lineBetween(this.dragStart.x, this.dragStart.y, p.worldX, p.worldY);
  }

  private onUp(p: Phaser.Input.Pointer) {
    if (!this.dragging) return;
    this.dragging = false;
    this.bladeGfx.clear();
    const dx = p.worldX - this.dragStart.x;
    const dy = p.worldY - this.dragStart.y;
    const len = Math.hypot(dx, dy);
    if (len < MIN_SWIPE) return; // 짧은 제스처는 썰기로 치지 않음(무패널티)
    // 각 오차: 수직(아래/위)에서 벗어난 각. 완벽히 세로면 0, 가로면 ~π/2.
    const angleErr = Math.atan2(Math.abs(dx), Math.abs(dy));
    // 칼이 재료 중심선(cy)을 지나는 x → 재료 길이의 분수. 교차 없으면 중점 x.
    let crossX: number;
    if (Math.abs(dy) > 1e-3) {
      const t = (ITEM.cy - this.dragStart.y) / dy;
      crossX = t >= 0 && t <= 1 ? this.dragStart.x + t * dx : (this.dragStart.x + p.worldX) / 2;
    } else {
      crossX = (this.dragStart.x + p.worldX) / 2;
    }
    let cutPos = (crossX - (ITEM.cx - ITEM.halfW)) / (ITEM.halfW * 2);
    cutPos = Math.max(-0.3, Math.min(1.3, cutPos));
    this.sliceNow(cutPos, angleErr);
  }

  /** 입력 경로(스와이프) 또는 외부(테스트)에서 현재 재료를 썬다. */
  sliceNow(cutPos: number, angleErr: number) {
    if (this.phase !== 'playing' || this.curCut >= this.round.cuts) return;
    const res = resolveSlice(this.content, this.round, this.curCut, { cutPos, angleErr }, this.combo, this.mods);
    const grade: Grade = res.botch ? 'botch' : res.perfect ? 'perfect' : 'good';
    this.totalScore += res.score;
    if (res.perfect) this.combo += 1;
    else this.combo = 0;

    this.animateCut(res, grade);
    this.flashGrade(grade);
    if (res.score > 0) this.floatScore(res.score);

    if (grade === 'perfect') {
      burgerFeedback.fire('perfect');
      this.reactAthlete('happy');
    } else if (grade === 'good') {
      burgerFeedback.fire('drop_place');
    } else {
      burgerFeedback.fire('miss_topple');
      this.reactAthlete('sad');
    }

    this.curCut += 1;
    this.refreshHud();
    this.hintText.setVisible(false);
    this.hintPanel.setVisible(false);

    const delay = this.reduceMotion ? 220 : 420;
    this.time.delayedCall(delay, () => {
      if (this.phase !== 'playing') return;
      if (this.curCut >= this.round.cuts) this.endRound();
      else this.showItem();
    });
  }

  /** 썰기 연출: 성공이면 cutX에서 두 조각으로 갈라짐, 실패면 흔들림+붉은 플래시. */
  private animateCut(res: SliceResult, grade: Grade) {
    const item = this.itemRect;
    this.itemRect = undefined;
    if (!item) return;
    const left = ITEM.cx - ITEM.halfW;
    const w = ITEM.halfW * 2;

    if (grade === 'botch') {
      item.setFillStyle(toInt(SLICE_PROTO.botch));
      if (this.reduceMotion) { this.time.delayedCall(200, () => item.destroy()); return; }
      this.tweens.add({ targets: item, x: ITEM.cx + 10, duration: 60, yoyo: true, repeat: 3, ease: 'Sine.easeInOut',
        onComplete: () => this.tweens.add({ targets: item, alpha: 0, duration: 180, onComplete: () => item.destroy() }) });
      return;
    }

    // 성공: 실제 썬 위치(cutPos)에서 좌/우 조각 분리.
    const cutX = Phaser.Math.Clamp(left + res.cutPos * w, left + 12, left + w - 12);
    const leftW = cutX - left;
    const rightW = left + w - cutX;
    item.destroy();
    const color = toInt(SLICE_PROTO.item);
    const edge = toInt(SLICE_PROTO.itemEdge);
    const lh = this.add.rectangle(left + leftW / 2, ITEM.cy, leftW, ITEM.h, color).setStrokeStyle(5, edge).setDepth(D.half);
    const rh = this.add.rectangle(cutX + rightW / 2, ITEM.cy, rightW, ITEM.h, color).setStrokeStyle(5, edge).setDepth(D.half);
    if (this.reduceMotion) { this.time.delayedCall(220, () => { lh.destroy(); rh.destroy(); }); return; }
    this.tweens.add({ targets: lh, x: lh.x - 60, angle: -8, alpha: 0, duration: 360, ease: 'Quad.easeOut', onComplete: () => lh.destroy() });
    this.tweens.add({ targets: rh, x: rh.x + 60, angle: 8, alpha: 0, duration: 360, ease: 'Quad.easeOut', onComplete: () => rh.destroy() });
    if (grade === 'perfect') this.sliceSpark(cutX);
  }

  private sliceSpark(cutX: number) {
    const flash = this.add.rectangle(cutX, ITEM.cy, 8, ITEM.h + 40, toInt(SLICE_PROTO.perfect)).setDepth(D.fx);
    this.tweens.add({ targets: flash, scaleX: 3, alpha: 0, duration: 260, ease: 'Quad.easeOut', onComplete: () => flash.destroy() });
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i - 2) * 0.3;
      const p = this.add.image(cutX, ITEM.cy, 'fx_spark_01').setDisplaySize(22, 22).setDepth(D.fx);
      this.tweens.add({ targets: p, x: cutX + Math.cos(a) * 80, y: ITEM.cy + Math.sin(a) * 90, alpha: 0, duration: 320 + 24 * i, ease: 'Quad.easeOut', onComplete: () => p.destroy() });
    }
  }

  private flashGrade(grade: Grade) {
    const color = grade === 'perfect' ? SLICE_PROTO.perfect : grade === 'good' ? SLICE_PROTO.good : SLICE_PROTO.botch;
    const label = this.label(ITEM.cx, ITEM.cy - ITEM.h / 2 - 72, COPY.grade[grade], grade === 'perfect' ? 58 : 46, D.fx + 2, color)
      .setStroke(MENU_COLOR.paper, 9);
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(460, () => label.destroy());
  }

  private floatScore(score: number) {
    const t = this.label(ITEM.cx + 120, ITEM.cy - 40, `+${score.toLocaleString('ko-KR')}`, 34, D.fx)
      .setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(360, () => t.destroy());
    else this.tweens.add({ targets: t, y: ITEM.cy - 110, alpha: 0, delay: 140, duration: 400, ease: 'Quad.easeOut', onComplete: () => t.destroy() });
  }

  private setAthlete(pose: Pose) {
    const id = this.athleteId;
    const reaction = `char_${id}_face_${pose}`;
    const useReaction = pose !== 'idle' && this.textures.exists(reaction) && ART[reaction];
    const art = useReaction ? ART[reaction] : ART[`char_${id}_idle`];
    if (!art) return;
    this.athlete.setTexture(useReaction ? reaction : `char_${id}`)
      .setOrigin(art.pivotPx[0] / art.framePx[0], art.pivotPx[1] / art.framePx[1])
      .setDisplaySize(158, 158).setPosition(112, 1066);
  }

  private reactAthlete(pose: 'happy' | 'sad') {
    this.athleteTimer?.remove();
    this.setAthlete(pose);
    this.athleteTimer = this.time.delayedCall(
      pose === 'happy' ? MOTION.athlete.happyMs : MOTION.athlete.sadMs,
      () => this.setAthlete('idle'),
    );
  }

  private endRound() {
    this.phase = 'rounddone';
    const next = this.roundIndex + 1;
    const delay = this.reduceMotion ? 260 : 520;
    this.time.delayedCall(delay, () => {
      if (next >= this.content.rounds.count) {
        burgerFeedback.fire('round_clear');
        this.showDone();
      } else {
        this.startRound(next);
      }
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.boardGfx.setVisible(false);
    this.targetGfx.setVisible(false);
    this.itemRect?.setVisible(false);
    this.athlete.setVisible(false);
    this.hintText.setVisible(false);
    this.hintPanel.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록은 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = sliceMedal(this.content, this.totalScore);
    const next = slicePointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);

    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') {
      this.add.circle(x, 418, 54, toInt(SLICE_PROTO.item)).setDepth(depth + 1);
    } else {
      this.add.image(x, 418, `medal_${medal}`).setDisplaySize(157, 157).setDepth(depth + 1);
    }
    this.label(x, 529, COPY.medal[medal], 38, depth, MENU_COLOR.primaryEdge);
    this.label(x, 590, copy.score, 32, depth, MENU_COLOR.secondary);
    this.label(x, 656, this.totalScore.toLocaleString('ko-KR'), 91, depth);

    const recordLabel = newBest ? COPY.newBest : copy.best;
    const record = this.best.toLocaleString('ko-KR');
    if (next) {
      this.resultStat(x - 148, recordLabel, record, depth);
      this.resultStat(x + 148, COPY.untilMedal.replace('{medal}', COPY.medal[next.tier]),
        `${next.remaining.toLocaleString('ko-KR')}점`, depth);
    } else {
      this.resultStat(x, recordLabel, record, depth, 568);
    }

    this.action(x, 916, 568, 106, COPY.retry, depth, true,
      () => this.scene.restart({ athleteId: this.athleteId }));
    this.action(x - 148, 1032, 272, 104, copy.back, depth, false,
      () => this.scene.start('game', { event: 'slice' }));
    this.action(x + 148, 1032, 272, 104, COPY.hub, depth, false, () => this.scene.start('hub'));
  }

  private resultStat(x: number, label: string, value: string, depth: number, width = 272) {
    this.add.graphics().setDepth(depth).fillStyle(toInt(MENU_COLOR.courtTint))
      .fillRoundedRect(x - width / 2, 733, width, 106, 24);
    this.label(x, 764, label, 29, depth + 1, MENU_COLOR.secondary);
    const number = this.label(x, 807, value, 43, depth + 1);
    number.setScale(Math.min(1, (width - 32) / number.width));
  }

  private label(x: number, y: number, text: string, size: number, depth: number, color: string = MENU_COLOR.ink) {
    return this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color })
      .setOrigin(0.5).setDepth(depth);
  }

  private panel(x: number, y: number, width: number, height: number, depth: number, primary = false) {
    const radius = Math.min(32, height / 2);
    const left = x - width / 2;
    const top = y - height / 2;
    const g = this.add.graphics().setDepth(depth);
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.25).fillRoundedRect(left, top + 5, width, height, radius);
    g.fillStyle(toInt(primary ? MENU_COLOR.primary : MENU_COLOR.paper)).fillRoundedRect(left, top, width, height, radius);
    g.lineStyle(3, toInt(primary ? MENU_COLOR.primaryEdge : MENU_COLOR.paperEdge)).strokeRoundedRect(left, top, width, height, radius);
    return g;
  }

  private action(x: number, y: number, width: number, height: number, text: string, depth: number, primary: boolean, run: () => void) {
    const panel = this.panel(x, y, width, height, depth, primary);
    const label = this.label(x, y, text, 35, depth + 1, primary ? MENU_COLOR.white : MENU_COLOR.primaryEdge);
    const zone = this.add.zone(x, y, width, height).setDepth(depth + 2).setInteractive({ useHandCursor: true });
    zone.setData('ui', true);
    bindMenuPress(zone, () => {
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      run();
    });
    return [panel, label, zone];
  }
}
