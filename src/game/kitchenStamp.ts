import type Phaser from 'phaser';

export function showKitchenStamp(
  scene: Phaser.Scene, key: string, x: number, y: number,
  size: number, depth: number, reduced: boolean, duration: number,
) {
  const stamp = scene.add.image(x, y, key).setDisplaySize(size, size).setDepth(depth);
  if (!reduced) {
    const scale = stamp.scaleX;
    stamp.setScale(scale * 0.83);
    scene.tweens.add({ targets: stamp, scale, duration: 140, ease: 'Quad.easeOut' });
  }
  scene.time.delayedCall(duration, () => stamp.destroy());
}
