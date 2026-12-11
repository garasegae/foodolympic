import Phaser from 'phaser';
import type { Content, ThrowResult, Vec2 } from '../engine/types';
import { aimToVelocity, simulateThrow, validateContent } from '../engine/sim';
import { PAL, plateColor } from './palette';
import rawContent from '../content/sushi-toss.json';

const BEST_KEY = 'foodolympic.sushitoss.best.v1';

type Phase = 'aiming' | 'flying' | 'resolved' | 'done';

export class GameScene extends Phaser.Scene {
  private content!: Content;

  private gfxField!: Phaser.GameObjects.Graphics;
  private gfxAim!: Phaser.GameObjects.Graphics;
  private sushi!: Phaser.GameObjects.Container;

  private hudScore!: Phaser.GameObjects.Text;
  private hudThrows!: Phaser.GameObjects.Text;
  private hudBest!: Phaser.GameObjects.Text;
  private popup?: Phaser.GameObjects.Text;

  private phase: Phase = 'aiming';
  private dragging = false;
  private dragStart: Vec2 = { x: 0, y: 0 };

  private totalScore = 0;
  private throwsLeft = 5;
  private best = 0;

  // 비행 애니메이션 상태 (렌더 전용 — 엔진 상태를 바꾸지 않는다)
  private flightPoints: Vec2[] = [];
  private flightIndex = 0;
  private flightResult?: ThrowResult;
  private readonly playbackStepHz = 1 / 160; // 샘플 한 개를 얼마의 실시간에 재생할지

  constructor() {
    super('game');
  }

  init() {
    this.content = validateContent(rawContent);
    this.throwsLeft = this.content.round.sushiPerThrowSet;
    this.best = this.readBest();
  }

  create() {
    const { width, height } = this.content.world;

    // 배경 그라데이션
    const bg = this.add.graphics();
    bg.fillGradientStyle(PAL.bgTop, PAL.bgTop, PAL.bgBottom, PAL.bgBottom, 1);
    bg.fillRect(0, 0, width, height);

    this.gfxField = this.add.graphics();
    this.drawPlates();

    this.gfxAim = this.add.graphics();

    this.sushi = this.makeSushi();
    this.placeSushiAtLauncher();

    this.buildHud();

    // 입력
    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.input.on('pointerupoutside', this.onPointerUp, this);
  }

  // ---- 렌더 구성 ----
  private drawPlates() {
    const g = this.gfxField;
    g.clear();
    // 발사대
    const { x, y } = this.content.launch;
    g.fillStyle(PAL.launcher, 1);
    g.fillRoundedRect(x - 70, y - 8, 140, 70, 14);
    g.lineStyle(4, PAL.launcherRim, 1);
    g.strokeRoundedRect(x - 70, y - 8, 140, 70, 14);

    for (const p of this.content.plates.layout) {
      const col = plateColor(p.multiplier);
      // 접시 윗면 (타원)
      g.fillStyle(col, 1);
      g.fillEllipse(p.cx, p.cy, p.halfWidth * 2, 26);
      g.lineStyle(3, PAL.plateRim, 0.9);
      g.strokeEllipse(p.cx, p.cy, p.halfWidth * 2, 26);
      // 배수 라벨
      this.add
        .text(p.cx, p.cy - 2, `x${p.multiplier}`, {
          fontFamily: 'system-ui, sans-serif',
          fontSize: '22px',
          color: '#0e1116',
          fontStyle: 'bold',
        })
        .setOrigin(0.5);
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
    this.sushi.setPosition(this.content.launch.x, this.content.launch.y - 30);
    this.sushi.setVisible(true);
  }

  private buildHud() {
    const pad = 20;
    this.hudThrows = this.add.text(pad, pad, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '30px', color: PAL.text, fontStyle: 'bold',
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
    this.hudThrows.setText(`초밥 ${this.throwsLeft}`);
    this.hudScore.setText(`${this.totalScore}`);
    this.hudBest.setText(`BEST ${this.best}`);
  }

  // ---- 입력 ----
  private onPointerDown(p: Phaser.Input.Pointer) {
    if (this.phase === 'done') { this.restart(); return; }
    if (this.phase !== 'aiming') return;
    this.dragging = true;
    this.dragStart = { x: p.worldX, y: p.worldY };
  }

  private onPointerMove(p: Phaser.Input.Pointer) {
    if (!this.dragging || this.phase !== 'aiming') return;
    const drag = { x: p.worldX - this.dragStart.x, y: p.worldY - this.dragStart.y };
    this.drawAimPreview(drag);
  }

  private onPointerUp(p: Phaser.Input.Pointer) {
    if (!this.dragging || this.phase !== 'aiming') return;
    this.dragging = false;
    this.gfxAim.clear();
    const drag = { x: p.worldX - this.dragStart.x, y: p.worldY - this.dragStart.y };
    const { velocity } = aimToVelocity(this.content, drag);
    if (velocity.x === 0 && velocity.y === 0) return; // 약한 당김 → 발사 취소
    this.commitThrow(velocity);
  }

  private drawAimPreview(drag: Vec2) {
    const { velocity, power01 } = aimToVelocity(this.content, drag);
    const g = this.gfxAim;
    g.clear();
    if (velocity.x === 0 && velocity.y === 0) return;
    const res = simulateThrow(this.content, velocity);
    const col = power01 > 0.2 ? PAL.aimGood : PAL.aimWeak;
    // 궤적 점선 (샘플 다운샘플)
    for (let i = 0; i < res.points.length; i += 6) {
      const pt = res.points[i];
      const a = 1 - i / res.points.length;
      g.fillStyle(col, 0.25 + a * 0.5);
      g.fillCircle(pt.x, pt.y, 5);
    }
  }

  private commitThrow(velocity: Vec2) {
    this.flightResult = simulateThrow(this.content, velocity);
    this.flightPoints = this.flightResult.points;
    this.flightIndex = 0;
    this.phase = 'flying';
    this.flightAccum = 0;
  }

  // ---- 비행 애니메이션 (렌더 전용) ----
  private flightAccum = 0;
  update(_time: number, deltaMs: number) {
    if (this.phase !== 'flying' || !this.flightResult) return;
    this.flightAccum += deltaMs / 1000;
    while (this.flightAccum >= this.playbackStepHz && this.flightIndex < this.flightPoints.length - 1) {
      this.flightIndex++;
      this.flightAccum -= this.playbackStepHz;
    }
    const pt = this.flightPoints[this.flightIndex];
    this.sushi.setPosition(pt.x, pt.y);
    this.sushi.rotation += (deltaMs / 1000) * 10;

    if (this.flightIndex >= this.flightPoints.length - 1) {
      this.resolveThrow();
    }
  }

  private resolveThrow() {
    const res = this.flightResult!;
    this.phase = 'resolved';
    this.totalScore += res.landing.score;
    this.throwsLeft -= 1;
    if (this.totalScore > this.best) { this.best = this.totalScore; this.writeBest(this.best); }
    this.refreshHud();
    this.showLandingPopup(res);

    this.time.delayedCall(850, () => {
      this.clearPopup();
      this.sushi.rotation = 0;
      if (this.throwsLeft <= 0) {
        this.showDone();
      } else {
        this.placeSushiAtLauncher();
        this.phase = 'aiming';
      }
    });
  }

  private showLandingPopup(res: ThrowResult) {
    const landing = res.landing;
    const point = landing.point;
    let msg: string;
    let color: string;
    if (landing.kind === 'miss') { msg = 'MISS'; color = PAL.textDim; }
    else if (landing.perfect) { msg = `PERFECT!  +${landing.score}`; color = PAL.perfect; }
    else { msg = `+${landing.score}`; color = PAL.text; }
    this.popup = this.add.text(point.x, point.y - 50, msg, {
      fontFamily: 'system-ui, sans-serif', fontSize: '34px', color, fontStyle: 'bold',
    }).setOrigin(0.5);
    this.tweens.add({ targets: this.popup, y: point.y - 110, alpha: 0.0, duration: 820, ease: 'Cubic.easeOut' });
  }

  private clearPopup() { this.popup?.destroy(); this.popup = undefined; }

  private showDone() {
    this.phase = 'done';
    const { width, height } = this.content.world;
    const panel = this.add.graphics();
    panel.fillStyle(0x0e1116, 0.82);
    panel.fillRect(0, 0, width, height);
    const t1 = this.add.text(width / 2, height / 2 - 90, '세트 종료', {
      fontFamily: 'system-ui, sans-serif', fontSize: '40px', color: PAL.text, fontStyle: 'bold',
    }).setOrigin(0.5);
    const t2 = this.add.text(width / 2, height / 2 - 20, `점수 ${this.totalScore}`, {
      fontFamily: 'system-ui, sans-serif', fontSize: '56px', color: PAL.perfect, fontStyle: 'bold',
    }).setOrigin(0.5);
    const t3 = this.add.text(width / 2, height / 2 + 50, `BEST ${this.best}`, {
      fontFamily: 'system-ui, sans-serif', fontSize: '26px', color: PAL.textDim,
    }).setOrigin(0.5);
    const t4 = this.add.text(width / 2, height / 2 + 140, '탭하여 다시', {
      fontFamily: 'system-ui, sans-serif', fontSize: '28px', color: PAL.text,
    }).setOrigin(0.5);
    this.doneObjects = [panel, t1, t2, t3, t4];
  }

  private doneObjects: Phaser.GameObjects.GameObject[] = [];

  private restart() {
    for (const o of this.doneObjects) o.destroy();
    this.doneObjects = [];
    this.totalScore = 0;
    this.throwsLeft = this.content.round.sushiPerThrowSet;
    this.refreshHud();
    this.placeSushiAtLauncher();
    this.phase = 'aiming';
  }

  // ---- 세이브 (로컬, 서버 0) ----
  private readBest(): number {
    try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
  }
  private writeBest(v: number) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch { /* 무시 */ }
  }
}
