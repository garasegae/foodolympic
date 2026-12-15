import Phaser from 'phaser';
import {
  validatePourContent,
  makePourRound,
  resolvePour,
  pourMedal,
  pourPointsToNext,
  pourModsFromStats,
  NEUTRAL_POUR_MODS,
  type PourContent,
  type PourRound,
  type PourMods,
} from '../engine/pour';
import { validateCharacters } from '../engine/characters';
import rawChars from '../content/characters.json';
import { MENU_COLOR, POUR_PROTO } from './palette';
import { ART, FONT, MOTION, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import rawPour from '../content/pour-fill.json';
import menu from '../content/menu.json';

const BEST_KEY = 'foodolympic.pour.best.v1';
// 잔 형상(월드 좌표). 확정 시안 나오면 교체.
const GLASS = { cx: 360, bottomY: 1000, height: 560, halfW: 165, rimH: 18 };
const D = { glass: 10, liquid: 14, target: 18, athlete: 20, fx: 60, hud: 100, done: 200 };
const COPY = menu.pour;
type Phase = 'ready' | 'pouring' | 'resolving' | 'rounddone' | 'done';
type Pose = 'idle' | 'happy' | 'sad';

/** 입력(누름 길이)과 연출을 연결하고, 판정·점수·메달은 음료 엔진의 결과를 표시한다. */
export class PourScene extends Phaser.Scene {
  private content!: PourContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'ready';
  private roundIndex = 0;
  private glassIndex = 0;
  private round!: PourRound;
  private combo = 0;
  private totalScore = 0;
  private pourStartMs = 0;
  private liveFill = 0;
  private athleteId = 'gimbap';
  private mods: PourMods = NEUTRAL_POUR_MODS;
  private athlete!: Phaser.GameObjects.Image;
  private athleteTimer?: Phaser.Time.TimerEvent;
  private glassGfx!: Phaser.GameObjects.Graphics;
  private liquidGfx!: Phaser.GameObjects.Graphics;
  private targetGfx!: Phaser.GameObjects.Graphics;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private hintText!: Phaser.GameObjects.Text;
  private hintPanel!: Phaser.GameObjects.Graphics;

  constructor() {
    super('pour');
  }

  init(data: { athleteId?: string } = {}) {
    this.content = validatePourContent(rawPour);
    this.best = this.readBest();
    this.seed = Date.now() >>> 0; // 씬 시드(렌더 입력 — 엔진 밖)
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? 'gimbap';
    // 선택 선수의 스탯 → 음료 보정(정밀=퍼펙트창, 안정=넘침관용, 파워=점수배수).
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.athleteId) ?? roster[0];
    this.mods = pourModsFromStats(athlete.stats, this.content);
    this.athleteTimer = undefined;
    this.totalScore = 0;
    this.combo = 0;
    this.liveFill = 0;
    burgerFeedback.refreshPreferences();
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
    this.glassGfx = this.add.graphics().setDepth(D.glass);
    this.liquidGfx = this.add.graphics().setDepth(D.liquid);
    this.targetGfx = this.add.graphics().setDepth(D.target);
    this.drawGlass();
    this.athlete = this.add.image(0, 0, `char_${this.athleteId}`).setDepth(D.athlete);
    this.setAthlete('idle');
    this.buildHud();

    this.input.on('pointerdown', this.onDown, this);
    this.input.on('pointerup', this.onUp, this);
    const surface = this.game.canvas.parentElement;
    const outDown = (e: PointerEvent) => {
      if (e.target === surface && e.isPrimary && e.button === 0) this.beginPour();
    };
    const outUp = (e: PointerEvent) => {
      if (e.isPrimary) this.stopPour();
    };
    surface?.addEventListener('pointerdown', outDown);
    window.addEventListener('pointerup', outUp);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerdown', this.onDown, this);
      this.input.off('pointerup', this.onUp, this);
      surface?.removeEventListener('pointerdown', outDown);
      window.removeEventListener('pointerup', outUp);
      document.body.classList.remove('game-overlay');
    });
    this.startRound(0);
  }

  private onDown(_p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (!over.length) this.beginPour();
  }
  private onUp() {
    this.stopPour();
  }

  private beginPour() {
    if (this.phase !== 'ready') return;
    burgerFeedback.unlock();
    this.phase = 'pouring';
    this.pourStartMs = this.time.now;
    this.liveFill = 0;
    this.hintText.setVisible(false);
    this.hintPanel.setVisible(false);
    burgerFeedback.fire('drop_place');
  }

  private stopPour() {
    if (this.phase !== 'pouring') return;
    const holdTime = (this.time.now - this.pourStartMs) / 1000;
    this.resolveGlass(holdTime);
  }

  private readBest(): number {
    try {
      const best = Number(localStorage.getItem(BEST_KEY));
      return Number.isFinite(best) && best > 0 ? best : 0;
    } catch {
      return 0;
    }
  }

  /** 분수 fill → 화면 y(잔 바닥에서 위로). */
  private fillToY(fill: number): number {
    return GLASS.bottomY - Phaser.Math.Clamp(fill, 0, 1) * GLASS.height;
  }

  private drawGlass() {
    const g = this.glassGfx.clear();
    const left = GLASS.cx - GLASS.halfW;
    const topY = GLASS.bottomY - GLASS.height;
    const w = GLASS.halfW * 2;
    // 잔 그림자
    g.fillStyle(toInt(MENU_COLOR.shadow), 0.2)
      .fillEllipse(GLASS.cx, GLASS.bottomY + 34, w * 1.02, 48);
    // 유리 몸통(살짝 사다리꼴 느낌의 둥근 사각형)
    g.fillStyle(toInt(POUR_PROTO.glassBody), 0.22)
      .fillRoundedRect(left, topY, w, GLASS.height + GLASS.rimH, 30);
    g.lineStyle(6, toInt(POUR_PROTO.glassEdge), 0.95)
      .strokeRoundedRect(left, topY, w, GLASS.height + GLASS.rimH, 30);
  }

  private drawLiquid(fill: number, overflowing: boolean) {
    const g = this.liquidGfx.clear();
    const left = GLASS.cx - GLASS.halfW + 6;
    const w = GLASS.halfW * 2 - 12;
    const shown = Math.min(fill, 1);
    const topY = this.fillToY(shown);
    const h = GLASS.bottomY - topY;
    if (h <= 0) return;
    g.fillStyle(toInt(overflowing ? POUR_PROTO.overflow : POUR_PROTO.liquid), 0.95)
      .fillRoundedRect(left, topY, w, h, 10);
    // 표면 거품 라인
    g.fillStyle(toInt(POUR_PROTO.foam), 0.9).fillRoundedRect(left, topY - 3, w, 12, 6);
    // 넘침: 잔 밖으로 흘러내리는 표시
    if (overflowing) {
      g.fillStyle(toInt(POUR_PROTO.overflow), 0.85)
        .fillRoundedRect(GLASS.cx - 10, GLASS.bottomY - GLASS.height - 24, 20, 40, 8);
    }
  }

  private drawTarget(target: number) {
    const g = this.targetGfx.clear();
    const y = this.fillToY(target);
    const left = GLASS.cx - GLASS.halfW - 18;
    const right = GLASS.cx + GLASS.halfW + 18;
    g.lineStyle(5, toInt(POUR_PROTO.target), 0.92);
    for (let x = left; x < right; x += 26) {
      g.lineBetween(x, y, Math.min(right, x + 15), y);
    }
    g.fillStyle(toInt(POUR_PROTO.target), 0.92)
      .fillTriangle(right + 2, y - 11, right + 2, y + 11, right - 14, y);
  }

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(242, 79, 420, 100, D.hud);
    const title = this.label(56, 79, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const hub = this.action(588, 79, 200, 100, COPY.hub, D.hud, true, () => this.scene.start('hub'));
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    const glasses = this.label(57, 222, COPY.glasses, 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...hub, matchPanel,
      this.roundText, this.scoreText, glasses, this.progress]).setDepth(D.hud);
    this.hintText = this.label(x, 1108, COPY.hold, 34, D.fx + 1);
    this.hintPanel = this.panel(x, 1108, this.hintText.width + 48, 66, D.fx);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    const count = this.round.glasses;
    const step = Math.min(55, 470 / count);
    this.progress.clear();
    for (let i = 0; i < count; i++) {
      const filled = i < this.glassIndex;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(168 + i * step, 214, step - Math.min(7, step * 0.25), 17, 6);
    }
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.glassIndex = 0;
    this.combo = 0;
    this.round = makePourRound(this.content, this.seed, index);
    this.phase = 'ready';
    this.liveFill = 0;
    this.drawLiquid(0, false);
    this.drawTarget(this.round.targets[0]);
    this.refreshHud();
    this.hintText.setVisible(true);
    this.hintPanel.setVisible(true);
  }

  update() {
    if (this.phase !== 'pouring') return;
    const holdTime = (this.time.now - this.pourStartMs) / 1000;
    this.liveFill = this.round.pourRate * holdTime;
    const target = this.round.targets[this.glassIndex];
    const overflowLimit = target + this.content.glass.overflowMargin + this.mods.grace;
    const overflowing = this.liveFill > overflowLimit;
    this.drawLiquid(this.liveFill, overflowing);
    // 손을 떼지 않아도 확실히 넘치면 자동 종료(무한 보유 방지).
    if (this.liveFill > overflowLimit + 0.08) this.resolveGlass(holdTime);
  }

  private resolveGlass(holdTime: number) {
    this.phase = 'resolving';
    const target = this.round.targets[this.glassIndex];
    const res = resolvePour(this.content, this.round, this.glassIndex, holdTime, this.combo, this.mods);
    this.drawLiquid(Math.min(res.fill, 1), res.overflow);

    const y = this.fillToY(Math.min(res.fill, 1));
    this.totalScore += res.score;
    if (res.overflow) {
      this.combo = 0;
      burgerFeedback.fire('miss_topple');
      this.reactAthlete('sad');
      this.showReaction(COPY.overflow, GLASS.cx, Math.max(360, y - 70));
      this.spill();
    } else {
      this.combo = res.perfect ? this.combo + 1 : 0;
      burgerFeedback.fire('drop_place');
      if (res.perfect) {
        burgerFeedback.fire('perfect');
        this.perfect(GLASS.cx, y - 54);
        this.reactAthlete('happy');
      }
      this.floatScore(res.score, GLASS.cx, y);
    }
    this.refreshHud();
    this.time.delayedCall(res.overflow ? 640 : res.perfect ? 560 : 440, () => this.nextGlass());
    void target;
  }

  private nextGlass() {
    this.glassIndex += 1;
    this.refreshHud();
    if (this.glassIndex >= this.round.glasses) {
      this.endRound();
      return;
    }
    this.liveFill = 0;
    this.drawLiquid(0, false);
    this.drawTarget(this.round.targets[this.glassIndex]);
    this.hintText.setVisible(true);
    this.hintPanel.setVisible(true);
    this.phase = 'ready';
  }

  private endRound() {
    const next = this.roundIndex + 1;
    if (next >= this.content.rounds.count) {
      burgerFeedback.fire('round_clear');
      this.showDone();
    } else {
      this.startRound(next);
    }
  }

  private floatScore(score: number, x: number, y: number) {
    const t = this.label(Phaser.Math.Clamp(x, 80, 640), y - 18, `+${score.toLocaleString('ko-KR')}`, 36, D.fx)
      .setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(380, () => t.destroy());
    else this.tweens.add({ targets: t, y: y - 70, alpha: 0, delay: 150, duration: 420, ease: 'Quad.easeOut', onComplete: () => t.destroy() });
  }

  private perfect(x: number, y: number) {
    const pop = this.add.image(Phaser.Math.Clamp(x, 132, 588), y, 'fx_perfect').setDepth(D.fx + 2);
    const scale = Math.min(244 / pop.width, 80 / pop.height);
    pop.setScale(this.reduceMotion ? scale : scale * 0.76);
    this.burst(x, y + 54);
    if (!this.reduceMotion) this.tweens.add({ targets: pop, scale, duration: 150, ease: 'Back.easeOut' });
    this.time.delayedCall(500, () => pop.destroy());
  }

  private spill() {
    if (this.reduceMotion) return;
    const topY = GLASS.bottomY - GLASS.height - 10;
    for (let i = 0; i < 6; i++) {
      const dir = i % 2 ? 1 : -1;
      const drop = this.add.circle(GLASS.cx + dir * (10 + i * 6), topY, 9, toInt(POUR_PROTO.overflow), 0.85).setDepth(D.fx);
      this.tweens.add({
        targets: drop, x: drop.x + dir * 60, y: GLASS.bottomY + 40, alpha: 0,
        duration: 420 + i * 20, ease: 'Quad.easeIn', onComplete: () => drop.destroy(),
      });
    }
  }

  private burst(x: number, y: number) {
    if (this.reduceMotion) return;
    const ring = this.add.ellipse(x, y, 60, 48).setStrokeStyle(5, toInt(MENU_COLOR.brass), 0.86).setDepth(D.fx);
    this.tweens.add({ targets: ring, scale: 1.45, alpha: 0, duration: 340, ease: 'Quad.easeOut', onComplete: () => ring.destroy() });
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const p = this.add.image(x, y, 'fx_spark_01').setDisplaySize(26, 26).setDepth(D.fx);
      this.tweens.add({
        targets: p, x: x + Math.cos(a) * 90, y: y + Math.sin(a) * 60, alpha: 0,
        duration: 300 + 30 * i, ease: 'Quad.easeOut', onComplete: () => p.destroy(),
      });
    }
  }

  private setAthlete(pose: Pose) {
    const id = this.athleteId;
    const reaction = `char_${id}_face_${pose}`;
    const useReaction = pose !== 'idle' && this.textures.exists(reaction) && ART[reaction];
    const art = useReaction ? ART[reaction] : ART[`char_${id}_idle`];
    if (!art) return;
    this.athlete.setTexture(useReaction ? reaction : `char_${id}`)
      .setOrigin(art.pivotPx[0] / art.framePx[0], art.pivotPx[1] / art.framePx[1])
      .setDisplaySize(158, 158).setPosition(108, 930);
  }

  private reactAthlete(pose: 'happy' | 'sad') {
    this.athleteTimer?.remove();
    this.setAthlete(pose);
    this.athleteTimer = this.time.delayedCall(
      pose === 'happy' ? MOTION.athlete.happyMs : MOTION.athlete.sadMs,
      () => this.setAthlete('idle'),
    );
  }

  private showReaction(text: string, x: number, y: number) {
    const label = this.label(x, y, text, 58, D.fx + 2, MENU_COLOR.primaryEdge).setStroke(MENU_COLOR.paper, 10);
    if (!this.reduceMotion) {
      label.setScale(0.72);
      this.tweens.add({ targets: label, scale: 1, duration: 160, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(580, () => label.destroy());
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.glassGfx.setVisible(false);
    this.liquidGfx.setVisible(false);
    this.targetGfx.setVisible(false);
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
    const medal = pourMedal(this.content, this.totalScore);
    const next = pourPointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);

    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') {
      this.add.circle(x, 418, 54, toInt(POUR_PROTO.liquid)).setDepth(depth + 1);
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
      () => this.scene.start('game', { event: 'pour' }));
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
    bindMenuPress(zone, () => {
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      run();
    });
    return [panel, label, zone];
  }
}
