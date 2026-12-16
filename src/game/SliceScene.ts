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
import { MENU_COLOR, SLICE_FEEDBACK } from './palette';
import { ART, FONT, MOTION, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { applyFestivalPivot, loadFestivalArt, sliceArt, sliceFeedback } from './festivalEventArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, installPauseButton } from './pause';
import rawSlice from '../content/slice-cut.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { JUICE, flawlessFinale } from './juice';

const BEST_KEY = 'foodolympic.slice.best.v1';
const ITEM = sliceArt.itemWorld;
const LEFT = ITEM.cx - ITEM.width / 2;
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
  private judged = 0;      // 손맛: 판정한 썰기 수
  private flawed = false;  // 손맛: 퍼펙트가 아닌 판정이 하나라도 있었는가
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private mods: SliceMods = NEUTRAL_SLICE_MODS;

  private dragPointer?: number;
  private dragStart = { x: 0, y: 0 };
  private swipeSoundPlayed = false;

  private board!: Phaser.GameObjects.Image;
  private itemShadow!: Phaser.GameObjects.Ellipse;
  private ingredient?: Phaser.GameObjects.Image;
  private targetGfx!: Phaser.GameObjects.Graphics;
  private bladeGfx!: Phaser.GameObjects.Graphics;
  private blade!: Phaser.GameObjects.Image;
  private athlete!: Phaser.GameObjects.Image;
  private athleteTimer?: Phaser.Time.TimerEvent;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private hintText!: Phaser.GameObjects.Text;
  private hintPanel!: Phaser.GameObjects.Graphics;
  private gradeLabel?: Phaser.GameObjects.Text;
  private scoreLabel?: Phaser.GameObjects.Text;

  constructor() {
    super('slice');
  }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateSliceContent(rawSlice);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0); // 씬 시드(렌더 입력 — 엔진 밖). 대회는 고정 시드 주입.
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? 'gimbap';
    // 선택 선수 스탯 → 썰기 보정(정밀=위치 퍼펙트창, 안정=위치 허용, 파워=점수배수).
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.athleteId) ?? roster[0];
    this.mods = sliceModsFromStats(athlete.stats, this.content);
    this.athleteTimer = undefined;
    this.totalScore = 0;
    this.combo = 0;
    this.judged = 0;
    this.flawed = false;
    this.curCut = 0;
    this.dragPointer = undefined;
    this.ingredient = undefined;
    this.gradeLabel = undefined;
    this.scoreLabel = undefined;
    sliceFeedback.refreshPreferences();
  }

  preload() {
    const id = this.athleteId;
    const shared = ['bg_clean', 'fx_spark_01', 'medal_gold', 'medal_silver',
      'medal_bronze', `char_${id}_face_happy`, `char_${id}_face_sad`];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    if (!this.textures.exists(`char_${id}`)) this.load.image(`char_${id}`, TEX[`char_${id}`]);
    if (!this.textures.exists('icon_pause')) this.load.svg('icon_pause', TEX.icon_pause, { width: 64, height: 64 });
    const produceArt = sliceArt.produce.flatMap((name) => [`slice_item_${name}`, `slice_item_face_${name}`]);
    loadFestivalArt(this, ['slice_board', 'slice_blade', 'hub_thumb_slice', ...produceArt]);
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    const board = sliceArt.boardWorld;
    this.board = this.add.image(ITEM.cx, ITEM.cy + board.offsetY, 'slice_board')
      .setDisplaySize(board.width, board.height).setDepth(D.board);
    this.itemShadow = this.add.ellipse(ITEM.cx, ITEM.cy + ITEM.height / 2 - 8, ITEM.width - 12, 33,
      toInt(MENU_COLOR.shadow), 0.28).setDepth(D.board + 1);
    this.targetGfx = this.add.graphics().setDepth(D.target);
    this.bladeGfx = this.add.graphics().setDepth(D.blade);
    this.blade = applyFestivalPivot(this.add.image(0, 0, 'slice_blade'), 'slice_blade')
      .setDisplaySize(sliceArt.bladeWorld.width, sliceArt.bladeWorld.height).setDepth(D.blade + 1).setVisible(false);
    this.athlete = this.add.image(0, 0, `char_${this.athleteId}`).setDepth(D.athlete);
    this.setAthlete('idle');
    this.buildHud();

    this.input.on('pointerdown', this.onDown, this);
    this.input.on('pointermove', this.onMove, this);
    this.input.on('pointerup', this.onUp, this);
    this.input.on('pointerupoutside', this.onUp, this);
    // Phaser also routes native touchcancel through pointerup. Clear the gesture before it can score.
    const cancel = () => { if (this.scene.isActive()) this.cancelSwipe(); };
    window.addEventListener('touchcancel', cancel, true);
    window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('blur', cancel);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerdown', this.onDown, this);
      this.input.off('pointermove', this.onMove, this);
      this.input.off('pointerup', this.onUp, this);
      this.input.off('pointerupoutside', this.onUp, this);
      window.removeEventListener('touchcancel', cancel, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('blur', cancel);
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

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(x, EVENT_HEADER.y, EVENT_HEADER.width, EVENT_HEADER.height, D.hud);
    const title = this.label(56, EVENT_HEADER.y, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const pause = installPauseButton(this, {
      event: 'slice', fb: sliceFeedback,
      athleteId: () => this.athleteId, canPause: () => this.phase === 'playing',
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.comboText = this.label(57, 222, '', 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...pause, matchPanel,
      this.roundText, this.scoreText, this.comboText, this.progress]).setDepth(D.hud);
    this.hintText = this.label(x, 1128, COPY.swipe, 32, D.fx + 1);
    this.hintPanel = this.panel(x, 1128, this.hintText.width + 48, 66, D.fx);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    this.comboText.setText(this.combo > 1 ? `${COPY.combo} ${this.combo}` : '');
    const count = this.round.cuts;
    const step = Math.min(55, 374 / count);
    const start = 658 - count * step;
    this.progress.clear();
    for (let i = 0; i < count; i++) {
      const filled = i < this.curCut;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(start + i * step, 215, step - Math.min(7, step * 0.25), 14, 6);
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

  private get produce() {
    const index = this.roundIndex * this.content.rounds.cutsPerRound + this.curCut;
    return sliceArt.produce[index % sliceArt.produce.length] as keyof typeof sliceArt.faceProfile;
  }

  private showItem() {
    this.ingredient = this.add.image(ITEM.cx, ITEM.cy, `slice_item_${this.produce}`)
      .setDisplaySize(ITEM.width, ITEM.height).setDepth(D.item);
    this.itemShadow.setVisible(true);
    this.drawTarget();
  }

  private targetX(): number {
    return LEFT + this.round.targets[this.curCut] * ITEM.width;
  }

  private drawTarget() {
    const g = this.targetGfx.clear();
    const tx = this.targetX();
    const top = ITEM.cy - ITEM.height / 2 - 11;
    const bot = ITEM.cy + ITEM.height / 2 + 15;
    for (let y = top; y < bot; y += 26) {
      const end = Math.min(y + 16, bot);
      g.lineStyle(10, toInt(MENU_COLOR.primaryEdge)).lineBetween(tx, y, tx, end);
      g.lineStyle(5, toInt(MENU_COLOR.white)).lineBetween(tx, y, tx, end);
    }
    g.fillStyle(toInt(MENU_COLOR.primaryEdge)).fillTriangle(tx - 16, top - 29, tx + 16, top - 29, tx, top - 7);
    g.fillStyle(toInt(MENU_COLOR.white)).fillTriangle(tx - 9, top - 25, tx + 9, top - 25, tx, top - 13);
  }

  // ---- 입력(스와이프) ----
  private onDown(p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (this.phase !== 'playing' || !this.ingredient || this.dragPointer !== undefined) return;
    if (over.some((o) => o.getData?.('ui'))) return;
    if (p.worldY < SWIPE_BAND.top || p.worldY > SWIPE_BAND.bottom) return;
    this.dragPointer = p.id;
    this.dragStart = { x: p.worldX, y: p.worldY };
    this.swipeSoundPlayed = false;
    if (sliceFeedback.isSoundOn()) sliceFeedback.unlock();
  }

  private onMove(p: Phaser.Input.Pointer) {
    if (p.id !== this.dragPointer) return;
    const { x, y } = this.dragStart;
    const dx = p.worldX - x;
    const dy = p.worldY - y;
    this.playSwipeSound(Math.hypot(dx, dy));
    this.bladeGfx.clear()
      .lineStyle(16, toInt(MENU_COLOR.primaryEdge), 0.55).lineBetween(x, y, p.worldX, p.worldY)
      .lineStyle(10, toInt(MENU_COLOR.brass), 0.95).lineBetween(x, y, p.worldX, p.worldY)
      .lineStyle(5, toInt(MENU_COLOR.white)).lineBetween(x, y, p.worldX, p.worldY);
    this.blade.setPosition(p.worldX, p.worldY).setRotation(Math.atan2(dy, dx) + Math.PI / 2)
      .setVisible(!this.reduceMotion);
  }

  private playSwipeSound(distance: number) {
    if (distance < 26 || this.swipeSoundPlayed) return;
    this.swipeSoundPlayed = true;
    sliceFeedback.fire('slice_swipe');
  }

  private cancelSwipe() {
    this.dragPointer = undefined;
    this.bladeGfx.clear();
    this.blade.setVisible(false);
  }

  private onUp(p: Phaser.Input.Pointer) {
    if (p.id !== this.dragPointer) return;
    this.cancelSwipe();
    const dx = p.worldX - this.dragStart.x;
    const dy = p.worldY - this.dragStart.y;
    const len = Math.hypot(dx, dy);
    if (len < MIN_SWIPE) return; // 짧은 제스처는 썰기로 치지 않음(무패널티)
    this.playSwipeSound(len);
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
    let cutPos = (crossX - LEFT) / ITEM.width;
    cutPos = Math.max(-0.3, Math.min(1.3, cutPos));
    this.sliceNow(cutPos, angleErr);
  }

  /** 입력 경로(스와이프) 또는 외부(테스트)에서 현재 재료를 썬다. */
  sliceNow(cutPos: number, angleErr: number) {
    if (this.phase !== 'playing' || !this.ingredient) return;
    const res = resolveSlice(this.content, this.round, this.curCut, { cutPos, angleErr }, this.combo, this.mods);
    const grade: Grade = res.botch ? 'botch' : res.perfect ? 'perfect' : 'good';
    this.totalScore += res.score;
    this.judged += 1;
    if (res.perfect) this.combo += 1;
    else { this.combo = 0; this.flawed = true; }

    this.animateCut(res, grade);
    this.flashGrade(grade);
    this.scoreLabel?.destroy();
    this.scoreLabel = undefined;
    if (res.score > 0) this.floatScore(res.score);

    if (grade === 'perfect') {
      sliceFeedback.firePitched('slice_clean', this.combo);
      this.reactAthlete('happy');
    } else if (grade === 'good') {
      sliceFeedback.fire('slice_ok');
    } else {
      sliceFeedback.fire('slice_botch');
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
    const item = this.ingredient;
    if (!item) return;
    this.ingredient = undefined;
    this.itemShadow.setVisible(false);
    this.targetGfx.clear();
    const cutX = LEFT + Phaser.Math.Clamp(res.cutPos, 0, 1) * ITEM.width;

    if (grade === 'botch') {
      item.setTint(SLICE_FEEDBACK.failureTint);
      this.cutFlash(cutX, true);
      if (this.reduceMotion) { this.time.delayedCall(200, () => item.destroy()); return; }
      this.tweens.add({ targets: item, x: ITEM.cx + 10, duration: 55, yoyo: true, repeat: 2, ease: 'Sine.easeInOut',
        onComplete: () => item.destroy() });
      return;
    }

    const cutPx = Math.round(item.width * res.cutPos);
    const left = this.cutPiece(item, cutX, 0, cutPx, -1);
    const right = this.cutPiece(item, cutX, cutPx, item.width - cutPx, 1);
    item.destroy();
    this.time.delayedCall(this.reduceMotion ? 210 : 375, () => { left.destroy(); right.destroy(); });
    if (!this.reduceMotion) {
      this.tweens.add({ targets: left, x: cutX - 65, y: ITEM.cy + 12, angle: -9, alpha: 0, duration: 375 });
      this.tweens.add({ targets: right, x: cutX + 65, y: ITEM.cy + 12, angle: 9, alpha: 0, duration: 375 });
    }
    if (grade === 'perfect') this.cutFlash(cutX);
  }

  private cutPiece(item: Phaser.GameObjects.Image, cutX: number, startPx: number, widthPx: number, direction: -1 | 1) {
    // The body retains whole-image coordinates so each crop meets the cross section at the actual swipe position.
    const body = this.add.image(ITEM.cx - cutX, 0, item.texture)
      .setDisplaySize(ITEM.width, ITEM.height).setCrop(startPx, 0, widthPx, item.height);
    const profile = sliceArt.faceProfile[this.produce];
    const sample = Phaser.Math.Clamp((cutX - LEFT) / ITEM.width * 10 - 1, 0, profile.length - 1);
    const [lowY, lowH] = profile[Math.floor(sample)];
    const [highY, highH] = profile[Math.ceil(sample)];
    const mix = sample % 1;
    const height = ITEM.height * Phaser.Math.Linear(lowH, highH, mix);
    const offsetY = ITEM.height * Phaser.Math.Linear(lowY, highY, mix);
    const width = sliceArt.faceWorld.width * height / sliceArt.faceWorld.height;
    const face = this.add.image(direction * width * 0.18, offsetY, `slice_item_face_${this.produce}`)
      .setDisplaySize(width, height).setFlipX(direction === -1);
    const separation = this.reduceMotion ? 27 : 21;
    return this.add.container(cutX + direction * separation, ITEM.cy, [body, face]).setDepth(D.half);
  }

  private cutFlash(cutX: number, failure = false) {
    const flash = this.add.graphics({ x: cutX, y: ITEM.cy }).setDepth(D.fx);
    if (failure) {
      const points = [new Phaser.Math.Vector2(-13, -62), new Phaser.Math.Vector2(14, -20),
        new Phaser.Math.Vector2(-9, 14), new Phaser.Math.Vector2(14, 64)];
      flash.lineStyle(10, toInt(MENU_COLOR.white)).strokePoints(points);
      flash.lineStyle(6, toInt(SLICE_FEEDBACK.botch)).strokePoints(points);
    } else {
      flash.fillStyle(toInt(MENU_COLOR.brass), 0.77).fillEllipse(0, 0, 36, ITEM.height + 49);
      flash.fillStyle(toInt(MENU_COLOR.white)).fillEllipse(0, 0, 11, ITEM.height + 55);
    }
    this.time.delayedCall(205, () => flash.destroy());
    if (this.reduceMotion) return;
    this.tweens.add({ targets: flash, alpha: 0, duration: 205, ease: 'Cubic.easeOut' });
    if (failure) return;
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i - 2) * 0.45;
      const spark = this.add.image(cutX, ITEM.cy - 28, 'fx_spark_01').setDisplaySize(18 + i * 3, 18 + i * 3).setDepth(D.fx);
      this.tweens.add({ targets: spark, x: cutX + Math.cos(a) * 110, y: ITEM.cy - 28 + Math.sin(a) * 102,
        alpha: 0, duration: 320 + 18 * i, ease: 'Quad.easeOut', onComplete: () => spark.destroy() });
    }
  }

  private flashGrade(grade: Grade) {
    this.gradeLabel?.destroy();
    const label = this.label(ITEM.cx, ITEM.cy - ITEM.height / 2 - 72,
      COPY.grade[grade], grade === 'perfect' ? 58 : 46, D.fx + 2, SLICE_FEEDBACK[grade])
      .setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(460, () => label.destroy());
  }

  private floatScore(score: number) {
    const t = this.label(ITEM.cx, ITEM.cy + 181, `+${score.toLocaleString('ko-KR')}`, 36, D.fx)
      .setStroke(MENU_COLOR.paper, 8);
    this.scoreLabel = t;
    if (this.reduceMotion) this.time.delayedCall(360, () => t.destroy());
    else this.tweens.add({ targets: t, y: ITEM.cy + 150, alpha: 0, duration: 440, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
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
    sliceFeedback.fire('slice_round_clear');
    const next = this.roundIndex + 1;
    const delay = this.reduceMotion ? 260 : 520;
    this.time.delayedCall(delay, () => {
      if (next >= this.content.rounds.count) {
        this.showDone();
      } else {
        this.startRound(next);
      }
    });
  }

  private showDone() {
    this.phase = 'done';
    this.hud.setVisible(false);
    this.board.setVisible(false);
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
    const medal = sliceMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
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
      this.add.image(x, 418, 'hub_thumb_slice').setDisplaySize(140, 140).setDepth(depth + 1);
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

    if (!this.flawed && this.judged >= JUICE.finale.minJudgments) {
      flawlessFinale(this, { x, y: 418, depth: depth + 20, label: menu.juice.flawless, fb: sliceFeedback, cue: 'slice_clean' });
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
      if (sliceFeedback.isSoundOn()) sliceFeedback.unlock();
      run();
    });
    return [panel, label, zone];
  }
}
