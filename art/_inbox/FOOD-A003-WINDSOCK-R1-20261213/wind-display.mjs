// Render-only selection. Pass the host content.render.windDisplay.tiers unchanged.
export function chooseWindsock(wind, tiers) {
  if (!Number.isFinite(wind) || wind === 0) return null;
  if (!Array.isArray(tiers) || tiers.length !== 3 || tiers.some(t => !Number.isFinite(t.maxAbs))) {
    throw new Error('FOOD-A003 needs the three current windDisplay tiers');
  }
  let index = tiers.findIndex(t => Math.abs(wind) <= t.maxAbs);
  if (index < 0) index = 2;
  const strength = ['weak', 'mid', 'strong'][index];
  const direction = wind < 0 ? 'left' : 'right';
  return { id: `windsock_${strength}_${direction}`, strength, direction, label: tiers[index].label };
}

// Image methods match Phaser.Image. No simulation state is read or changed here.
// Explicit left/right files already contain the reflection: always clear flipX.
export function placeWindsock(image, choice, manifest) {
  if (!choice) { image.setVisible(false); return image; }
  const a = manifest.items[choice.id];
  return image.setTexture(choice.id).setFlipX(false)
    .setOrigin(a.pivotPx[0] / a.framePx[0], a.pivotPx[1] / a.framePx[1])
    .setDisplaySize(...a.frameWorld).setPosition(...a.anchorWorld)
    .setDepth(a.depth).setVisible(true);
}
