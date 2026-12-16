import Phaser from 'phaser';
import {
  validatePourContent,
  makePourRound,
  resolvePour,
  pourFillAt,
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
import { MENU_COLOR } from './palette';
import { ART, FONT, MOTION, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { applyFestivalPivot, loadFestivalArt, pourArt, pourFeedback, pourLoopGain, preloadPourLoop } from './festivalEventArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, installPauseButton } from './pause';
import rawPour from '../content/pour-fill.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { JUICE, flawlessFinale } from './juice';

const BEST_KEY = 'foodolympic.pour.best.v1';
const GLASS = pourArt.glassWorld;
const FILL = pourArt.fillRectPx;
const CX = GLASS.x + GLASS.width / 2;
const fillWidth = FILL.width * GLASS.width / 360;
const fillHeight = FILL.height * GLASS.height / 640;
const fillTop = GLASS.y + FILL.top * GLASS.height / 640;
const fillBottom = fillTop + fillHeight;
const [nozzleX, nozzleY] = pourArt.nozzleWorld;
const D = { glass: 10, liquid: 14, stream: 15, surface: 16, front: 17, target: 18, athlete: 20, fx: 60, hud: 100, done: 200 };

const COPY = menu.pour;
type Phase = 'ready' | 'pouring' | 'resolving' | 'done';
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
  private judged = 0;      // 손맛: 판정한 잔 수
  private flawed = false;  // 손맛: 퍼펙트가 아닌 판정이 하나라도 있었는가
  private pourStartMs = 0;
  private liveFill = 0;
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private mods: PourMods = NEUTRAL_POUR_MODS;
  private athlete!: Phaser.GameObjects.Image;
  private athleteTimer?: Phaser.Time.TimerEvent;
  private glassBack!: Phaser.GameObjects.Image;
  private glassFront!: Phaser.GameObjects.Image;
  private tap!: Phaser.GameObjects.Image;
  private liquid!: Phaser.GameObjects.Image;
  private stream!: Phaser.GameObjects.Image;
  private surface!: Phaser.GameObjects.Image;
  private targetGfx!: Phaser.GameObjects.Graphics;
  private rateBandGfx!: Phaser.GameObjects.Graphics;
  private rateTagGfx!: Phaser.GameObjects.Graphics;
  private rateTags: Phaser.GameObjects.Text[] = [];
  private targetText!: Phaser.GameObjects.Text;
  private flowSound?: Phaser.Sound.BaseSound;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private hintText!: Phaser.GameObjects.Text;
  private hintPanel!: Phaser.GameObjects.Graphics;

  constructor() {
    super('pour');
  }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validatePourContent(rawPour);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0); // 씬 시드(렌더 입력 — 엔진 밖). 대회는 고정 시드 주입.
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? 'gimbap';
    // 선택 선수의 스탯 → 음료 보정(정밀=퍼펙트창, 안정=넘침관용, 파워=점수배수).
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.athleteId) ?? roster[0];
    this.mods = pourModsFromStats(athlete.stats, this.content);
    this.athleteTimer = undefined;
    this.totalScore = 0;
    this.combo = 0;
    this.judged = 0;
    this.flawed = false;
    this.liveFill = 0;
    this.rateTags = [];
    pourFeedback.refreshPreferences();
  }

  preload() {
    const id = this.athleteId;
    const shared = ['bg_clean', 'fx_perfect', 'fx_spark_01', 'medal_gold', 'medal_silver',
      'medal_bronze', `char_${id}_face_happy`, `char_${id}_face_sad`];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    if (!this.textures.exists(`char_${id}`)) this.load.image(`char_${id}`, TEX[`char_${id}`]);
    if (!this.textures.exists('icon_pause')) this.load.svg('icon_pause', TEX.icon_pause, { width: 64, height: 64 });
    loadFestivalArt(this, ['pour_glass_back', 'pour_glass_front', 'pour_tap', 'hub_thumb_pour',
      ...pourArt.flavors.flatMap((flavor) => ['body', 'surface', 'stream', 'spill'].map((part) => `pour_${part}_${flavor}`))]);
    preloadPourLoop(this);
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.buildStation();
    this.flowSound = this.cache.audio.exists('pour_loop') ? this.sound.add('pour_loop', { loop: true, volume: pourLoopGain }) : undefined;
    this.athlete = this.add.image(0, 0, `char_${this.athleteId}`).setDepth(D.athlete);
    this.setAthlete('idle');
    this.buildHud();

    this.input.on('pointerdown', this.onDown, this);
    this.input.on('pointerup', this.onUp, this);
    const surface = this.game.canvas.parentElement;
    const outDown = (e: PointerEvent) => {
      if (!this.scene.isActive()) return; // 일시정지 중엔 raw DOM 입력 무시.
      if (e.target === surface && e.isPrimary && e.button === 0) this.beginPour();
    };
    const outUp = (e: PointerEvent) => {
      if (!this.scene.isActive()) return;
      if (e.isPrimary) this.stopPour();
    };
    surface?.addEventListener('pointerdown', outDown);
    window.addEventListener('pointerup', outUp);
    const cancel = () => { if (this.scene.isActive()) this.cancelPour(); };
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerdown', this.onDown, this);
      this.input.off('pointerup', this.onUp, this);
      surface?.removeEventListener('pointerdown', outDown);
      window.removeEventListener('pointerup', outUp);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      this.flowSound?.stop();
      this.flowSound?.destroy();
      this.flowSound = undefined;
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
    pourFeedback.unlock();
    this.phase = 'pouring';
    this.pourStartMs = this.time.now;
    this.liveFill = 0;
    this.hintText.setVisible(false);
    this.hintPanel.setVisible(false);
    pourFeedback.fire('pour_start');
    if (pourFeedback.isSoundOn()) this.flowSound?.play();
    this.drawLiquid(0);
  }

  private cancelPour() {
    if (this.phase !== 'pouring') return;
    this.flowSound?.stop();
    this.phase = 'ready';
    this.liveFill = 0;
    this.drawLiquid(0);
    this.hintText.setVisible(true);
    this.hintPanel.setVisible(true);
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

  private fillToY(fill: number): number {
    return fillBottom - Phaser.Math.Clamp(fill, 0, 1) * fillHeight;
  }

  private buildStation() {
    const glass = (key: string, depth: number) => this.add.image(GLASS.x, GLASS.y, key)
      .setOrigin(0).setDisplaySize(GLASS.width, GLASS.height).setDepth(depth);
    this.glassBack = glass('pour_glass_back', D.glass);
    this.glassFront = glass('pour_glass_front', D.front);
    this.tap = applyFestivalPivot(this.add.image(nozzleX, nozzleY, 'pour_tap'), 'pour_tap')
      .setDisplaySize(140, 150).setDepth(D.front);

    const interior = this.make.graphics({ x: 0, y: 0 }, false);
    interior.fillStyle(0xffffff).fillRoundedRect(CX - fillWidth / 2, fillTop - 3, fillWidth, fillHeight + 3, 20);
    this.liquid = this.add.image(CX, fillBottom, 'pour_body_citrus').setOrigin(0.5, 1).setDepth(D.liquid);
    const mask = interior.createGeometryMask();
    this.liquid.setMask(mask);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { mask.destroy(); interior.destroy(); });
    this.stream = this.add.image(nozzleX, nozzleY, 'pour_stream_citrus').setOrigin(0.5, 0).setDepth(D.stream);
    this.surface = this.add.image(CX, fillBottom, 'pour_surface_citrus').setDisplaySize(fillWidth - 4, 30).setDepth(D.surface);
    this.targetGfx = this.add.graphics().setDepth(D.target);
    // 유속 변화 지점 띠(잔 뒤쪽 깊이 → 채워지면 자연히 가려짐): 가변 유속을 공정하게 예고.
    this.rateBandGfx = this.add.graphics().setDepth(D.glass + 1);
    // 유속 라벨(빠르게/느리게/보통)은 잔 앞 상시 표시 — 목표선과 같은 depth.
    this.rateTagGfx = this.add.graphics().setDepth(D.target);
    this.targetText = this.label(GLASS.x + GLASS.width + 54, 0, COPY.target, 25, D.target + 1, MENU_COLOR.primaryEdge);
  }

  private get flavor() {
    return pourArt.flavors[(this.roundIndex + this.glassIndex) % pourArt.flavors.length];
  }

  private drawLiquid(fill: number) {
    const y = this.fillToY(fill);
    const height = fillBottom - y;
    const flowing = this.phase === 'pouring';
    const ripple = flowing && !this.reduceMotion ? Math.sin(this.time.now / 65) : 0;
    this.liquid.setTexture(`pour_body_${this.flavor}`).setVisible(height > 1);
    if (height > 1) this.liquid.setDisplaySize(fillWidth, height);
    this.surface.setTexture(`pour_surface_${this.flavor}`).setVisible(height > 3)
      .setDisplaySize(fillWidth - 4, 30 + ripple * 3).setY(y + pourArt.surfaceCenterOffsetWorld);
    this.stream.setTexture(`pour_stream_${this.flavor}`).setVisible(flowing)
      .setDisplaySize(34 + ripple * 3, Math.max(16, y - nozzleY + 10));
  }

  /** 유속 변화 경계는 은은한 가로 띠로, 각 구간은 "빠르게/느리게/보통" 라벨로 예고. 프로파일 없으면 비움. */
  private drawRateBands() {
    const g = this.rateBandGfx.clear();
    this.rateTagGfx.clear();
    this.rateTags.forEach((t) => t.destroy());
    this.rateTags = [];
    const bands = this.round.profile;
    if (!bands) return;
    const left = CX - fillWidth / 2 + 4;
    const right = CX + fillWidth / 2 - 4;
    // 경계 점선(어느 지점에서 유속이 바뀌는가)
    for (let i = 0; i < bands.length - 1; i++) {
      const boundary = bands[i].hiFill;
      if (!Number.isFinite(boundary) || boundary >= 1) continue;
      const y = this.fillToY(boundary);
      for (let x = left; x < right; x += 20) {
        g.lineStyle(3, toInt(MENU_COLOR.paperEdge), 0.5).lineBetween(x, y, Math.min(right, x + 9), y);
      }
    }
    // 구간별 유속 라벨 — 각 구간 중앙에 알약으로(기준 유속 대비 빠름/느림)
    const base = this.round.pourRate;
    const tagX = CX - 42;
    for (const seg of bands) {
      const hi = Number.isFinite(seg.hiFill) ? Math.min(seg.hiFill, 1) : 1;
      const ratio = seg.rate / base;
      const [text, color] = ratio > 1.08 ? [COPY.fast, MENU_COLOR.brass]
        : ratio < 0.92 ? [COPY.slow, MENU_COLOR.secondary]
          : [COPY.normal, MENU_COLOR.paperEdge];
      this.speedTag(tagX, this.fillToY((seg.loFill + hi) / 2), text, color);
    }
  }

  /** 유속 라벨 알약 하나(배경은 rateTagGfx에 누적, 글자는 추적 배열에). */
  private speedTag(x: number, y: number, text: string, color: string) {
    const t = this.label(x, y, text, 23, D.target + 1, color);
    const w = t.width + 24;
    const h = 38;
    this.rateTagGfx.fillStyle(toInt(MENU_COLOR.paper), 0.9).fillRoundedRect(x - w / 2, y - h / 2, w, h, 13);
    this.rateTagGfx.lineStyle(2, toInt(color), 0.85).strokeRoundedRect(x - w / 2, y - h / 2, w, h, 13);
    this.rateTags.push(t);
  }

  private drawTarget(target: number) {
    const g = this.targetGfx.clear();
    const y = this.fillToY(target);
    const left = CX - fillWidth / 2;
    const right = CX + fillWidth / 2;
    for (let x = left; x < right; x += 24) {
      const end = Math.min(right, x + 13);
      g.lineStyle(7, toInt(MENU_COLOR.paper), 0.96).lineBetween(x, y, end, y);
      g.lineStyle(3, toInt(MENU_COLOR.primaryEdge)).lineBetween(x, y, end, y);
    }
    g.fillStyle(toInt(MENU_COLOR.paper)).fillRoundedRect(right + 34, y - 21, 88, 42, 17);
    g.lineStyle(2, toInt(MENU_COLOR.paperEdge)).strokeRoundedRect(right + 34, y - 21, 88, 42, 17);
    g.fillStyle(toInt(MENU_COLOR.primaryEdge)).fillTriangle(right + 4, y, right + 26, y - 9, right + 26, y + 9);
    this.targetText.setPosition(right + 78, y);
  }

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(x, EVENT_HEADER.y, EVENT_HEADER.width, EVENT_HEADER.height, D.hud);
    const title = this.label(56, EVENT_HEADER.y, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const pause = installPauseButton(this, {
      event: 'pour', fb: pourFeedback,
      athleteId: () => this.athleteId, canPause: () => this.phase === 'ready' || this.phase === 'pouring',
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    const glasses = this.label(57, 222, COPY.glasses, 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...pause, matchPanel,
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
    this.drawLiquid(0);
    this.drawRateBands();
    this.drawTarget(this.round.targets[0]);
    this.refreshHud();
    this.hintText.setVisible(true);
    this.hintPanel.setVisible(true);
  }

  update() {
    if (this.phase !== 'pouring') return;
    const holdTime = (this.time.now - this.pourStartMs) / 1000;
    this.liveFill = pourFillAt(this.round, holdTime); // 가변 유속: 구간별로 차오르는 속도가 다름
    const target = this.round.targets[this.glassIndex];
    const overflowLimit = target + this.content.glass.overflowMargin + this.mods.grace;
    this.drawLiquid(this.liveFill);
    // 손을 떼지 않아도 확실히 넘치면 자동 종료(무한 보유 방지).
    if (this.liveFill > overflowLimit + 0.08) this.resolveGlass(holdTime);
  }

  private resolveGlass(holdTime: number) {
    this.phase = 'resolving';
    this.flowSound?.stop();
    const res = resolvePour(this.content, this.round, this.glassIndex, holdTime, this.combo, this.mods);
    this.drawLiquid(res.overflow ? 1 : res.fill);

    const y = this.fillToY(Math.min(res.fill, 1));
    this.totalScore += res.score;
    this.judged += 1;
    if (res.overflow) {
      this.combo = 0;
      this.flawed = true;
      pourFeedback.fire('pour_overflow');
      this.reactAthlete('sad');
      this.showReaction(COPY.overflow, CX, Math.max(360, y - 70));
      this.spill();
    } else {
      this.combo = res.perfect ? this.combo + 1 : 0;
      if (res.perfect) pourFeedback.firePitched('pour_perfect', this.combo);
      else { this.flawed = true; pourFeedback.fire('pour_drop'); }
      if (res.perfect) {
        this.perfect(CX, y - 54);
        this.reactAthlete('happy');
      }
      this.floatScore(res.score, CX, y);
    }
    this.refreshHud();
    this.time.delayedCall(res.overflow ? 640 : res.perfect ? 560 : 440, () => this.nextGlass());
  }

  private nextGlass() {
    this.glassIndex += 1;
    this.refreshHud();
    if (this.glassIndex >= this.round.glasses) {
      this.endRound();
      return;
    }
    this.liveFill = 0;
    this.drawLiquid(0);
    this.drawTarget(this.round.targets[this.glassIndex]);
    this.hintText.setVisible(true);
    this.hintPanel.setVisible(true);
    this.phase = 'ready';
  }

  private endRound() {
    const next = this.roundIndex + 1;
    pourFeedback.fire('pour_round');
    if (next >= this.content.rounds.count) {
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
    const splash = this.add.image(CX, fillTop - 12, `pour_spill_${this.flavor}`)
      .setOrigin(0.5, 0).setDisplaySize(GLASS.width + 82, GLASS.height + 21).setDepth(D.fx);
    if (this.reduceMotion) this.time.delayedCall(520, () => splash.destroy());
    else this.tweens.add({ targets: splash, y: splash.y + 20, alpha: 0, delay: 195,
      duration: 385, ease: 'Sine.easeIn', onComplete: () => splash.destroy() });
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
    for (const item of [this.glassBack, this.glassFront, this.tap, this.liquid, this.stream,
      this.surface, this.targetGfx, this.targetText, this.rateBandGfx, this.rateTagGfx]) item.setVisible(false);
    this.rateTags.forEach((t) => t.setVisible(false));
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
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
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
      this.add.image(x, 418, 'hub_thumb_pour').setDisplaySize(96, 148).setDepth(depth + 1);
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

    if (!this.flawed && this.judged >= JUICE.finale.minJudgments) {
      flawlessFinale(this, { x, y: 418, depth: depth + 20, label: menu.juice.flawless, fb: pourFeedback, cue: 'pour_perfect' });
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
    bindMenuPress(zone, () => {
      pourFeedback.unlock();
      burgerFeedback.fire('select');
      run();
    });
    return [panel, label, zone];
  }
}
