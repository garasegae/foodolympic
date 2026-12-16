import Phaser from 'phaser';
import {
  validateServeContent,
  makeServeRound,
  resolveOrder,
  serveMedal,
  servePointsToNext,
  serveModsFromStats,
  NEUTRAL_SERVE_MODS,
  type ServeContent,
  type ServeRound,
  type ServeMods,
} from '../engine/serve';
import { validateCharacters } from '../engine/characters';
import rawChars from '../content/characters.json';
import { MENU_COLOR, SERVE_FEEDBACK } from './palette';
import { ART, FONT, MOTION, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { loadFestivalArt, serveFeedback } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, installPauseButton } from './pause';
import rawServe from '../content/serve-order.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { JUICE, flawlessFinale } from './juice';

const BEST_KEY = 'foodolympic.serve.best.v1';
const D = { chip: 16, order: 20, fx: 60, hud: 100, done: 200 };
const COPY = menu.serve;
const TICKET = { width: 648, top: 286, height: 214, inset: 28, chipY: 429, chipGap: 9 };
const PALETTE_BUTTON = { width: 196, height: 128, gap: 22, bottom: 1248 };

type Phase = 'playing' | 'rounddone' | 'done';
type Pose = 'idle' | 'happy' | 'sad';
interface IngredientButton {
  idx: number;
  cx: number;
  cy: number;
  frame: Phaser.GameObjects.Graphics;
  release?: Phaser.Time.TimerEvent;
}

/** 주문 순서대로 재료를 탭해 요리를 완성·서빙한다. 제한시간 안에 못 하면 실패. */
export class ServeScene extends Phaser.Scene {
  private content!: ServeContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: ServeRound;
  private combo = 0;
  private totalScore = 0;
  private judged = 0; // 서빙한 주문 수(피날레 조건)
  private flawed = false;
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private mods: ServeMods = NEUTRAL_SERVE_MODS;

  private orderIndex = 0;
  private taps: number[] = []; // 현재 주문에 누른 재료열
  private matched = 0; // 레시피에서 맞춘 칸 수(= pointer)
  private timeLeft = 0;
  private orderTime = 0;

  private readonly fb = serveFeedback;
  private athlete!: Phaser.GameObjects.Image;
  private athleteTimer?: Phaser.Time.TimerEvent;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private orderLabel!: Phaser.GameObjects.Text;
  private ticket!: Phaser.GameObjects.Graphics;
  private orderLayer!: Phaser.GameObjects.Container;
  private timerBar!: Phaser.GameObjects.Graphics;
  private buttons: IngredientButton[] = [];
  private buttonLayer!: Phaser.GameObjects.Container;
  private gradeLabel?: Phaser.GameObjects.Text;

  constructor() { super('serve'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateServeContent(rawServe);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? 'gimbap';
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.athleteId) ?? roster[0];
    this.mods = serveModsFromStats(athlete.stats, this.content);
    this.fb.refreshPreferences();
    this.totalScore = 0;
    this.combo = 0;
    this.judged = 0;
    this.flawed = false;
    this.orderIndex = 0;
    this.taps = [];
    this.matched = 0;
    this.athleteTimer = undefined;
    this.buttons = [];
    this.gradeLabel = undefined;
  }

  preload() {
    const id = this.athleteId;
    const shared = ['bg_clean', 'medal_gold', 'medal_silver', 'medal_bronze',
      `char_${id}_face_happy`, `char_${id}_face_sad`];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    if (!this.textures.exists(`char_${id}`)) this.load.image(`char_${id}`, TEX[`char_${id}`]);
    if (!this.textures.exists('icon_pause')) this.load.svg('icon_pause', TEX.icon_pause, { width: 64, height: 64 });
    loadFestivalArt(this, [
      ...this.content.ingredients.map((_, index) => this.ingredientTexture(index)),
      'serve_check', 'serve_fx_perfect', 'serve_fx_mistake', 'hub_thumb_serve',
    ]);
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.athlete = this.add.image(0, 0, `char_${this.athleteId}`).setDepth(D.chip);
    this.setAthlete('idle');
    const x = this.content.world.width / 2;
    this.ticket = this.panel(x, TICKET.top + TICKET.height / 2, TICKET.width, TICKET.height, D.order);
    this.timerBar = this.add.graphics().setDepth(D.order + 1);
    this.orderLayer = this.add.container(0, 0).setDepth(D.order + 2);
    this.buttonLayer = this.add.container(0, 0).setDepth(D.chip);
    this.buildHud();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      document.body.classList.remove('game-overlay');
    });
    this.startRound(0);
  }

  private readBest(): number {
    try {
      const best = Number(localStorage.getItem(BEST_KEY));
      return Number.isFinite(best) && best > 0 ? best : 0;
    } catch { return 0; }
  }

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(x, EVENT_HEADER.y, EVENT_HEADER.width, EVENT_HEADER.height, D.hud);
    const title = this.label(56, EVENT_HEADER.y, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const pause = installPauseButton(this, {
      event: 'serve', fb: this.fb,
      athleteId: () => this.athleteId, canPause: () => this.phase === 'playing',
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.comboText = this.label(57, 222, '', 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...pause, matchPanel,
      this.roundText, this.scoreText, this.comboText, this.progress]).setDepth(D.hud);
    this.orderLabel = this.label(x, 325, '', 31, D.order + 1, MENU_COLOR.primaryEdge);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    this.comboText.setText(this.combo > 1 ? `${COPY.combo} ${this.combo}` : '');
    const count = this.round.orders.length;
    const step = Math.min(55, 374 / Math.max(1, count));
    const start = 658 - count * step;
    this.progress.clear();
    for (let i = 0; i < count; i++) {
      const filled = i < this.orderIndex;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(start + i * step, 215, step - Math.min(7, step * 0.25), 14, 6);
    }
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.combo = 0;
    this.orderIndex = 0;
    this.round = makeServeRound(this.content, this.seed, index);
    this.phase = 'playing';
    this.buildButtons();
    this.refreshHud();
    this.beginOrder();
  }

  // 하단 재료 버튼(팔레트). 라운드마다 재구성(팔레트 크기 변동).
  private buildButtons() {
    this.buttons.forEach((button) => button.release?.remove());
    this.buttonLayer.removeAll(true);
    this.buttons = [];
    const palette = this.round.palette;
    const x = this.content.world.width / 2;
    const perRow = Math.min(3, palette);
    const rows = Math.ceil(palette / perRow);
    const { width: bw, height: bh, gap, bottom } = PALETTE_BUTTON;
    const topY = bottom - rows * bh - (rows - 1) * gap;
    for (let p = 0; p < palette; p++) {
      const row = Math.floor(p / perRow);
      const inRow = Math.min(perRow, palette - row * perRow);
      const col = p % perRow;
      const rowW = inRow * bw + (inRow - 1) * gap;
      const cx = x - rowW / 2 + bw / 2 + col * (bw + gap);
      const cy = topY + bh / 2 + row * (bh + gap);
      // 표시 위치가 바뀌어도 주문표와 버튼은 같은 재료 id의 그림을 쓴다.
      const id = this.round.buttonOrder[p];
      const button = { idx: id, cx, cy, frame: this.add.graphics() };
      this.drawButton(button, false);
      const icon = this.add.image(cx, cy, this.ingredientTexture(id)).setDisplaySize(96, 96);
      const zone = this.add.zone(cx, cy, bw, bh).setInteractive({ useHandCursor: true });
      zone.setData('ui', true);
      bindMenuPress(zone, () => this.onTap(id));
      this.buttonLayer.add([button.frame, icon, zone]);
      this.buttons.push(button);
    }
  }

  private ingredientTexture(index: number): string {
    return `serve_ingredient_${this.content.ingredients[index]}`;
  }

  private drawButton({ frame, cx, cy }: IngredientButton, pressed: boolean) {
    const { width: w, height: h } = PALETTE_BUTTON;
    const left = cx - w / 2;
    const top = cy - h / 2;
    frame.clear();
    frame.fillStyle(toInt(MENU_COLOR.shadow), 0.28).fillRoundedRect(left, top + 6, w, h, 22);
    frame.fillStyle(toInt(pressed ? MENU_COLOR.courtTint : MENU_COLOR.paper)).fillRoundedRect(left, top, w, h, 22);
    frame.lineStyle(4, toInt(pressed ? MENU_COLOR.primary : MENU_COLOR.paperEdge))
      .strokeRoundedRect(left, top, w, h, 22);
  }

  private beginOrder() {
    this.taps = [];
    this.matched = 0;
    const order = this.round.orders[this.orderIndex];
    this.orderTime = order.recipe.length * this.round.timePerRecipe;
    this.timeLeft = this.orderTime;
    this.orderLabel.setText(`${COPY.orderLabel} ${this.orderIndex + 1}/${this.round.orders.length} · ${COPY.tap}`);
    this.drawOrder();
  }

  // 현재 주문의 레시피를 재료 칩 행으로 그린다(맞춘 칸은 체크 표시).
  private drawOrder() {
    this.orderLayer.removeAll(true);
    const recipe = this.round.orders[this.orderIndex].recipe;
    const x = this.content.world.width / 2;
    const { chipY: y, chipGap: gap, width, inset } = TICKET;
    const size = Math.min(80, Math.floor((width - inset * 2 - (recipe.length - 1) * gap) / recipe.length));
    const total = recipe.length * size + (recipe.length - 1) * gap;
    const startX = x - total / 2 + size / 2;
    recipe.forEach((ing, i) => {
      const cx = startX + i * (size + gap);
      const done = i < this.matched;
      const g = this.add.graphics();
      const next = i === this.matched;
      g.fillStyle(toInt(done ? MENU_COLOR.courtTint : MENU_COLOR.white))
        .fillRoundedRect(cx - size / 2, y - size / 2, size, size, 14);
      g.lineStyle(next ? 5 : 2, toInt(next ? MENU_COLOR.primary : MENU_COLOR.paperEdge))
        .strokeRoundedRect(cx - size / 2, y - size / 2, size, size, 14);
      const icon = this.add.image(cx, y, this.ingredientTexture(ing))
        .setDisplaySize(size * 0.87, size * 0.87).setAlpha(done ? 0.5 : 1);
      this.orderLayer.add([g, icon]);
      if (done) {
        const badge = this.add.image(cx + size * 0.28, y + size * 0.28, 'serve_check')
          .setDisplaySize(size * 0.4, size * 0.4);
        this.orderLayer.add(badge);
      }
    });
  }

  private onTap(idx: number) {
    if (this.phase !== 'playing') return;
    if (this.fb.isSoundOn()) this.fb.unlock();
    const recipe = this.round.orders[this.orderIndex].recipe;
    this.taps.push(idx);
    const btn = this.buttons.find((b) => b.idx === idx);
    if (btn) {
      btn.release?.remove();
      this.drawButton(btn, true);
      btn.release = this.time.delayedCall(90, () => this.drawButton(btn, false));
    }

    if (idx === recipe[this.matched]) {
      this.matched += 1;
      if (this.matched >= recipe.length) this.completeOrder();
      else {
        this.fb.firePitched('serve_tap', this.matched);
        this.drawOrder();
      }
    } else {
      // 틀린 재료 — 실수(진행은 안 함). 깜빡 경고.
      this.flashGrade(COPY.mistake, SERVE_FEEDBACK.mistake, 40, this.content.world.width / 2, 540);
      this.fb.fire('serve_mistake');
      this.orderFx('serve_fx_mistake');
      if (btn && !this.reduceMotion) this.cameras.main.shake(90, 0.004);
    }
  }

  private completeOrder() {
    const res = resolveOrder(this.content, this.round, this.orderIndex, this.taps, this.combo, this.mods);
    this.totalScore += res.score;
    if (res.perfect) {
      this.combo += 1;
      this.judged += 1;
      this.flashGrade(COPY.perfect, SERVE_FEEDBACK.perfect, 52, this.content.world.width / 2, 540);
      this.fb.firePitched('serve_perfect', this.combo);
      this.orderFx('serve_fx_perfect');
      this.reactAthlete('happy');
    } else {
      this.combo = 0;
      this.flawed = true;
      this.judged += 1;
      this.flashGrade(COPY.served, SERVE_FEEDBACK.good, 46, this.content.world.width / 2, 540);
      this.fb.fire('serve_complete');
      if (this.combo % 3 === 0) this.reactAthlete('happy');
    }
    this.floatScore(res.score, this.content.world.width / 2, 603);
    this.advanceOrder();
  }

  private failOrder() {
    // 시간 초과 — 미완성 제출(엔진이 0점·콤보 리셋 처리).
    this.combo = 0;
    this.flawed = true;
    this.flashGrade(COPY.timeout, SERVE_FEEDBACK.mistake, 46, this.content.world.width / 2, 540);
    this.fb.fire('serve_timeout');
    this.orderFx('serve_fx_mistake');
    this.reactAthlete('sad');
    this.advanceOrder();
  }

  private advanceOrder() {
    this.orderIndex += 1;
    this.refreshHud();
    if (this.orderIndex >= this.round.orders.length) {
      this.orderLayer.removeAll(true);
      this.timerBar.clear();
      this.endRound();
    } else {
      this.beginOrder();
    }
  }

  update(_t: number, delta: number) {
    if (this.phase !== 'playing') return;
    this.timeLeft = Math.max(0, this.timeLeft - delta / 1000);
    this.drawTimer();
    if (this.timeLeft <= 0) this.failOrder();
  }

  private drawTimer() {
    const x = this.content.world.width / 2;
    const w = TICKET.width - TICKET.inset * 2;
    const y = 359;
    const frac = this.orderTime > 0 ? this.timeLeft / this.orderTime : 0;
    const g = this.timerBar.clear();
    g.fillStyle(toInt(MENU_COLOR.inactive)).fillRoundedRect(x - w / 2, y, w, 18, 9);
    const col = frac < 0.3 ? SERVE_FEEDBACK.mistake : MENU_COLOR.primary;
    g.fillStyle(toInt(col)).fillRoundedRect(x - w / 2, y, Math.max(0, w * frac), 18, 9);
  }

  private orderFx(key: 'serve_fx_perfect' | 'serve_fx_mistake') {
    const fx = this.add.image(this.content.world.width / 2 - 144, 540, key)
      .setDisplaySize(64, 64).setDepth(D.fx);
    if (this.reduceMotion) this.time.delayedCall(230, () => fx.destroy());
    else this.tweens.add({ targets: fx, y: 506, alpha: 0, duration: 330, onComplete: () => fx.destroy() });
  }

  private flashGrade(text: string, color: string | number, size: number, x: number, y: number) {
    this.gradeLabel?.destroy();
    const c = typeof color === 'number' ? `#${color.toString(16).padStart(6, '0')}` : color;
    const label = this.label(x, y, text, size, D.fx + 2, c).setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(440, () => label.destroy());
  }

  private floatScore(score: number, x: number, y: number) {
    const sign = score < 0 ? '' : '+';
    const t = this.label(x, y, `${sign}${score.toLocaleString('ko-KR')}`, 34, D.fx,
      score <= 0 ? SERVE_FEEDBACK.mistake : MENU_COLOR.ink).setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(360, () => t.destroy());
    else this.tweens.add({ targets: t, y: y - 46, alpha: 0, duration: 460, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
  }

  private setAthlete(pose: Pose) {
    const id = this.athleteId;
    const reaction = `char_${id}_face_${pose}`;
    const useReaction = pose !== 'idle' && this.textures.exists(reaction) && ART[reaction];
    const art = useReaction ? ART[reaction] : ART[`char_${id}_idle`];
    if (!art) return;
    this.athlete.setTexture(useReaction ? reaction : `char_${id}`)
      .setOrigin(art.pivotPx[0] / art.framePx[0], art.pivotPx[1] / art.framePx[1])
      .setDisplaySize(140, 140).setPosition(108, 760);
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
      if (next >= this.content.rounds.count) this.showDone();
      else this.startRound(next);
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.athlete.setVisible(false);
    this.ticket.setVisible(false);
    this.buttons.forEach((button) => button.release?.remove());
    this.buttonLayer.removeAll(true);
    this.orderLayer.removeAll(true);
    this.timerBar.clear();
    this.orderLabel.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = serveMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    const next = servePointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);

    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') {
      this.add.image(x, 418, 'hub_thumb_serve').setDisplaySize(142, 142).setDepth(depth + 1);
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
      () => this.scene.start('game', { event: 'serve' }));
    this.action(x + 148, 1032, 272, 104, COPY.hub, depth, false, () => this.scene.start('hub'));

    if (!this.flawed && this.judged >= JUICE.finale.minJudgments) {
      flawlessFinale(this, { x, y: 418, depth: depth + 20, label: menu.juice.flawless, fb: this.fb, cue: 'serve_perfect' });
    }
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
