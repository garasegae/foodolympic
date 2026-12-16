import Phaser from 'phaser';
import {
  validateCatchContent,
  makeCatchRound,
  catchItemPos,
  resolveCatch,
  catchMedal,
  catchPointsToNext,
  catchModsFromStats,
  NEUTRAL_CATCH_MODS,
  type CatchContent,
  type CatchRound,
  type CatchSpawn,
  type CatchMods,
} from '../engine/catch';
import { validateCharacters } from '../engine/characters';
import rawChars from '../content/characters.json';
import { MENU_COLOR, CATCH_FEEDBACK } from './palette';
import { ART, FONT, MOTION, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { applyFestivalPivot, catchArt, catchFeedback, loadFestivalArt } from './festivalEventArt';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, installPauseButton } from './pause';
import rawCatch from '../content/catch-drop.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { JUICE, flawlessFinale } from './juice';

const BEST_KEY = 'foodolympic.catch.best.v1';
const D = { item: 16, basket: 30, athlete: 24, fx: 60, hud: 100, done: 200 };
const COPY = menu.catch;
const MATCH_HUD = { y: 198, height: 106 };

type Phase = 'playing' | 'rounddone' | 'done';
type Pose = 'idle' | 'happy' | 'sad';

interface LiveItem {
  sp: CatchSpawn;
  obj: Phaser.GameObjects.Image;
  prevY: number;
  judged: boolean;
}

/** 떨어지는 재료를 접시(바구니)를 좌우로 움직여 받는다. 폭탄은 피한다. */
export class CatchScene extends Phaser.Scene {
  private content!: CatchContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: CatchRound;
  private combo = 0;
  private totalScore = 0;
  private judged = 0; // 손맛: 받은 좋은 재료 수(피날레 조건)
  private flawed = false; // 손맛: 놓침/폭탄적중이 하나라도 있었는가
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private mods: CatchMods = NEUTRAL_CATCH_MODS;

  private clock = 0;
  private spawnCursor = 0;
  private live: LiveItem[] = [];
  private totalGood = 0;
  private resolvedGood = 0;

  private basketX = 360;
  private readonly fb = catchFeedback;

  private basket!: Phaser.GameObjects.Image;
  private fallMask!: Phaser.Display.Masks.GeometryMask;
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

  constructor() { super('catch'); }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateCatchContent(rawCatch);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0);
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? 'gimbap';
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.athleteId) ?? roster[0];
    this.mods = catchModsFromStats(athlete.stats, this.content);
    this.fb.refreshPreferences();
    this.totalScore = 0;
    this.combo = 0;
    this.judged = 0;
    this.flawed = false;
    this.clock = 0;
    this.spawnCursor = 0;
    this.live = [];
    this.resolvedGood = 0;
    this.basketX = this.content.world.width / 2;
    this.athleteTimer = undefined;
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
      ...catchArt.ingredients, 'catch_basket', 'catch_hazard', 'catch_fx_catch', 'hub_thumb_catch',
    ]);
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.basket = applyFestivalPivot(this.add.image(this.basketX, this.content.physics.catchY, 'catch_basket')
      .setDepth(D.basket), 'catch_basket');
    this.basket.displayHeight = catchArt.basketHeightWorld;
    this.athlete = this.add.image(0, 0, `char_${this.athleteId}`).setDepth(D.athlete);
    this.setAthlete('idle');
    this.buildHud();
    const { width, height } = this.content.world;
    const courtTop = MATCH_HUD.y + MATCH_HUD.height / 2 + 5;
    const fallArea = this.make.graphics({}, false);
    fallArea.fillStyle(toInt(MENU_COLOR.white)).fillRect(0, courtTop, width, height - courtTop);
    this.fallMask = fallArea.createGeometryMask();

    this.input.on('pointerdown', this.onDown, this);
    this.input.on('pointermove', this.onMove, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerdown', this.onDown, this);
      this.input.off('pointermove', this.onMove, this);
      this.fallMask.destroy();
      fallArea.destroy();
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
      event: 'catch', fb: this.fb,
      athleteId: () => this.athleteId, canPause: () => this.phase === 'playing',
    });
    const matchPanel = this.panel(x, MATCH_HUD.y, 656, MATCH_HUD.height, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.comboText = this.label(57, 222, '', 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...pause, matchPanel,
      this.roundText, this.scoreText, this.comboText, this.progress]).setDepth(D.hud);
    this.hintText = this.label(x, 1016, `${COPY.move}\n${COPY.warnBomb}`, 29, D.fx + 1)
      .setLineSpacing(6).setAlign('center');
    this.hintPanel = this.panel(x, 1016, this.hintText.width + 54, this.hintText.height + 30, D.fx);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    this.comboText.setText(this.combo > 1 ? `${COPY.combo} ${this.combo}` : '');
    const count = this.totalGood;
    const step = Math.min(55, 374 / Math.max(1, count));
    const start = 658 - count * step;
    this.progress.clear();
    for (let i = 0; i < count; i++) {
      const filled = i < this.resolvedGood;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(start + i * step, 215, step - Math.min(7, step * 0.25), 14, 6);
    }
  }

  private startRound(index: number) {
    this.roundIndex = index;
    this.combo = 0;
    this.clock = 0;
    this.spawnCursor = 0;
    this.resolvedGood = 0;
    this.round = makeCatchRound(this.content, this.seed, index);
    this.totalGood = this.round.spawns.filter((s) => s.kind === 'good').length;
    // 라운드마다 바구니 폭이 바뀐다 → 재클램프 후 다시 그린다.
    this.basketX = Phaser.Math.Clamp(this.basketX, this.roundHalf(), this.content.world.width - this.roundHalf());
    this.basket.setX(this.basketX);
    this.basket.displayWidth = this.roundHalf() * 2 * this.basket.width / catchArt.basketMouthWidthPx;
    this.phase = 'playing';
    this.refreshHud();
    this.hintText.setVisible(true);
    this.hintPanel.setVisible(true);
  }

  // ---- 입력(바구니 이동) ----
  private onDown(p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (over.some((o) => o.getData?.('ui'))) return;
    this.moveBasket(p.worldX);
    if (this.fb.isSoundOn()) this.fb.unlock();
  }

  private onMove(p: Phaser.Input.Pointer) {
    // 모바일: 손가락 드래그로 이동. 데스크톱: 커서를 그대로 추적.
    this.moveBasket(p.worldX);
  }

  private roundHalf(): number {
    return this.round.basketHalfWidth;
  }

  private moveBasket(x: number) {
    const half = this.roundHalf();
    const w = this.content.world.width;
    this.basketX = Phaser.Math.Clamp(x, half, w - half);
    this.basket.setX(this.basketX);
  }

  // ---- 스폰·낙하·받기 루프 ----
  update(_t: number, delta: number) {
    if (this.phase !== 'playing') return;
    this.clock += delta / 1000;

    while (this.spawnCursor < this.round.spawns.length && this.round.spawns[this.spawnCursor].t0 <= this.clock) {
      this.emit(this.round.spawns[this.spawnCursor]);
      this.spawnCursor += 1;
    }

    const catchY = this.content.physics.catchY;
    const survivors: LiveItem[] = [];
    for (const it of this.live) {
      const tau = this.clock - it.sp.t0;
      const pos = catchItemPos(this.round, this.content, it.sp, tau);
      it.obj.setPosition(pos.x, pos.y);
      // 받이선을 이번 프레임에 통과했고 아직 판정 전이면 받기 판정.
      if (!it.judged && it.prevY < catchY && pos.y >= catchY) {
        this.judge(it);
      }
      it.prevY = pos.y;
      if (it.judged || pos.y > this.content.world.height + 80) {
        it.obj.destroy();
      } else {
        survivors.push(it);
      }
    }
    this.live = survivors;

    if (this.spawnCursor >= this.round.spawns.length && this.live.length === 0 && this.clock >= this.round.duration) {
      this.endRound();
    }
  }

  private emit(sp: CatchSpawn) {
    const pos = catchItemPos(this.round, this.content, sp, 0);
    const diameter = this.content.physics.itemRadius * 2;
    const key = sp.kind === 'bad' ? 'catch_hazard' : catchArt.ingredients[sp.index % catchArt.ingredients.length];
    const obj = this.add.image(pos.x, pos.y, key)
      .setDisplaySize(diameter, diameter).setDepth(D.item).setMask(this.fallMask);
    this.live.push({ sp, obj, prevY: pos.y, judged: false });
  }

  private judge(it: LiveItem) {
    it.judged = true;
    const res = resolveCatch(this.content, this.round, it.sp, this.basketX, this.combo, this.mods);
    const x = it.obj.x;
    const y = this.content.physics.catchY;

    if (it.sp.kind === 'bad') {
      if (res.caught) {
        this.combo = 0;
        this.flawed = true;
        this.totalScore = Math.max(0, this.totalScore + res.score);
        this.flashGrade(COPY.bomb, CATCH_FEEDBACK.bad, 48, x, y);
        if (res.score !== 0) this.floatScore(res.score, x, y);
        this.bombBurst(x, y);
        this.fb.fire('catch_bomb');
        this.reactAthlete('sad');
      }
      // 폭탄을 피하면 아무 일 없음(중립)
      this.refreshHud();
      this.hideHint();
      return;
    }

    // 좋은 재료
    this.resolvedGood += 1;
    if (!res.caught) {
      this.combo = 0;
      this.flawed = true;
      this.fb.fire('catch_miss');
      this.refreshHud();
      return;
    }
    this.combo += 1;
    this.judged += 1;
    this.totalScore += res.score;
    this.catchBurst(x, y, res.perfect);
    const label = res.perfect ? COPY.perfect : COPY.nice;
    const color = res.perfect ? CATCH_FEEDBACK.perfect : CATCH_FEEDBACK.good;
    this.flashGrade(label, color, res.perfect ? 50 : 42, x, y);
    this.floatScore(res.score, x, y);
    if (res.perfect) this.fb.firePitched('catch_perfect', this.combo);
    else this.fb.fire('catch_good');
    if (res.perfect || this.combo % 3 === 0) this.reactAthlete('happy');
    this.refreshHud();
    this.hideHint();
  }

  private hideHint() {
    this.hintText.setVisible(false);
    this.hintPanel.setVisible(false);
  }

  private catchBurst(x: number, y: number, perfect: boolean) {
    // 바구니가 받는 순간 살짝 눌림(스쿼시) + 반짝.
    if (!this.reduceMotion) {
      this.tweens.killTweensOf(this.basket);
      this.basket.displayHeight = catchArt.basketHeightWorld;
      this.tweens.add({
        targets: this.basket, scaleY: this.basket.scaleY * 0.84, duration: 75, yoyo: true, ease: 'Quad.easeOut',
      });
    }
    if (!perfect) return;
    if (this.reduceMotion) {
      const spark = this.add.image(x, y - 25, 'catch_fx_catch').setDisplaySize(52, 52).setDepth(D.fx);
      this.time.delayedCall(200, () => spark.destroy());
      return;
    }
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + (i - 1) * 0.5;
      const spark = this.add.image(x, y, 'catch_fx_catch').setDisplaySize(26 + i * 4, 26 + i * 4).setDepth(D.fx);
      this.tweens.add({ targets: spark, x: x + Math.cos(a) * 80, y: y + Math.sin(a) * 80,
        alpha: 0, duration: 300 + 16 * i, ease: 'Quad.easeOut', onComplete: () => spark.destroy() });
    }
  }

  private bombBurst(x: number, y: number) {
    const ring = this.add.graphics().setPosition(x, y).setDepth(D.fx);
    ring.fillStyle(toInt(CATCH_FEEDBACK.bad), 0.5).fillCircle(0, 0, 64);
    ring.fillStyle(CATCH_FEEDBACK.failureTint, 0.8).fillCircle(0, 0, 30);
    if (this.reduceMotion) {
      this.time.delayedCall(220, () => ring.destroy());
      return;
    }
    this.tweens.add({
      targets: ring, alpha: 0, scaleX: 1.6, scaleY: 1.6, duration: 260, ease: 'Cubic.easeOut',
      onComplete: () => ring.destroy(),
    });
    this.cameras.main.shake(140, 0.006);
  }

  private flashGrade(text: string, color: string | number, size: number, x: number, y: number) {
    this.gradeLabel?.destroy();
    const c = typeof color === 'number' ? `#${color.toString(16).padStart(6, '0')}` : color;
    const label = this.label(x, y - 96, text, size, D.fx + 2, c).setStroke(MENU_COLOR.paper, 9);
    this.gradeLabel = label;
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(440, () => label.destroy());
  }

  private floatScore(score: number, x: number, y: number) {
    const sign = score < 0 ? '' : '+';
    const t = this.label(x, y - 40, `${sign}${score.toLocaleString('ko-KR')}`, 34, D.fx,
      score < 0 ? CATCH_FEEDBACK.bad : MENU_COLOR.ink).setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(360, () => t.destroy());
    else this.tweens.add({ targets: t, y: y - 86, alpha: 0, duration: 460, ease: 'Quad.easeIn', onComplete: () => t.destroy() });
  }

  private setAthlete(pose: Pose) {
    const id = this.athleteId;
    const reaction = `char_${id}_face_${pose}`;
    const useReaction = pose !== 'idle' && this.textures.exists(reaction) && ART[reaction];
    const art = useReaction ? ART[reaction] : ART[`char_${id}_idle`];
    if (!art) return;
    this.athlete.setTexture(useReaction ? reaction : `char_${id}`)
      .setOrigin(art.pivotPx[0] / art.framePx[0], art.pivotPx[1] / art.framePx[1])
      .setDisplaySize(150, 150).setPosition(108, 1066);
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
    this.fb.fire('catch_round_clear');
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
    this.basket.setVisible(false);
    this.hideHint();
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = catchMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    const next = catchPointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);

    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') {
      this.add.image(x, 418, 'hub_thumb_catch').setDisplaySize(142, 142).setDepth(depth + 1);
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
      () => this.scene.start('game', { event: 'catch' }));
    this.action(x + 148, 1032, 272, 104, COPY.hub, depth, false, () => this.scene.start('hub'));

    if (!this.flawed && this.judged >= JUICE.finale.minJudgments) {
      flawlessFinale(this, { x, y: 418, depth: depth + 20, label: menu.juice.flawless, fb: this.fb, cue: 'catch_perfect' });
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
