import Phaser from 'phaser';
import {
  validateSliceContent,
  makeSliceRound,
  objectPos,
  segHitsCircle,
  produceScore,
  hazardPenalty,
  sliceMedal,
  slicePointsToNext,
  NEUTRAL_SLICE_MODS,
  type SliceContent,
  type SliceRound,
  type SliceSpawn,
  type SliceMods,
} from '../engine/slice';
import { MENU_COLOR, SLICE_FEEDBACK } from './palette';
import { FONT, TEX, toInt } from './art';
import { sliceArt, sliceFeedback, loadFestivalArt } from './festivalEventArt';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { LIT_BOMB_GROW, paintLitBomb, preloadShelfPlate, shelveItem, showCounterResult } from './counterResult';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawSlice from '../content/slice-cut.json';
import { preloadShelfArt } from './shelfArt';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';
import { JUICE } from './juice';

const BEST_KEY = 'foodolympic.slice.best.v1';
const COUNTER_Y = 1018;       // 조리대 끝선
const ATHLETE_HEIGHT = 372;  // 원화 한 변의 표시 크기
const MIN_SWIPE = 26; // 이보다 짧은 미세 이동은 썰기 판정 선분으로 안 침(탭 보호)
const BOMB = 128; // 폭탄 표시 크기(px)
const TRAIL_MAX = 10; // 칼자국 잔상 점 개수
const D = { athlete: 2, board: 6, item: 16, half: 22, trail: 40, fx: 60, hud: 100, done: 200 };
const COPY = menu.slice;
const HINT_Y = 1238;
const BOARD = { y: 1094, width: 480, height: 164, span: 300, coin: { width: 116, height: 80 } } as const; // 썬 조각이 쌓이는 도마

type Phase = 'playing' | 'rounddone' | 'done';

interface LiveObj {
  sp: SliceSpawn;
  sprite: Phaser.GameObjects.Image;
  spriteKey: string;
  produceKey: string;
  baseRot: number;
  sliced: boolean;
}

/** 좌우에서 포물선으로 날아오는 재료를 스와이프로 가른다(공중 슬라이스). 하자(폭탄)는 피한다. */
export class SliceScene extends Phaser.Scene {
  private content!: SliceContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: SliceRound;
  private combo = 0;
  private totalScore = 0;
  private judged = 0; // 손맛: 가른 재료 수(피날레 조건)
  private flawed = false; // 손맛: 놓침/하자적중이 하나라도 있었는가
  private hazardsHit = 0; // 잘못 가른 하자 누적(디버그/검증용)
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private made: string[][] = []; // 라운드마다 썬 재료(결과 진열용)
  private pieces: Phaser.GameObjects.Image[] = [];
  private bombKey = '';
  private board!: Phaser.GameObjects.Container;
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private mods: SliceMods = NEUTRAL_SLICE_MODS;
  private hitRadius = 72;

  private clock = 0; // 라운드 경과(초) — 렌더 입력. 비행/스폰 시각 기준.
  private spawnCursor = 0;
  private live: LiveObj[] = [];
  private totalProduce = 0;
  private resolvedProduce = 0;

  private dragPointer?: number;
  private lastX = 0;
  private lastY = 0;
  private trail: { x: number; y: number }[] = [];
  private swipeCutCount = 0;
  private swipeSoundAt = 0;

  private itemH = 40;
  private trailGfx!: Phaser.GameObjects.Graphics;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private hints: Phaser.GameObjects.Container[] = []; // [조작 방법, 폭탄 주의]
  private gradeLabel?: Phaser.GameObjects.Text;

  constructor() {
    super('slice');
  }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateSliceContent(rawSlice);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0); // 씬 시드(렌더 입력 — 엔진 밖). 대회는 고정 시드 주입.
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.hitRadius = this.content.physics.radius + this.mods.radius;
    this.itemH = this.content.physics.objectWidth * (201 / 900);
    this.made = [];
    this.pieces = [];
    this.totalScore = 0;
    this.combo = 0;
    this.judged = 0;
    this.flawed = false;
    this.hazardsHit = 0;
    this.clock = 0;
    this.spawnCursor = 0;
    this.live = [];
    this.resolvedProduce = 0;
    this.dragPointer = undefined;
    this.trail = [];
    this.swipeCutCount = 0;
    this.gradeLabel = undefined;
    sliceFeedback.refreshPreferences();
  }

  preload() {
    const shared = ['bg_clean', 'fx_spark_01', 'medal_gold', 'medal_silver',
      'medal_bronze'];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadShelfPlate(this);
    preloadShelfArt(this, 'coin_');
    if (!this.textures.exists('slice_bomb')) this.load.svg('slice_bomb', TEX.slice_bomb, { width: 220, height: 220 });
    const produceArt = sliceArt.produce.flatMap((name) => [`slice_item_${name}`, `slice_item_face_${name}`]);
    loadFestivalArt(this, ['hub_thumb_slice', 'slice_board', ...produceArt]);
  }

  create() {
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y);
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE_HEIGHT, depth: D.athlete, reduceMotion: this.reduceMotion,
    });
    this.bombKey = paintLitBomb(this, 'slice_bomb');
    const cx = this.content.world.width / 2;
    this.board = this.add.container(0, 0, [
      this.add.ellipse(cx, BOARD.y + BOARD.height / 2 - 6, BOARD.width * 0.98, 34, toInt(MENU_COLOR.shadow), 0.24),
      this.add.image(cx, BOARD.y, 'slice_board').setDisplaySize(BOARD.width, BOARD.height),
    ]).setDepth(D.board);
    this.trailGfx = this.add.graphics().setDepth(D.trail);
    this.buildHud();

    this.input.on('pointerdown', this.onDown, this);
    this.input.on('pointermove', this.onMove, this);
    this.input.on('pointerup', this.onUp, this);
    this.input.on('pointerupoutside', this.onUp, this);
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
    const controls = createEventHeaderControls(this, {
      event: 'slice', fb: sliceFeedback,
      athleteId: () => this.athleteId, tournament: this.tournament, canPause: () => this.phase === 'playing',
      badge: false,
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.comboText = this.label(57, 222, '', 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, matchPanel,
      this.roundText, this.scoreText, this.comboText, this.progress]).setDepth(D.hud);
    this.hints = [COPY.swipe, COPY.warnBomb].map((copy) => {
      const text = this.label(x, HINT_Y, copy, 30, 1);
      return this.add.container(0, 0, [this.panel(x, HINT_Y, text.width + 48, 60, 0), text]).setDepth(D.fx).setVisible(false);
    });
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    this.comboText.setText(this.combo > 1 ? `${COPY.combo} ${this.combo}` : '');
    const count = this.totalProduce;
    const step = Math.min(55, 374 / Math.max(1, count));
    const start = 658 - count * step;
    this.progress.clear();
    for (let i = 0; i < count; i++) {
      const filled = i < this.resolvedProduce;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(start + i * step, 215, step - Math.min(7, step * 0.25), 14, 6);
    }
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.combo = 0;
    this.clock = 0;
    this.spawnCursor = 0;
    this.resolvedProduce = 0;
    this.round = makeSliceRound(this.content, this.seed, index);
    this.totalProduce = this.round.spawns.filter((s) => s.kind === 'produce').length;
    this.phase = 'playing';
    this.refreshHud();
    const bombs = this.round.spawns.some((s) => s.kind === 'hazard');
    this.hints.forEach((hint, i) => hint.setVisible(i === Number(bombs)));
    this.pieces.forEach((piece) => piece.destroy());
    this.pieces = [];
    this.made[index] = [];
    this.athlete.setMood('focus');
  }

  private produceKeyFor(sp: SliceSpawn): string {
    const list = sliceArt.produce;
    return list[(this.roundIndex * 2 + sp.produceIndex) % list.length];
  }

  // ---- 스폰·비행 루프 ----
  update(_time: number, delta: number) {
    if (this.phase !== 'playing') return;
    this.clock += delta / 1000;

    while (this.spawnCursor < this.round.spawns.length && this.round.spawns[this.spawnCursor].t0 <= this.clock) {
      this.emit(this.round.spawns[this.spawnCursor]);
      this.spawnCursor += 1;
    }

    const g = this.round.gravity;
    const survivors: LiveObj[] = [];
    for (const o of this.live) {
      const tau = this.clock - o.sp.t0;
      const pos = objectPos(o.sp, tau, g);
      o.sprite.setPosition(pos.x, pos.y).setRotation(o.baseRot + o.sp.spin * tau);
      if (tau >= o.sp.airtime) {
        if (o.sp.kind === 'produce') this.onMiss(o);
        o.sprite.destroy();
      } else {
        survivors.push(o);
      }
    }
    this.live = survivors;

    this.fadeTrail();

    if (this.spawnCursor >= this.round.spawns.length && this.live.length === 0 && this.clock >= this.round.duration) {
      this.endRound();
    }
  }

  private emit(sp: SliceSpawn) {
    const g = this.round.gravity;
    const pos = objectPos(sp, 0, g);
    let sprite: Phaser.GameObjects.Image;
    let spriteKey = '';
    let produceKey = '';
    if (sp.kind === 'hazard') {
      sprite = this.add.image(pos.x, pos.y, this.bombKey).setDisplaySize(BOMB * LIT_BOMB_GROW, BOMB * LIT_BOMB_GROW).setDepth(D.item);
    } else {
      produceKey = this.produceKeyFor(sp);
      spriteKey = `slice_item_${produceKey}`;
      sprite = this.add.image(pos.x, pos.y, spriteKey)
        .setDisplaySize(this.content.physics.objectWidth, this.itemH).setDepth(D.item);
    }
    const baseRot = sp.side < 0 ? -0.5 : 0.5;
    this.live.push({ sp, sprite, spriteKey, produceKey, baseRot, sliced: false });
  }

  // ---- 입력(스와이프) ----
  private onDown(p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (this.phase !== 'playing' || this.dragPointer !== undefined) return;
    if (over.some((o) => o.getData?.('ui'))) return;
    this.dragPointer = p.id;
    this.lastX = p.worldX;
    this.lastY = p.worldY;
    this.trail = [{ x: p.worldX, y: p.worldY }];
    this.swipeCutCount = 0;
    if (sliceFeedback.isSoundOn()) sliceFeedback.unlock();
  }

  private onMove(p: Phaser.Input.Pointer) {
    if (p.id !== this.dragPointer) return;
    const ax = this.lastX;
    const ay = this.lastY;
    const bx = p.worldX;
    const by = p.worldY;
    const dist = Math.hypot(bx - ax, by - ay);
    if (dist < 2) return;
    this.trail.push({ x: bx, y: by });
    if (this.trail.length > TRAIL_MAX) this.trail.shift();
    this.drawTrail();
    if (dist >= MIN_SWIPE) this.playSwipeSound();

    // 이 이동 선분이 지나간 모든(아직 안 썰린) 객체를 공중에서 가른다.
    const angle = Math.atan2(by - ay, bx - ax);
    for (const o of this.live) {
      if (o.sliced) continue;
      if (segHitsCircle(ax, ay, bx, by, o.sprite.x, o.sprite.y, this.hitRadius)) {
        this.sliceObject(o, angle);
      }
    }
    this.lastX = bx;
    this.lastY = by;
  }

  private onUp(p: Phaser.Input.Pointer) {
    if (p.id !== this.dragPointer) return;
    this.cancelSwipe();
  }

  private cancelSwipe() {
    this.dragPointer = undefined;
    this.trail = [];
    this.trailGfx.clear();
  }

  private playSwipeSound() {
    const now = this.time.now;
    if (now - this.swipeSoundAt < 90) return;
    this.swipeSoundAt = now;
    sliceFeedback.fire('slice_swipe');
  }

  private drawTrail() {
    const g = this.trailGfx.clear();
    const pts = this.trail;
    if (pts.length < 2) return;
    const max = this.reduceMotion ? 3 : pts.length;
    const from = Math.max(1, pts.length - max);
    for (let i = from; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const k = i / pts.length;
      g.lineStyle(18 * k, toInt(MENU_COLOR.brass), 0.5 * k).lineBetween(a.x, a.y, b.x, b.y);
      g.lineStyle(7 * k, toInt(MENU_COLOR.white), 0.85 * k).lineBetween(a.x, a.y, b.x, b.y);
    }
  }

  private fadeTrail() {
    if (this.dragPointer !== undefined || this.trail.length === 0) return;
    this.trail.shift();
    this.drawTrail();
  }

  // ---- 썰기 판정/연출 ----
  private sliceObject(o: LiveObj, angle: number) {
    o.sliced = true;
    this.live = this.live.filter((x) => x !== o);
    const cx = o.sprite.x;
    const cy = o.sprite.y;

    if (o.sp.kind === 'hazard') {
      this.combo = 0;
      this.flawed = true;
      this.hazardsHit += 1;
      const pen = hazardPenalty(this.content, this.mods);
      this.totalScore = Math.max(0, this.totalScore - pen);
      this.bombBurst(o.sprite);
      this.flashGrade(COPY.bomb, SLICE_FEEDBACK.botch, 50, cx, cy);
      if (pen > 0) this.floatScore(-pen, cx, cy);
      this.athlete.react('sad', 700);
      sliceFeedback.fire('slice_botch');
      this.refreshHud();
      this.hideHint();
      return;
    }

    // 재료
    this.combo += 1;
    this.judged += 1;
    this.swipeCutCount += 1;
    this.resolvedProduce += 1;
    let pts = produceScore(this.content, this.combo, 1, this.mods);
    let multi = false;
    if (this.swipeCutCount >= 2) {
      pts += Math.round(this.content.scoring.multiCutBonus * this.mods.scoreMult);
      multi = true;
    }
    this.totalScore += pts;

    this.sliceHalves(o, angle);
    if (this.combo >= 4 || multi) this.athlete.react('happy', 560);
    const label = multi ? COPY.multi : this.combo >= 4 ? COPY.perfect : COPY.nice;
    const color = multi ? SLICE_FEEDBACK.perfect : this.combo >= 4 ? SLICE_FEEDBACK.perfect : SLICE_FEEDBACK.good;
    this.flashGrade(label, color, this.combo >= 4 || multi ? 52 : 42, cx, cy);
    this.floatScore(pts, cx, cy);
    sliceFeedback.firePitched('slice_clean', this.combo);
    this.refreshHud();
    this.hideHint();
  }

  private onMiss(o: LiveObj) {
    if (o.sliced) return;
    this.combo = 0;
    this.flawed = true;
    this.athlete.react('sad', 520);
    this.resolvedProduce += 1;
    this.refreshHud();
  }

  private hideHint() {
    this.hints.forEach((hint) => hint.setVisible(false));
  }

  /** 재료를 두 조각으로 가르는 연출(텍스처 좌/우 크롭 → 장축 방향으로 분리·낙하·페이드). */
  private sliceHalves(o: LiveObj, angle: number) {
    const rot = o.sprite.rotation;
    const w = this.content.physics.objectWidth;
    for (const dir of [-1, 1] as const) {
      const half = this.add.image(o.sprite.x, o.sprite.y, o.spriteKey)
        .setDisplaySize(w, this.itemH).setRotation(rot).setDepth(D.half);
      half.setCrop(dir < 0 ? 0 : 450, 0, 450, 201);
      const dx = Math.cos(rot) * dir;
      const dy = Math.sin(rot) * dir;
      const dur = this.reduceMotion ? 220 : 380;
      this.tweens.add({
        targets: half, x: o.sprite.x + dx * 72, y: o.sprite.y + dy * 72 + 54,
        angle: half.angle + dir * 26, alpha: 0, duration: dur, ease: 'Quad.easeIn',
        onComplete: () => half.destroy(),
      });
    }
    // 단면
    const face = this.add.image(o.sprite.x, o.sprite.y, `slice_item_face_${o.produceKey}`)
      .setRotation(angle).setDepth(D.half + 1);
    const fh = this.itemH * 1.05;
    face.setDisplaySize(sliceArt.faceWorld.width * fh / sliceArt.faceWorld.height, fh);
    this.pileOnBoard(face, o.produceKey);
    o.sprite.destroy();
    this.sliceFlash(o.sprite.x, o.sprite.y, angle);
  }

  /** 썬 단면이 도마로 떨어져 라운드가 끝날 때까지 쌓여 있는다. */
  private pileOnBoard(face: Phaser.GameObjects.Image, produce: string) {
    const made = this.made[this.roundIndex];
    const step = Math.min(62, BOARD.span / Math.max(1, this.totalProduce - 1));
    const x = this.content.world.width / 2 + (made.length - (this.totalProduce - 1) / 2) * step;
    const y = BOARD.y - 6;
    const depth = D.board + 1 + made.length / 100;
    made.push(produce);
    this.pieces.push(face);
    // 떨어질 때는 단면이 보이고, 닿으면 도마에 눕는다.
    const land = () => face.setTexture(`shelf_coin_${produce}`).setPosition(x, y).setAngle(0)
      .setDisplaySize(BOARD.coin.width, BOARD.coin.height).setDepth(depth);
    if (this.reduceMotion) { land(); return; }
    this.tweens.add({ targets: face, x, y, angle: 14, delay: 110, duration: 330, ease: 'Quad.easeIn', onComplete: land });
  }

  private sliceFlash(x: number, y: number, angle: number) {
    const len = 150;
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;
    const flash = this.add.graphics().setDepth(D.fx);
    flash.lineStyle(14, toInt(MENU_COLOR.brass), 0.8).lineBetween(x - dx / 2, y - dy / 2, x + dx / 2, y + dy / 2);
    flash.lineStyle(5, toInt(MENU_COLOR.white)).lineBetween(x - dx / 2, y - dy / 2, x + dx / 2, y + dy / 2);
    this.time.delayedCall(180, () => flash.destroy());
    if (this.reduceMotion) return;
    this.tweens.add({ targets: flash, alpha: 0, duration: 180, ease: 'Cubic.easeOut' });
    for (let i = 0; i < 4; i++) {
      const a = angle + Math.PI / 2 + (i - 1.5) * 0.4;
      const spark = this.add.image(x, y, 'fx_spark_01').setDisplaySize(16 + i * 3, 16 + i * 3).setDepth(D.fx);
      this.tweens.add({ targets: spark, x: x + Math.cos(a) * 96, y: y + Math.sin(a) * 96,
        alpha: 0, duration: 300 + 16 * i, ease: 'Quad.easeOut', onComplete: () => spark.destroy() });
    }
  }

  private bombBurst(sprite: Phaser.GameObjects.Image) {
    const x = sprite.x;
    const y = sprite.y;
    sprite.setTint(SLICE_FEEDBACK.failureTint);
    const ring = this.add.graphics().setDepth(D.fx);
    ring.fillStyle(toInt(SLICE_FEEDBACK.botch), 0.5).fillCircle(x, y, 70);
    ring.fillStyle(toInt(MENU_COLOR.brass), 0.8).fillCircle(x, y, 34);
    this.time.delayedCall(220, () => ring.destroy());
    if (this.reduceMotion) { this.time.delayedCall(140, () => sprite.destroy()); return; }
    this.tweens.add({ targets: ring, alpha: 0, scaleX: 1.6, scaleY: 1.6, duration: 260, ease: 'Cubic.easeOut' });
    this.tweens.add({ targets: sprite, x: x + 10, duration: 50, yoyo: true, repeat: 3,
      onComplete: () => sprite.destroy() });
    this.cameras.main.shake(140, 0.006);
  }

  private flashGrade(text: string, color: string, size: number, x: number, y: number) {
    this.gradeLabel?.destroy();
    const label = this.label(x, y - this.itemH - 50, text, size, D.fx + 2, color).setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(440, () => label.destroy());
  }

  private floatScore(score: number, x: number, y: number) {
    const sign = score < 0 ? '' : '+';
    const t = this.label(x, y + 44, `${sign}${score.toLocaleString('ko-KR')}`, 34, D.fx,
      score < 0 ? SLICE_FEEDBACK.botch : MENU_COLOR.ink).setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(360, () => t.destroy());
    else this.tweens.add({ targets: t, y: y + 10, alpha: 0, duration: 440, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
  }

  private endRound() {
    this.phase = 'rounddone';
    sliceFeedback.fire('slice_round_clear');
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
    this.trailGfx.clear();
    this.board.setVisible(false);
    this.pieces.forEach((piece) => piece.destroy());
    this.pieces = [];
    this.hideHint();
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록은 유지 */ }
    }
    const medal = sliceMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'slice', score: this.totalScore, medal }]);
    const next = slicePointsToNext(this.content, this.totalScore);
    showCounterResult(this, {
      event: 'slice', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score: this.totalScore, best: this.best, newBest, medal, next,
      thumb: { key: 'hub_thumb_slice', width: 182, height: 182 },
      depth: D.done, fb: sliceFeedback,
      finaleCue: !this.flawed && this.judged >= JUICE.finale.minJudgments ? 'slice_clean' : undefined,
    });
    this.made.forEach((made, i) => this.shelve(made, i));
  }

  /** 라운드마다 썬 조각을 도마째 올린다. */
  private shelve(produce: string[], index: number) {
    const slot = { event: 'slice', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion };
    shelveItem(this, slot, { width: 432, height: 250, below: 104 }, (pen) => {
      pen.draw('slice_board', 0, 34, 420, 144);
      const back = produce.length > 4 ? Math.ceil(produce.length / 2) : 0; // 다섯 개부터 두 줄
      const row = (names: string[], y: number) => names.forEach((name, i) => pen.draw(`shelf_coin_${name}`,
        (i - (names.length - 1) / 2) * 84, y, 112, 77));
      row(produce.slice(0, back), -6);
      row(produce.slice(back), back ? 40 : 16);
    });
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
}
