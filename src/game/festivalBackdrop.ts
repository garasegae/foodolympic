import Phaser from 'phaser';

/** Use the decoded court texture across the viewport, including outside the fitted game canvas. */
export function mountFestivalBackdrop(scene: Phaser.Scene, key: string, shaded = false) {
  document.body.classList.remove('game-overlay');
  if (!scene.textures.exists(key)) return;
  const source = scene.textures.get(key).getSourceImage();
  if (!(source instanceof HTMLImageElement)) {
    const { width, height } = scene.scale;
    scene.add.image(width / 2, height / 2, key).setDisplaySize(width, height);
    return;
  }

  source.alt = '';
  source.classList.add('festival-court-image');
  document.body.prepend(source);
  document.body.classList.add('festival-court');
  document.body.classList.toggle('festival-court-shaded', shaded);

  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    source.remove();
    source.classList.remove('festival-court-image');
    document.body.classList.remove('festival-court', 'festival-court-shaded', 'game-overlay');
  });
}
