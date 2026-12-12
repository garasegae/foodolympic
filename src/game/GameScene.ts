import Phaser from 'phaser';
import type { Content, RoundState, ThrowResult, Vec2 } from '../engine/types';
import { aimToVelocity, simulateThrow, validateContent } from '../engine/sim';
import { generateRound, obstaclePos, plateCenterX } from '../engine/level';
import {
  NEUTRAL_MODS, resolveMods, validateCharacters,
  type Character, type CharactersConfig, type CharacterMods,
} from '../engine/characters';
import { PAL, plateColor } from './palette';
import rawContent from '../content/sushi-toss.json';
import rawChars from '../content/characters.json';

const BEST_KEY = 'foodolympic.sushitoss.best.v1';
const ONBOARD_KEY = 'foodolympic.onboarded.v1';

type Phase = 'select' | 'aiming' | 'flying' | 'resolved' | 'done';

export class GameScene extends Phaser.Scene {
  private content!: Content;
  private chars!: CharactersConfig;
  private selected?: Character;
  private mods: CharacterMods = NEUTRAL_MODS;
  private selectObjects: Phaser.GameObjects.GameObject[] = [];

  private gfxField!: Phaser.GameObjects.Graphics;   // 정적(발사대)
  private gfxDynamic!: Phaser.GameObjects.Graphics; // 접시·장애물·바람(매 프레임)
  private gfxAim!: Phaser.GameObjects.Graphics;
  private plateLabels: Phaser.GameObjects.Text[] = [];
  private sushi!: Phaser.GameObjects.Container;

  private hudRound!: Phaser.GameObjects.Text;
  private hudChar!: Phaser.GameObjects.Text;
  private hudSushi!: Phaser.GameObjects.Text;
  private hudScore!: Phaser.GameObjects.Text;
  private hudBest!: Phaser.GameObjects.Text;
  private popup?: Phaser.GameObjects.Text;

  private phase: Phase = 'aiming';
  private dragging = false;
  private dragStart: Vec2 = { x: 0, y: 0 };
  private curDrag: Vec2 = { x: 0, y: 0 };

  private seed = 1;
  private round!: RoundState;
  private currentRound = 0;
  private sushiLeftInRound = 0;
  private totalScore = 0;
  private best = 0;

  private onboardHint?: Phaser.GameObjects.Text;
  private trailAccum = 0;

  private worldClock = 0;      // 이동 요소용 연속 시간(초)
  private flightT0 = 0;        // 발사 순간 worldClock
  private flightPoints: Vec2[] = [];
  private flightIndex = 0;
  private flightAccum = 0;
  private flightResult?: ThrowResult;
  private readonly playbackStepHz = 1 / 160;

  constructor() { super('game'); }

  init() {
    this.content = validateContent(rawContent);
    this.chars = validateCharacters(rawChars);
    this.best = this.readBest();
    this.seed = (Date.now() & 0xffffffff) >>> 0; // 세션 시드(렌더 입력 — 엔진 밖)
  }

  create() {
    const { width, height } = this.content.world;

    const bg = this.add.graphics();
    bg.fillGradientStyle(PAL.bgTop, PAL.bgTop, PAL.bgBottom, PAL.bgBottom, 1);
    bg.fillRect(0, 0, width, height);

    this.gfxField = this.add.graphics();
    this.drawLauncher();

    this.gfxDynamic = this.add.graphics();
    this.gfxAim = this.add.graphics();

    this.plateLabels = this.content.plates.layout.map(() =>
      this.add.text(0, 0, '', {
        fontFamily: 'system-ui, sans-serif', fontSize: '22px', color: '#0e1116', fontStyle: 'bold',
      }).setOrigin(0.5),
    );

    this.sushi = this.makeSushi();
    this.buildHud();

    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('pointerupoutside', this.onPointerUp, this);

    this.showCharacterSelect();
  }

  // ---- 캐릭터 선택 ----
  private showCharacterSelect() {
    this.phase = 'select';
    const { width } = this.content.world;
    const title = this.add.text(width / 2, 180, '선수 선택', {
      fontFamily: 'system-ui, sans-serif', fontSize: '44px', color: PAL.text, fontStyle: 'bold',
    }).setOrigin(0.5);
    this.selectObjects = [title];

    const roster = this.chars.roster;
    const cardW = width - 120, cardH = 180, gap = 28;
    const startY = 320;
    roster.forEach((c, i) => {
      const cx = width / 2, cy = startY + i * (cardH + gap);
      const g = this.add.graphics();
      g.fillStyle(PAL.field, 1);
      g.fillRoundedRect(cx - cardW / 2, cy, cardW, cardH, 18);
      g.lineStyle(3, PAL.launcherRim, 1);
      g.strokeRoundedRect(cx - cardW / 2, cy, cardW, cardH, 18);
      const name = this.add.text(cx - cardW / 2 + 28, cy + 24, `${c.name}`, {
        fontFamily: 'system-ui, sans-serif', fontSize: '34px', color: PAL.text, fontStyle: 'bold',
      });
      const kind = this.add.text(cx - cardW / 2 + 28, cy + 70, c.kind, {
        fontFamily: 'system-ui, sans-serif', fontSize: '22px', color: PAL.textDim,
      });
      this.selectObjects.push(g, name, kind);
      // 스탯 바
      const stats: Array<[string, number, number]> = [
        ['파워', c.stats.power, PAL.sushiBand],
        ['정밀', c.stats.precision, PAL.aimGood],
        ['안정', c.stats.stability, PAL.windArrow],
      ];
      stats.forEach(([label, val, col], si) => {
        const by = cy + 24 + si * 46;
        const bx = cx + 40, bw = cardW / 2 - 60;
        const lab = this.add.text(bx - 70, by, label, {
          fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: PAL.textDim,
        }).setOrigin(0, 0);
        const bar = this.add.graphics();
        bar.fillStyle(0x000000, 0.3); bar.fillRoundedRect(bx, by + 2, bw, 16, 8);
        bar.fillStyle(col, 1); bar.fillRoundedRect(bx, by + 2, bw * val, 16, 8);
        this.selectObjects.push(lab, bar);
      });
      // 탭 영역
      const zone = this.add.zone(cx, cy + cardH / 2, cardW, cardH).setInteractive();
      zone.on('pointerdown', () => this.pickCharacter(c));
      this.selectObjects.push(zone);
    });
  }

  private pickCharacter(c: Character) {
    this.selected = c;
    this.mods = resolveMods(this.chars, c);
    for (const o of this.selectObjects) o.destroy();
    this.selectObjects = [];
    this.startSet();
  }

  // ---- 세트/라운드 ----
  private startSet() {
    this.totalScore = 0;
    this.currentRound = 0;
    this.startRound(0);
  }

  private startRound(index: number) {
    this.currentRound = index;
    this.round = generateRound(this.content, this.seed, index);
    this.sushiLeftInRound = this.content.rounds.sushiPerRound;
    this.placeSushiAtLauncher();
    this.phase = 'aiming';
    this.refreshHud();
    if (index === 0) this.maybeShowOnboard();
  }

  // ---- 렌더 구성 ----
  private drawLauncher() {
    const g = this.gfxField;
    g.clear();
    const { x, y } = this.content.launch;
    g.fillStyle(PAL.launcher, 1);
    g.fillRoundedRect(x - 70, y - 8, 140, 70, 14);
    g.lineStyle(4, PAL.launcherRim, 1);
    g.strokeRoundedRect(x - 70, y - 8, 140, 70, 14);
  }

  // 매 프레임: 접시(이동)·장애물(이동)·바람 화살표
  private drawDynamic(t: number) {
    const g = this.gfxDynamic;
    g.clear();

    // 장애물
    for (const o of this.round.obstacles) {
      const p = obstaclePos(o, t);
      g.fillStyle(PAL.obstacle, 1);
      g.fillCircle(p.x, p.y, o.r);
      g.lineStyle(3, PAL.obstacleRim, 0.9);
      g.strokeCircle(p.x, p.y, o.r);
    }

    // 접시
    this.round.plates.forEach((plate, i) => {
      const cx = plateCenterX(plate, t);
      g.fillStyle(plateColor(plate.multiplier), 1);
      g.fillEllipse(cx, plate.cy, plate.halfWidth * 2, 26);
      g.lineStyle(3, PAL.plateRim, 0.9);
      g.strokeEllipse(cx, plate.cy, plate.halfWidth * 2, 26);
      const label = this.plateLabels[i];
      label.setText(`x${plate.multiplier}`).setPosition(cx, plate.cy - 2);
    });

    // 바람 화살표
    if (this.round.wind !== 0) {
      const dir = Math.sign(this.round.wind);
      const mag = Math.min(60, 20 + Math.abs(this.round.wind) * 0.08);
      const cx = this.content.world.width / 2;
      const y = 150;
      g.lineStyle(6, PAL.windArrow, 0.9);
      g.beginPath();
      g.moveTo(cx - mag * dir, y);
      g.lineTo(cx + mag * dir, y);
      g.strokePath();
      // 화살촉
      g.beginPath();
      g.moveTo(cx + mag * dir, y);
      g.lineTo(cx + (mag - 14) * dir, y - 9);
      g.moveTo(cx + mag * dir, y);
      g.lineTo(cx + (mag - 14) * dir, y + 9);
      g.strokePath();
    }
  }

  private makeSushi(): Phaser.GameObjects.Container {
    const r = this.content.sim.sushiRadius;
    const body = this.add.graphics();
    body.fillStyle(PAL.sushi, 1);
    body.fillCircle(0, 0, r);
    body.fillStyle(PAL.sushiBand, 1);
    body.fillRect(-r, -6, r * 2, 12);
    body.lineStyle(3, 0x000000, 0.15);
    body.strokeCircle(0, 0, r);
    return this.add.container(0, 0, [body]);
  }

  private placeSushiAtLauncher() {
    this.tweens.killTweensOf(this.sushi);
    this.sushi.setPosition(this.content.launch.x, this.content.launch.y - 30);
    this.sushi.setRotation(0);
    this.sushi.setScale(1);
    this.sushi.setVisible(true);
  }

  private buildHud() {
    const pad = 20;
    this.hudRound = this.add.text(pad, pad, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '30px', color: PAL.text, fontStyle: 'bold',
    });
    this.hudChar = this.add.text(pad, pad + 38, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: PAL.accentText,
    });
    this.hudSushi = this.add.text(pad, pad + 64, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: PAL.textDim,
    });
    this.hudScore = this.add.text(this.content.world.width - pad, pad, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '30px', color: PAL.text, fontStyle: 'bold',
    }).setOrigin(1, 0);
    this.hudBest = this.add.text(this.content.world.width - pad, pad + 40, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: PAL.textDim,
    }).setOrigin(1, 0);
    this.refreshHud();
  }

  private refreshHud() {
    this.hudRound.setText(`R${this.currentRound + 1}/${this.content.rounds.count}`);
    this.hudChar.setText(this.selected ? `${this.selected.name} · ${this.selected.kind}` : '');
    this.hudSushi.setText(`초밥 ${this.sushiLeftInRound}`);
    this.hudScore.setText(`${this.totalScore}`);
    this.hudBest.setText(`BEST ${this.best}`);
  }

  // ---- 입력 ----
  private onPointerDown(p: Phaser.Input.Pointer) {
    if (this.phase === 'done') { this.restart(); return; }
    if (this.phase !== 'aiming') return;
    this.dragging = true;
    this.dragStart = { x: p.worldX, y: p.worldY };
    this.curDrag = { x: 0, y: 0 };
  }

  private onPointerMove(p: Phaser.Input.Pointer) {
    if (!this.dragging || this.phase !== 'aiming') return;
    this.curDrag = { x: p.worldX - this.dragStart.x, y: p.worldY - this.dragStart.y };
  }

  private onPointerUp(p: Phaser.Input.Pointer) {
    if (!this.dragging || this.phase !== 'aiming') return;
    this.dragging = false;
    this.gfxAim.clear();
    const drag = { x: p.worldX - this.dragStart.x, y: p.worldY - this.dragStart.y };
    const { velocity } = aimToVelocity(this.content, drag, this.mods);
    if (velocity.x === 0 && velocity.y === 0) return;
    this.commitThrow(velocity);
  }

  private drawAimPreview(drag: Vec2, t0: number) {
    const { velocity, power01 } = aimToVelocity(this.content, drag, this.mods);
    const g = this.gfxAim;
    g.clear();
    if (velocity.x === 0 && velocity.y === 0) return;
    const res = simulateThrow(this.content, this.round, velocity, t0, this.mods);
    const col = power01 > 0.2 ? PAL.aimGood : PAL.aimWeak;
    for (let i = 0; i < res.points.length; i += 6) {
      const pt = res.points[i];
      const a = 1 - i / res.points.length;
      g.fillStyle(col, 0.25 + a * 0.5);
      g.fillCircle(pt.x, pt.y, 5);
    }
  }

  private commitThrow(velocity: Vec2) {
    this.hideOnboard();
    this.flightT0 = this.worldClock;
    this.flightResult = simulateThrow(this.content, this.round, velocity, this.flightT0, this.mods);
    this.flightPoints = this.flightResult.points;
    this.flightIndex = 0;
    this.flightAccum = 0;
    this.trailAccum = 0;
    this.phase = 'flying';
    // 발사 손맛: 살짝 늘어났다가 + 작은 흔들림
    this.cameras.main.shake(70, 0.0035);
    this.tweens.add({ targets: this.sushi, scaleX: 0.78, scaleY: 1.28, duration: 70, yoyo: true });
  }

  // ---- 루프 (렌더 전용) ----
  update(_time: number, deltaMs: number) {
    if (this.phase === 'select' || !this.round) return; // 선택 화면: 동적 렌더 없음
    const ds = deltaMs / 1000;

    if (this.phase === 'flying' && this.flightResult) {
      this.flightAccum += ds;
      while (this.flightAccum >= this.playbackStepHz && this.flightIndex < this.flightPoints.length - 1) {
        this.flightIndex++;
        this.flightAccum -= this.playbackStepHz;
      }
      // 월드시간을 비행 진행에 고정 → 접시/장애물 렌더가 sim 접촉과 일치
      this.worldClock = this.flightT0 + this.flightIndex * this.content.sim.dt;
      const pt = this.flightPoints[this.flightIndex];
      this.sushi.setPosition(pt.x, pt.y);
      this.sushi.rotation += ds * 10;
      // 궤적 잔상
      this.trailAccum += ds;
      if (this.trailAccum >= 0.018) { this.trailAccum = 0; this.addTrailDot(pt.x, pt.y); }
      if (this.flightIndex >= this.flightPoints.length - 1) this.resolveThrow();
    } else {
      this.worldClock += ds;
    }

    this.drawDynamic(this.worldClock);
    if (this.dragging && this.phase === 'aiming') this.drawAimPreview(this.curDrag, this.worldClock);
  }

  private resolveThrow() {
    const res = this.flightResult!;
    this.phase = 'resolved';
    this.totalScore += res.landing.score;
    this.sushiLeftInRound -= 1;
    if (this.totalScore > this.best) { this.best = this.totalScore; this.writeBest(this.best); }
    this.refreshHud();
    this.showLandingPopup(res);
    this.playLandingJuice(res);

    this.time.delayedCall(850, () => {
      this.clearPopup();
      this.sushi.setRotation(0);
      if (this.sushiLeftInRound > 0) {
        this.placeSushiAtLauncher();
        this.phase = 'aiming';
      } else if (this.currentRound + 1 < this.content.rounds.count) {
        this.startRound(this.currentRound + 1);
      } else {
        this.showDone();
      }
    });
  }

  private showLandingPopup(res: ThrowResult) {
    const landing = res.landing;
    const point = landing.point;
    let msg: string;
    let color: string;
    if (landing.kind === 'miss') {
      msg = landing.reason === 'obstacle' ? '쿵!' : 'MISS';
      color = PAL.textDim;
    } else if (landing.perfect) {
      msg = `PERFECT  +${landing.score}`; color = PAL.perfect;
    } else {
      msg = `+${landing.score}`; color = PAL.text;
    }
    this.popup = this.add.text(point.x, point.y - 50, msg, {
      fontFamily: 'system-ui, sans-serif', fontSize: '34px', color, fontStyle: 'bold',
    }).setOrigin(0.5);
    this.tweens.add({ targets: this.popup, y: point.y - 110, alpha: 0, duration: 820, ease: 'Cubic.easeOut' });
  }

  private clearPopup() { this.popup?.destroy(); this.popup = undefined; }

  // ---- 타격감(juice) — 렌더 전용, 엔진 무관 ----
  private playLandingJuice(res: ThrowResult) {
    const lp = res.landing.point;
    if (res.landing.kind === 'hit') {
      const mult = res.landing.multiplier ?? 1;
      this.cameras.main.shake(130, 0.003 + 0.0016 * mult);
      this.spawnBurst(lp.x, lp.y, plateColor(mult), 12);
      if (res.landing.perfect) this.spawnSparkle(lp.x, lp.y);
      this.tweens.add({ targets: this.sushi, scaleX: 1.32, scaleY: 0.7, duration: 90, yoyo: true });
    } else if (res.landing.reason === 'obstacle') {
      this.cameras.main.shake(150, 0.006);
      this.spawnBurst(lp.x, lp.y, PAL.obstacleRim, 8);
    }
  }

  private addTrailDot(x: number, y: number) {
    const d = this.add.circle(x, y, this.content.sim.sushiRadius * 0.5, 0xffffff, 0.3);
    this.tweens.add({ targets: d, alpha: 0, scale: 0.3, duration: 240, onComplete: () => d.destroy() });
  }

  private spawnBurst(x: number, y: number, color: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * 0.6;
      const dist = 26 + Math.random() * 34;
      const p = this.add.circle(x, y, 5, color, 1);
      this.tweens.add({
        targets: p, x: x + Math.cos(a) * dist, y: y + Math.sin(a) * dist,
        alpha: 0, scale: 0.2, duration: 340, ease: 'Cubic.easeOut', onComplete: () => p.destroy(),
      });
    }
  }

  private spawnSparkle(x: number, y: number) {
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6;
      const s = this.add.star(x, y, 4, 4, 11, 0xffe08a);
      this.tweens.add({
        targets: s, x: x + Math.cos(a) * 46, y: y + Math.sin(a) * 46,
        alpha: 0, angle: 140, duration: 460, ease: 'Cubic.easeOut', onComplete: () => s.destroy(),
      });
    }
  }

  // ---- 온보딩(첫 조작 안내) ----
  private maybeShowOnboard() {
    if (this.onboardHint) return;
    let done = false;
    try { done = localStorage.getItem(ONBOARD_KEY) === '1'; } catch { /* 무시 */ }
    if (done) return;
    const { launch } = this.content;
    this.onboardHint = this.add.text(launch.x, launch.y - 150, '초밥을 아래로 당겼다 놓으세요', {
      fontFamily: 'system-ui, sans-serif', fontSize: '24px', color: PAL.accentText, fontStyle: 'bold',
    }).setOrigin(0.5);
    this.tweens.add({ targets: this.onboardHint, y: launch.y - 170, yoyo: true, repeat: -1, duration: 700, ease: 'Sine.easeInOut' });
  }

  private hideOnboard() {
    if (!this.onboardHint) return;
    try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* 무시 */ }
    this.tweens.killTweensOf(this.onboardHint);
    this.onboardHint.destroy();
    this.onboardHint = undefined;
  }

  private showDone() {
    this.phase = 'done';
    const { width, height } = this.content.world;
    const panel = this.add.graphics();
    panel.fillStyle(0x0e1116, 0.82);
    panel.fillRect(0, 0, width, height);
    const t1 = this.add.text(width / 2, height / 2 - 90, '대회 종료', {
      fontFamily: 'system-ui, sans-serif', fontSize: '40px', color: PAL.text, fontStyle: 'bold',
    }).setOrigin(0.5);
    const t2 = this.add.text(width / 2, height / 2 - 20, `${this.totalScore}`, {
      fontFamily: 'system-ui, sans-serif', fontSize: '64px', color: PAL.perfect, fontStyle: 'bold',
    }).setOrigin(0.5);
    const t3 = this.add.text(width / 2, height / 2 + 50, `BEST ${this.best}`, {
      fontFamily: 'system-ui, sans-serif', fontSize: '26px', color: PAL.textDim,
    }).setOrigin(0.5);
    const t4 = this.add.text(width / 2, height / 2 + 140, '탭하여 선수 다시 선택', {
      fontFamily: 'system-ui, sans-serif', fontSize: '28px', color: PAL.text,
    }).setOrigin(0.5);
    this.doneObjects = [panel, t1, t2, t3, t4];
  }

  private doneObjects: Phaser.GameObjects.GameObject[] = [];

  private restart() {
    for (const o of this.doneObjects) o.destroy();
    this.doneObjects = [];
    this.seed = (Date.now() & 0xffffffff) >>> 0;
    this.selected = undefined;
    this.mods = NEUTRAL_MODS;
    this.refreshHud();
    this.placeSushiAtLauncher();
    this.showCharacterSelect();
  }

  // ---- 세이브 (로컬, 서버 0) ----
  private readBest(): number {
    try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
  }
  private writeBest(v: number) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch { /* 무시 */ }
  }
}
