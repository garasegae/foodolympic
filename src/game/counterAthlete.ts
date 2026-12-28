import Phaser from 'phaser';
import { ART, TEX, toInt } from './art';
import { MENU_COLOR } from './palette';
import { displayCostume } from './collectionArt';
import { equippedCostume } from '../meta/economy';

export type Face = 'idle' | 'focus' | 'happy' | 'sad';
const FACES = ['focus', 'happy', 'sad'] as const;
const CUT_PX = 379;     // 원화에서 조리대 끝선에 걸리는 높이(몸통 아래)
const SIDE_MARGIN = 6;
const HOP = 34;

const textureOf = (id: string, face: Face) => (face === 'idle' ? `char_${id}` : `char_${id}_face_${face}`);

export function preloadCounterAthlete(scene: Phaser.Scene, id: string) {
  for (const key of [textureOf(id, 'idle'), ...FACES.map((face) => textureOf(id, face))]) {
    if (TEX[key] && !scene.textures.exists(key)) scene.load.image(key, TEX[key]);
  }
}

/** 조리대 뒤에 서서 반응하는 선수. 몸통 아래는 조리대 끝선에서 가려진다(렌더 전용). */
export class CounterAthlete {
  private readonly root: Phaser.GameObjects.Container;
  private readonly body: Phaser.GameObjects.Container;
  private readonly model: Phaser.GameObjects.Image;
  private readonly sweat: Phaser.GameObjects.Graphics;
  private readonly clip: Phaser.GameObjects.Graphics;
  private readonly ink: readonly [number, number, number, number];
  private mood: Face = 'focus';
  private reaction?: Phaser.Time.TimerEvent;
  private side: -1 | 1 = -1;
  private height: number;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly id: string,
    private readonly opts: { edgeY: number; height: number; depth: number; reduceMotion: boolean; x?: number },
  ) {
    this.height = opts.height;
    this.ink = ART[`char_${id}_idle`].inkBoundsPx;
    const scale = opts.height / ART[`char_${id}_idle`].framePx[1];
    const cx = (this.ink[0] + this.ink[2]) / 2;
    this.model = scene.add.image(-cx * scale, -CUT_PX * scale, textureOf(id, 'focus')).setOrigin(0).setScale(scale);
    const outfit = equippedCostume(id);
    const costume = outfit && scene.textures.exists(`costume_${outfit.id}`)
      ? displayCostume(scene, this.model, outfit.id) : undefined;
    this.body = scene.add.container(0, 0, costume ? [this.model, costume] : [this.model]);
    this.sweat = scene.add.graphics().setVisible(false);
    this.drawSweat(scale);
    this.root = scene.add.container(opts.x ?? this.sideX(), opts.edgeY, [this.body, this.sweat]).setDepth(opts.depth);
    this.clip = scene.make.graphics({}, false);
    this.drawClip(opts.edgeY);
    this.root.setMask(this.clip.createGeometryMask());
  }

  private get halfWidth() {
    return (this.ink[2] - this.ink[0]) / 2 * this.height / ART[`char_${this.id}_idle`].framePx[1];
  }

  private sideX() {
    const inset = this.halfWidth + SIDE_MARGIN;
    return this.side < 0 ? inset : this.scene.scale.width - inset;
  }

  private drawClip(edgeY: number) {
    this.clip.clear().fillStyle(0xffffff).fillRect(0, 0, this.scene.scale.width, edgeY);
  }

  private drawSweat(scale: number) {
    const x = this.halfWidth * 0.86;
    const y = (this.ink[1] - CUT_PX) * scale + 24;
    for (const [dx, dy, r] of [[0, 0, 11], [27, 26, 8]]) {
      this.sweat.fillStyle(toInt(MENU_COLOR.sweatEdge)).fillCircle(x + dx, y + dy, r + 3)
        .fillTriangle(x + dx - r * 0.9, y + dy - r * 0.5, x + dx + r * 0.9, y + dy - r * 0.5, x + dx, y + dy - r * 2.5);
      this.sweat.fillStyle(toInt(MENU_COLOR.sweat)).fillCircle(x + dx, y + dy, r)
        .fillTriangle(x + dx - r * 0.7, y + dy - r * 0.6, x + dx + r * 0.7, y + dy - r * 0.6, x + dx, y + dy - r * 2);
    }
  }

  private show(face: Face) {
    const key = textureOf(this.id, face);
    this.model.setTexture(this.scene.textures.exists(key) ? key : textureOf(this.id, 'idle'));
  }

  /** 계속 유지되는 표정. 잠깐 짓는 표정이 끝나면 여기로 돌아온다. */
  setMood(face: Face) {
    if (face === this.mood) return;
    this.mood = face;
    this.sweat.setVisible(face === 'sad');
    if (face === 'sad') { this.reaction?.remove(); this.reaction = undefined; } // 위태로우면 웃던 얼굴도 바로 바뀐다
    if (!this.reaction) this.show(face);
  }

  /** 잠깐 짓는 표정. 기뻐할 때는 한 번 뛴다. */
  react(face: Face, ms: number) {
    this.reaction?.remove();
    this.show(face);
    this.reaction = this.scene.time.delayedCall(ms, () => { this.reaction = undefined; this.show(this.mood); });
    if (face !== 'happy' || this.opts.reduceMotion) return;
    this.scene.tweens.killTweensOf(this.body);
    this.body.y = 0;
    this.scene.tweens.add({ targets: this.body, y: -HOP, duration: 130, yoyo: true, ease: 'Quad.easeOut' });
  }

  /** 탑이 dir 쪽으로 기울면 얼굴이 가려지지 않게 반대쪽으로 뛰어간다. */
  dodge(dir: -1 | 1) {
    const side = dir < 0 ? 1 : -1;
    if (side === this.side) return;
    this.side = side;
    const face = () => { this.body.scaleX = side < 0 ? 1 : -1; this.sweat.scaleX = this.body.scaleX; };
    this.scene.tweens.killTweensOf(this.root);
    if (this.opts.reduceMotion) { this.root.x = this.sideX(); face(); return; }
    this.scene.tweens.add({ targets: this.root, x: this.sideX(), duration: 300, ease: 'Sine.easeInOut', onComplete: face });
  }

  /** 손에 든 것(바구니 등)을 따라 옆으로 움직인다. */
  follow(x: number, delta: number) {
    const inset = this.halfWidth + SIDE_MARGIN;
    const goal = Phaser.Math.Clamp(x, inset, this.scene.scale.width - inset);
    const gap = goal - this.root.x;
    this.root.x += gap * (this.opts.reduceMotion ? 1 : Math.min(1, delta / 70));
    this.body.angle = this.opts.reduceMotion ? 0 : Phaser.Math.Clamp(gap * 0.05, -7, 7);
  }

  /** 결과 화면: 가운데에 크게 선다. */
  present(edgeY: number, height: number, face: Face) {
    this.reaction?.remove();
    this.reaction = undefined;
    this.scene.tweens.killTweensOf([this.root, this.body]);
    this.mood = face;
    this.show(face);
    this.sweat.setVisible(false);
    this.body.setPosition(0, 0).setScale(1).setAngle(0);
    this.root.setPosition(this.scene.scale.width / 2, edgeY).setScale(height / this.height);
    this.drawClip(edgeY);
    if (face === 'happy') this.react('happy', 700);
  }

  setVisible(visible: boolean) { this.root.setVisible(visible); }
}
