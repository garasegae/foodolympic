import Phaser from 'phaser';
import {
  validatePourContent,
  makePourRound,
  resolvePour,
  pourFillAt,
  pourMedal,
  pourPointsToNext,
  NEUTRAL_POUR_MODS,
  type PourContent,
  type PourRound,
  type PourMods,
} from '../engine/pour';
import { MENU_COLOR } from './palette';
import { FONT, TEX, toInt } from './art';
import { applyFestivalPivot, loadFestivalArt, pourArt, pourFeedback, pourLoopGain, preloadPourLoop } from './festivalEventArt';
import { mountKitchenBackdrop, type KitchenBackdrop } from './kitchenBackdrop';
import { CounterAthlete, preloadCounterAthlete } from './counterAthlete';
import { preloadShelfPlate, shelveItem, showCounterResult } from './counterResult';
import { EVENT_HEADER, preloadEventHeader, createEventHeaderControls } from './pause';
import rawPour from '../content/pour-fill.json';
import { preloadShelfArt } from './shelfArt';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { getActiveAthlete, recordAthleteResults } from '../meta/economy';
import { JUICE } from './juice';

const BEST_KEY = 'foodolympic.pour.best.v1';
const COUNTER_Y = 930;       // 조리대 끝선
const ATHLETE_HEIGHT = 372;  // 원화 한 변의 표시 크기
const GLASS = pourArt.glassWorld;
const FILL = pourArt.fillRectPx;
const CX = GLASS.x + GLASS.width / 2;
const fillWidth = FILL.width * GLASS.width / 360;
const fillHeight = FILL.height * GLASS.height / 640;
const fillTop = GLASS.y + FILL.top * GLASS.height / 640;
const fillBottom = fillTop + fillHeight;
const [nozzleX, nozzleY] = pourArt.nozzleWorld;
const D = { athlete: 2, glass: 10, liquid: 14, stream: 15, surface: 16, front: 17, target: 18, fx: 60, hud: 100, done: 200 };

const COPY = menu.pour;
const HINT_Y = 1160;
/** 라운드에서 가장 잘 따른 한 잔(결과 진열용). */
interface MadeGlass { fill: number; target: number; flavor: string; overflow: boolean; score: number }
type Phase = 'ready' | 'pouring' | 'resolving' | 'done';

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
  private pourPointer = -1; // 따르기 시작한 손가락
  private pourStartMs = 0;
  private liveFill = 0;
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private made: MadeGlass[] = [];
  private kitchen!: KitchenBackdrop;
  private athlete!: CounterAthlete;
  private mods: PourMods = NEUTRAL_POUR_MODS;
  private glassBack!: Phaser.GameObjects.Image;
  private glassFront!: Phaser.GameObjects.Image;
  private tap!: Phaser.GameObjects.Image;
  private pipe!: Phaser.GameObjects.Graphics;
  private shadow!: Phaser.GameObjects.Ellipse;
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
    this.athleteId = data.athleteId ?? getActiveAthlete();
    this.totalScore = 0;
    this.combo = 0;
    this.judged = 0;
    this.flawed = false;
    this.liveFill = 0;
    this.rateTags = [];
    this.made = [];
    pourFeedback.refreshPreferences();
  }

  preload() {
    const shared = ['bg_clean', 'fx_perfect', 'fx_spark_01', 'medal_gold', 'medal_silver',
      'medal_bronze'];
    for (const key of shared) {
      if (TEX[key] && !this.textures.exists(key)) this.load.image(key, TEX[key]);
    }
    preloadEventHeader(this, this.athleteId);
    preloadCounterAthlete(this, this.athleteId);
    preloadShelfPlate(this);
    preloadShelfArt(this, 'pour_', 'juice_', 'garnish_');
    loadFestivalArt(this, ['pour_glass_back', 'pour_glass_front', 'pour_tap', 'hub_thumb_pour',
      ...pourArt.flavors.flatMap((flavor) => ['body', 'surface', 'stream', 'spill'].map((part) => `pour_${part}_${flavor}`))]);
    preloadPourLoop(this);
  }

  create() {
    this.kitchen = mountKitchenBackdrop(this, 'bg_clean', COUNTER_Y);
    this.athlete = new CounterAthlete(this, this.athleteId, {
      edgeY: COUNTER_Y, height: ATHLETE_HEIGHT, depth: D.athlete, reduceMotion: this.reduceMotion,
    });
    this.buildStation();
    this.flowSound = this.cache.audio.exists('pour_loop') ? this.sound.add('pour_loop', { loop: true, volume: pourLoopGain }) : undefined;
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

  private onDown(p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (over.length || this.phase !== 'ready') return;
    this.pourPointer = p.id;
    this.beginPour();
  }
  private onUp(p: Phaser.Input.Pointer) {
    if (p.id === this.pourPointer) this.stopPour(); // 다른 손가락을 떼도 계속 따른다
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
    this.pipe = this.add.graphics().setDepth(D.glass - 1);
    this.pipe.fillStyle(toInt(MENU_COLOR.brassEdge)).fillRect(nozzleX - 17, 236, 34, 60)
      .fillStyle(toInt(MENU_COLOR.brass)).fillRect(nozzleX - 13, 236, 26, 60)
      .fillStyle(toInt(MENU_COLOR.white), 0.55).fillRect(nozzleX - 8, 236, 6, 60);
    this.shadow = this.add.ellipse(CX, GLASS.y + GLASS.height - 8, GLASS.width * 0.92, 40, toInt(MENU_COLOR.shadow), 0.22).setDepth(D.glass - 1);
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
    const controls = createEventHeaderControls(this, {
      event: 'pour', fb: pourFeedback,
      athleteId: () => this.athleteId, tournament: this.tournament, canPause: () => this.phase === 'ready' || this.phase === 'pouring',
      badge: false,
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    const glasses = this.label(57, 222, COPY.glasses, 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...controls, matchPanel,
      this.roundText, this.scoreText, glasses, this.progress]).setDepth(D.hud);
    this.hintText = this.label(x, HINT_Y, COPY.hold, 34, D.fx + 1);
    this.hintPanel = this.panel(x, HINT_Y, this.hintText.width + 48, 66, D.fx);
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
    this.athlete.setMood(this.liveFill > target ? 'sad' : 'focus'); // 목표선을 넘기면 진땀
    // 손을 떼지 않아도 확실히 넘치면 자동 종료(무한 보유 방지).
    if (this.liveFill > overflowLimit + 0.08) this.resolveGlass(holdTime);
  }

  private resolveGlass(holdTime: number) {
    this.phase = 'resolving';
    this.flowSound?.stop();
    const res = resolvePour(this.content, this.round, this.glassIndex, holdTime, this.combo, this.mods);
    this.drawLiquid(res.overflow ? 1 : res.fill);

    const y = this.fillToY(Math.min(res.fill, 1));
    this.athlete.setMood('focus');
    this.athlete.react(res.overflow ? 'sad' : res.perfect ? 'happy' : 'focus', 520);
    const kept = this.made[this.roundIndex];
    if (!kept || res.score > kept.score) {
      this.made[this.roundIndex] = { fill: Math.min(res.fill, 1), target: this.round.targets[this.glassIndex],
        flavor: this.flavor, overflow: res.overflow, score: res.score };
    }
    this.totalScore += res.score;
    this.judged += 1;
    if (res.overflow) {
      this.combo = 0;
      this.flawed = true;
      pourFeedback.fire('pour_overflow');
      this.showReaction(COPY.overflow, CX, Math.max(360, y - 70));
      this.spill();
    } else {
      this.combo = res.perfect ? this.combo + 1 : 0;
      if (res.perfect) pourFeedback.firePitched('pour_perfect', this.combo);
      else { this.flawed = true; pourFeedback.fire('pour_drop'); }
      if (res.perfect) {
        this.perfect(CX, y - 54);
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
    for (const item of [this.pipe, this.shadow, this.glassBack, this.glassFront, this.tap, this.liquid, this.stream,
      this.surface, this.targetGfx, this.targetText, this.rateBandGfx, this.rateTagGfx]) item.setVisible(false);
    this.rateTags.forEach((t) => t.setVisible(false));
    this.hintText.setVisible(false);
    this.hintPanel.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록은 유지 */ }
    }
    const medal = pourMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    recordAthleteResults(this.athleteId, [{ event: 'pour', score: this.totalScore, medal }]);
    const next = pourPointsToNext(this.content, this.totalScore);
    showCounterResult(this, {
      event: 'pour', copy: COPY, athleteId: this.athleteId, athlete: this.athlete, kitchen: this.kitchen,
      score: this.totalScore, best: this.best, newBest, medal, next,
      thumb: { key: 'hub_thumb_pour', width: 118, height: 182 },
      depth: D.done, fb: pourFeedback,
      finaleCue: !this.flawed && this.judged >= JUICE.finale.minJudgments ? 'pour_perfect' : undefined,
    });
    this.made.forEach((made, i) => this.shelve(made, i));
  }

  /** 라운드마다 가장 잘 따른 잔을 목표선과 함께 올린다. */
  private shelve(made: MadeGlass, index: number) {
    const slot = { event: 'pour', index, count: this.content.rounds.count, depth: D.done + 2, reduceMotion: this.reduceMotion, shadow: 0 };
    const { width: w, height: h } = GLASS;
    shelveItem(this, slot, { width: w + 150, height: h + 170, below: 40, scale: 0.25 }, (pen) => {
      const { ctx } = pen;
      const floor = fillBottom - (GLASS.y + h);
      const level = (made.overflow ? 1 : made.fill) * fillHeight;
      const whole = { up: h };
      if (made.overflow) pen.draw(`shelf_juice_puddle_${made.flavor}`, 0, -8, w + 146, 92);
      else pen.shadow(0, -10, w + 40, 60);
      pen.draw('pour_glass_back', 0, 0, w, h, whole);
      if (!made.overflow) pen.draw('shelf_pour_straw', w * 0.16, 0, 122, 448, { up: h + 96, deg: 7 });
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(-fillWidth / 2, floor - fillHeight - 3, fillWidth, fillHeight + 3, 20);
      ctx.clip();
      if (level > 1) pen.draw(`pour_body_${made.flavor}`, 0, floor, fillWidth, level, { up: level });
      ctx.restore();
      if (level > 3) {
        pen.draw(`shelf_juice_top_${made.flavor}`, 0, floor - level, fillWidth, 46);
        if (!made.overflow) for (const [x, y, deg] of [[-58, 20, -12], [22, 34, 10]]) pen.draw('shelf_pour_ice', x, floor - level + y, 96, 90, { deg });
      }
      pen.draw('pour_glass_front', 0, 0, w, h, whole);
      if (made.overflow) pen.draw(`shelf_juice_drip_${made.flavor}`, 0, -h, w + 6, h * 0.42, { up: -8 });
      else pen.draw(`shelf_garnish_${made.flavor}`, -w * 0.42, 16 - h, 156, 156);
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
