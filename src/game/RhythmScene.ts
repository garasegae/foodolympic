import Phaser from 'phaser';
import {
  validateRhythmContent,
  makeRhythmRound,
  resolveBeat,
  rhythmMedal,
  rhythmPointsToNext,
  rhythmModsFromStats,
  NEUTRAL_RHYTHM_MODS,
  type RhythmContent,
  type RhythmRound,
  type RhythmMods,
  type Grade,
} from '../engine/rhythm';
import { validateCharacters } from '../engine/characters';
import rawChars from '../content/characters.json';
import { MENU_COLOR, RHYTHM_FEEDBACK } from './palette';
import { ART, FONT, MOTION, TEX, toInt } from './art';
import { burgerFeedback } from './burgerArt';
import { applyFestivalPivot, loadFestivalArt, rhythmArt, rhythmFeedback } from './festivalEventArt';
import { mountFestivalBackdrop } from './festivalBackdrop';
import { bindMenuPress } from './menuPress';
import { EVENT_HEADER, installPauseButton } from './pause';
import rawRhythm from '../content/rhythm-pound.json';
import menu from '../content/menu.json';
import { reportTournamentResult, type TournamentCtx } from './tournamentFlow';
import { JUICE, flawlessFinale } from './juice';

const BEST_KEY = 'foodolympic.rhythm.best.v1';
const LANE = rhythmArt.laneWorld;
const [gripX, gripY] = rhythmArt.malletGripWorld;
const [ringW, ringH] = rhythmArt.hitringWorld;
const D = { lane: 8, ring: 12, note: 16, athlete: 20, fx: 60, hud: 100, done: 200 };
const COPY = menu.rhythm;
type Phase = 'playing' | 'rounddone' | 'done';
type Pose = 'idle' | 'happy' | 'sad';

/** 입력(탭 시각)과 연출을 연결하고, 판정·점수·메달은 리듬 엔진의 결과를 표시한다. */
export class RhythmScene extends Phaser.Scene {
  private content!: RhythmContent;
  private best = 0;
  private seed = 0;
  private reduceMotion = false;
  private phase: Phase = 'playing';
  private roundIndex = 0;
  private round!: RhythmRound;
  private roundStartMs = 0;
  private resolved: boolean[] = [];
  private notes: Phaser.GameObjects.Image[] = [];
  private nextBeatCue = 0;
  private combo = 0;
  private totalScore = 0;
  private judged = 0;      // 손맛: 판정한 비트 수
  private flawed = false;  // 손맛: 퍼펙트가 아닌 판정이 하나라도 있었는가
  private athleteId = 'gimbap';
  private tournament?: TournamentCtx;
  private mods: RhythmMods = NEUTRAL_RHYTHM_MODS;
  private athlete!: Phaser.GameObjects.Image;
  private athleteTimer?: Phaser.Time.TimerEvent;
  private lane!: Phaser.GameObjects.Image;
  private ring!: Phaser.GameObjects.Image;
  private ringGfx!: Phaser.GameObjects.Graphics;
  private mallet!: Phaser.GameObjects.Image;
  private malletTimer?: Phaser.Time.TimerEvent;
  private roundText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private progress!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Container;
  private hintText!: Phaser.GameObjects.Text;
  private hintPanel!: Phaser.GameObjects.Graphics;

  constructor() {
    super('rhythm');
  }

  init(data: { athleteId?: string; seed?: number; tournament?: TournamentCtx } = {}) {
    this.content = validateRhythmContent(rawRhythm);
    this.best = this.readBest();
    this.seed = data.seed ?? (Date.now() >>> 0); // 씬 시드(렌더 입력 — 엔진 밖). 대회는 고정 시드 주입.
    this.tournament = data.tournament;
    this.reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.athleteId = data.athleteId ?? 'gimbap';
    // 선택 선수의 스탯 → 리듬 보정(정밀=퍼펙트창, 안정=굿창/미스관용, 파워=점수배수).
    const roster = validateCharacters(rawChars).roster;
    const athlete = roster.find((c) => c.id === this.athleteId) ?? roster[0];
    this.mods = rhythmModsFromStats(athlete.stats, this.content);
    this.athleteTimer = undefined;
    this.malletTimer = undefined;
    rhythmFeedback.refreshPreferences();
    this.totalScore = 0;
    this.combo = 0;
    this.judged = 0;
    this.flawed = false;
    this.resolved = [];
    this.notes = [];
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
    loadFestivalArt(this, ['rhythm_lane', 'rhythm_hitring', 'rhythm_mallet', 'rhythm_note', 'rhythm_fx_pound', 'hub_thumb_rhythm']);
  }

  create() {
    mountFestivalBackdrop(this, 'bg_clean');
    this.lane = this.add.image(LANE.cx, LANE.spawnY - 10, 'rhythm_lane').setOrigin(0.5, 0)
      .setDisplaySize(145, LANE.hitY - LANE.spawnY + 43).setDepth(D.lane);
    this.ring = this.add.image(LANE.cx, LANE.hitY + 23, 'rhythm_hitring')
      .setDisplaySize(ringW, ringH).setDepth(D.ring);
    this.ringGfx = this.add.graphics().setDepth(D.ring + 1);
    this.mallet = applyFestivalPivot(this.add.image(gripX, gripY, 'rhythm_mallet'), 'rhythm_mallet')
      .setDisplaySize(139, 286).setAngle(24).setDepth(D.athlete + 1);
    this.athlete = this.add.image(0, 0, `char_${this.athleteId}`).setDepth(D.athlete);
    this.setAthlete('idle');
    this.buildHud();

    // 멀티터치 허용: 리듬은 손가락을 빠르게 번갈아 치므로 동시 포인터가 1개(Phaser 기본)면
    // 두 번째 터치가 통째로 버려진다 → 탭 누락. 동시 3터치까지 허용.
    this.input.addPointer(2);
    this.input.on('pointerdown', this.onDown, this);
    const surface = this.game.canvas.parentElement;
    const outDown = (e: PointerEvent) => {
      if (!this.scene.isActive()) return; // 일시정지 중엔 raw DOM 입력 무시.
      if (e.target === surface && e.isPrimary && e.button === 0) this.tapNow();
    };
    surface?.addEventListener('pointerdown', outDown);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.input.off('pointerdown', this.onDown, this);
      surface?.removeEventListener('pointerdown', outDown);
      document.body.classList.remove('game-overlay');
    });
    this.startRound(0);
  }

  private onDown(_p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) {
    if (!over.length) this.tapNow();
  }

  private readBest(): number {
    try {
      const best = Number(localStorage.getItem(BEST_KEY));
      return Number.isFinite(best) && best > 0 ? best : 0;
    } catch {
      return 0;
    }
  }

  private get elapsed(): number {
    return (this.time.now - this.roundStartMs) / 1000;
  }

  private drawRing(beat: boolean) {
    this.ring.setDisplaySize(ringW * (beat && !this.reduceMotion ? 1.045 : 1), ringH);
    this.ringGfx.clear()
      .lineStyle(beat ? 6 : 3, toInt(beat ? MENU_COLOR.brass : MENU_COLOR.paper), beat ? 1 : 0.66)
      .strokeEllipse(LANE.cx, LANE.hitY, 132, 94);
  }

  private buildHud() {
    const x = this.content.world.width / 2;
    const titlePanel = this.panel(x, EVENT_HEADER.y, EVENT_HEADER.width, EVENT_HEADER.height, D.hud);
    const title = this.label(56, EVENT_HEADER.y, COPY.title, 44, D.hud + 1).setOrigin(0, 0.5);
    const pause = installPauseButton(this, {
      event: 'rhythm', fb: rhythmFeedback,
      athleteId: () => this.athleteId, canPause: () => this.phase === 'playing',
    });
    const matchPanel = this.panel(x, 198, 656, 106, D.hud);
    this.roundText = this.label(57, 175, '', 35, D.hud + 1).setOrigin(0, 0.5);
    this.scoreText = this.label(661, 175, '', 39, D.hud + 1).setOrigin(1, 0.5);
    this.comboText = this.label(57, 222, '', 28, D.hud + 1, MENU_COLOR.secondary).setOrigin(0, 0.5);
    this.progress = this.add.graphics().setDepth(D.hud + 1);
    this.hud = this.add.container(0, 0, [titlePanel, title, ...pause, matchPanel,
      this.roundText, this.scoreText, this.comboText, this.progress]).setDepth(D.hud);
    this.hintText = this.label(x, 1128, COPY.tap, 34, D.fx + 1);
    this.hintPanel = this.panel(x, 1128, this.hintText.width + 48, 66, D.fx);
  }

  private refreshHud() {
    this.roundText.setText(`${COPY.round} ${this.roundIndex + 1}/${this.content.rounds.count}`);
    this.scoreText.setText(`${COPY.score} ${this.totalScore.toLocaleString('ko-KR')}`);
    this.comboText.setText(this.combo > 1 ? `${COPY.combo} ${this.combo}` : '');
    const count = this.round.count;
    const step = Math.min(47, 350 / count);
    this.progress.clear();
    let done = 0;
    for (const r of this.resolved) if (r) done += 1;
    for (let i = 0; i < count; i++) {
      const filled = i < done;
      this.progress.fillStyle(toInt(filled ? MENU_COLOR.primary : MENU_COLOR.inactive))
        .fillRoundedRect(308 + i * step, 215, step - Math.min(7, step * 0.25), 15, 6);
    }
  }

  private startRound(index: number) {
    for (const n of this.notes) n?.destroy();
    this.notes = [];
    this.roundIndex = index;
    this.combo = 0;
    this.round = makeRhythmRound(this.content, this.seed, index);
    this.nextBeatCue = 0;
    this.resolved = this.round.beats.map(() => false);
    this.notes = this.round.beats.map(() =>
      this.add.image(LANE.cx, LANE.spawnY, 'rhythm_note')
        .setDisplaySize(LANE.noteSize, LANE.noteSize).setDepth(D.note).setVisible(false),
    );
    this.roundStartMs = this.time.now;
    this.phase = 'playing';
    this.drawRing(false);
    this.refreshHud();
    this.hintText.setVisible(true);
    this.hintPanel.setVisible(true);
  }

  private noteY(beatTime: number, e: number): number {
    // 박자시각 e==beatTime 일 때 히트선. 그 전엔 위, 지나면 아래.
    return LANE.hitY - (beatTime - e) * ((LANE.hitY - LANE.spawnY) / LANE.approach);
  }

  update() {
    if (this.phase !== 'playing') return;
    const e = this.elapsed;
    const missThresh = this.content.windows.good + this.mods.grace;
    while (this.nextBeatCue < this.round.count && e >= this.round.beats[this.nextBeatCue]) {
      if (e - this.round.beats[this.nextBeatCue] < 0.11) rhythmFeedback.fire('rhythm_beat');
      this.nextBeatCue++;
    }
    let onBeat = false;
    for (let i = 0; i < this.round.count; i++) {
      const bt = this.round.beats[i];
      if (Math.abs(e - bt) <= this.content.windows.perfect) onBeat = true;
      if (this.resolved[i]) continue;
      if (e > bt + missThresh) {
        this.judge(i, missThresh + 999); // 놓침(자동 미스)
        continue;
      }
      const note = this.notes[i];
      if (note) {
        const y = this.noteY(bt, e);
        note.setY(y).setVisible(y >= LANE.spawnY);
      }
    }
    this.drawRing(onBeat);
    if (this.phase === 'playing' && this.resolved.every((r) => r)) this.endRound();
  }

  /** 입력 경로(탭) 또는 바깥 캔버스 탭에서 호출. 가장 가까운 미해결 박자를 판정. */
  tapNow() {
    if (this.phase !== 'playing') return;
    rhythmFeedback.unlock();
    const e = this.elapsed;
    const capture = this.content.windows.good + this.mods.grace;
    let best = -1;
    let bestAbs = Infinity;
    for (let i = 0; i < this.round.count; i++) {
      if (this.resolved[i]) continue;
      const d = Math.abs(e - this.round.beats[i]);
      if (d < bestAbs) { bestAbs = d; best = i; }
    }
    if (best < 0 || bestAbs > capture) { this.whiff(); return; } // 박자에서 먼 헛탭: 패널티 없음, 입력됐다는 약한 신호만
    this.judge(best, e - this.round.beats[best]);
  }

  private judge(beatIndex: number, offset: number) {
    const res = resolveBeat(this.content, this.round, beatIndex, offset, this.combo, this.mods);
    this.resolved[beatIndex] = true;
    this.totalScore += res.score;
    this.judged += 1;
    if (res.grade === 'perfect') this.combo += 1;
    else { this.combo = 0; this.flawed = true; }

    const note = this.notes[beatIndex];
    this.popNote(note, res.grade);
    this.flashGrade(res.grade);
    if (res.score > 0) this.floatScore(res.score);
    this.refreshHud();

    if (res.grade === 'perfect') {
      rhythmFeedback.firePitched('rhythm_perfect', this.combo);
      this.swingMallet();
      this.reactAthlete('happy');
      this.hitBurst(true);
    } else if (res.grade === 'good') {
      rhythmFeedback.fire('rhythm_good');
      this.swingMallet();
      this.hitBurst(false);
    } else {
      rhythmFeedback.fire('rhythm_miss');
      this.reactAthlete('sad');
    }
  }

  private popNote(note: Phaser.GameObjects.Image | undefined, grade: Grade) {
    if (!note) return;
    const hit = grade !== 'miss';
    if (this.reduceMotion) { note.setVisible(false); return; }
    if (hit) note.setY(LANE.hitY);
    const scale = hit ? 1.38 : 0.65;
    this.tweens.add({
      targets: note, scaleX: note.scaleX * scale, scaleY: note.scaleY * scale,
      alpha: 0, duration: hit ? 240 : 300,
      ease: 'Quad.easeOut', onComplete: () => note.setVisible(false),
    });
  }

  private flashGrade(grade: Grade) {
    const color = grade === 'perfect' ? RHYTHM_FEEDBACK.perfect : grade === 'good' ? RHYTHM_FEEDBACK.good : RHYTHM_FEEDBACK.miss;
    const label = this.label(LANE.cx, LANE.hitY - 120, COPY.grade[grade], grade === 'perfect' ? 58 : 46, D.fx + 2, color)
      .setStroke(MENU_COLOR.paper, 9);
    if (!this.reduceMotion) {
      label.setScale(0.7);
      this.tweens.add({ targets: label, scale: 1, duration: 150, ease: 'Back.easeOut' });
    }
    this.time.delayedCall(480, () => label.destroy());
  }

  private floatScore(score: number) {
    const t = this.label(LANE.cx + 110, LANE.hitY - 60, `+${score.toLocaleString('ko-KR')}`, 34, D.fx)
      .setStroke(MENU_COLOR.paper, 8);
    if (this.reduceMotion) this.time.delayedCall(360, () => t.destroy());
    else this.tweens.add({ targets: t, y: LANE.hitY - 120, alpha: 0, delay: 140, duration: 400, ease: 'Quad.easeOut', onComplete: () => t.destroy() });
  }

  private swingMallet() {
    this.malletTimer?.remove();
    this.tweens.killTweensOf(this.mallet);
    this.mallet.setPosition(gripX, LANE.hitY - 5).setAngle(90);
    if (this.reduceMotion) {
      this.malletTimer = this.time.delayedCall(135, () => this.mallet.setPosition(gripX, gripY).setAngle(24));
    } else {
      this.tweens.add({ targets: this.mallet, angle: 24, y: gripY, delay: 80, duration: 235, ease: 'Cubic.easeOut' });
    }
  }

  /** 헛탭(판정창 밖) 피드백: 점수·콤보·엔진 불변. "입력은 됐다"만 알리는 아주 약한 중립 리플. */
  private whiff() {
    if (this.reduceMotion) return;
    const ripple = this.add.ellipse(LANE.cx, LANE.hitY, LANE.noteSize * 0.72, LANE.noteSize * 0.5)
      .setStrokeStyle(3, toInt(MENU_COLOR.primaryEdge), 0.3).setDepth(D.fx);
    this.tweens.add({ targets: ripple, scale: 1.18, alpha: 0, duration: 200, ease: 'Quad.easeOut', onComplete: () => ripple.destroy() });
  }

  private hitBurst(celebration: boolean) {
    const puff = this.add.image(LANE.cx, LANE.hitY - 22, 'rhythm_fx_pound')
      .setDisplaySize(celebration ? 155 : 116, celebration ? 105 : 79).setDepth(D.fx);
    if (this.reduceMotion) { this.time.delayedCall(180, () => puff.destroy()); return; }
    this.tweens.add({ targets: puff, y: puff.y - 34, alpha: 0, duration: 320, onComplete: () => puff.destroy() });
    const ring = this.add.ellipse(LANE.cx, LANE.hitY, LANE.noteSize, LANE.noteSize * 0.7)
      .setStrokeStyle(5, toInt(celebration ? RHYTHM_FEEDBACK.perfect : RHYTHM_FEEDBACK.good), 0.86).setDepth(D.fx);
    this.tweens.add({ targets: ring, scale: 1.5, alpha: 0, duration: 320, ease: 'Quad.easeOut', onComplete: () => ring.destroy() });
    if (!celebration) return;
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      const p = this.add.image(LANE.cx, LANE.hitY, 'fx_spark_01').setDisplaySize(24, 24).setDepth(D.fx);
      this.tweens.add({ targets: p, x: LANE.cx + Math.cos(a) * 90, y: LANE.hitY + Math.sin(a) * 60, alpha: 0, duration: 300 + 28 * i, ease: 'Quad.easeOut', onComplete: () => p.destroy() });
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
      .setDisplaySize(158, 158).setPosition(110, LANE.hitY + 63);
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
      rhythmFeedback.fire('rhythm_round');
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
    this.lane.setVisible(false);
    this.ring.setVisible(false);
    this.mallet.setVisible(false);
    this.ringGfx.setVisible(false);
    this.athlete.setVisible(false);
    for (const n of this.notes) n?.setVisible(false);
    this.hintText.setVisible(false);
    this.hintPanel.setVisible(false);
    const newBest = this.totalScore > this.best;
    if (newBest) {
      this.best = this.totalScore;
      try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* 세션 기록은 유지 */ }
    }
    const { width, height } = this.content.world;
    const x = width / 2;
    const medal = rhythmMedal(this.content, this.totalScore);
    if (this.tournament) { reportTournamentResult(this, this.tournament, this.totalScore, medal); return; }
    const next = rhythmPointsToNext(this.content, this.totalScore);
    const depth = D.done + 2;
    const copy = menu.result;
    document.body.classList.add('game-overlay');
    this.add.zone(x, height / 2, width, height).setDepth(D.done).setInteractive();
    this.panel(x, 640, 648, 948, D.done + 1);
    this.label(x, 242, copy.title, 58, depth);
    this.label(x, 303, COPY.title, 32, depth, MENU_COLOR.secondary);

    this.add.circle(x, 418, 87, toInt(MENU_COLOR.courtTint)).setDepth(depth);
    if (medal === 'none') {
      this.add.image(x, 418, 'hub_thumb_rhythm').setDisplaySize(140, 150).setDepth(depth + 1);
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
      () => this.scene.start('game', { event: 'rhythm' }));
    this.action(x + 148, 1032, 272, 104, COPY.hub, depth, false, () => this.scene.start('hub'));

    if (!this.flawed && this.judged >= JUICE.finale.minJudgments) {
      flawlessFinale(this, { x, y: 418, depth: depth + 20, label: menu.juice.flawless, fb: rhythmFeedback, cue: 'rhythm_perfect' });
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
      burgerFeedback.unlock();
      burgerFeedback.fire('select');
      run();
    });
    return [panel, label, zone];
  }
}
