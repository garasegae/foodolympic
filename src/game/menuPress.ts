import type Phaser from 'phaser';

export function bindMenuPress(zone: Phaser.GameObjects.Zone, run: () => void) {
  let pressed: number | undefined;
  zone.on('pointerdown', (pointer: Phaser.Input.Pointer) => { pressed = pointer.id; });
  zone.on('pointerout', () => { pressed = undefined; });
  zone.on('pointerup', (pointer: Phaser.Input.Pointer) => {
    if (pressed !== pointer.id) return;
    pressed = undefined;
    run();
  });
}
