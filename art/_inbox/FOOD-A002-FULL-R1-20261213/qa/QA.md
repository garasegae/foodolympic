# FOOD-A002 local QA

VERDICT: PASS for delivered asset registration, design composition, Phaser WebGL rendering proof and codec decoding. Host GameScene integration and phone listening are pending.

- PNG38: RGBA8, correct dimensions, hashes; alpha<16 on transparent frame borders. Full opaque background exempt from alpha-border check.
- Character15 PNG:512²/pivot256,480. Logical feet260,1195 and180world frame remain fixed across18Phaser state cases including original idle. Visible alpha96 foot differs from pivot by at most1source pixel (0.352world at180/512), not a movement tween.
- Reused gimbap2PNG/gold2PNG and launch OGG/MP3/WAV match previous sample bytes.
- Obstacle body pivots are registered separately from leaf alpha bounds. Visible body diameter56world; engine collision circle28 unchanged.
-18design composition cases,320px review page no horizontal overflow, no missing resources or page errors.
- Phaser WebGL loads38PNGs and checks3athletes×6states, whole-frame size and origin. This is a separate visual proof scene; it does not claim owner GameScene integration or actual round gameplay.
-10logical cues,20browser OGG/MP3 decodes,44.1kHz.30files including WAV masters decode without clipping; masters are not10additional cues. Final phone loudness/timbre/subjective listening is pending.
- Crowd base contains no baked spectator faces. Two state sprites plus exact clean-background rail foreground masks avoid duplicate faces/visible lower busts. Reduced-motion behavior is specified for the implementer in motion.json; owner application QA is pending.
- PERFECT font is outlined, dynamic scores remain live. Four toggle icons have explicit off slashes.

Design state sequence is pose-crowd-review.mp4 (muted, no gameplay or audio-sync claim). preview/index.html includes click-to-listen cues.

Reproduce: serve the package directory on3107. Node QA scripts require Playwright and Chromium (/usr/bin/chromium in this workspace). For Phaser proof, set PHASER_DIST to the project's installed phaser.min.js and run python qa/serve-proof.py on3108, then node qa/check-phaser.cjs. No vendor library is redistributed.

No iPhone/Android acceptance or subjective sound approval is claimed. See INTEGRATION.md for owner return captures.

Repository compatibility checks at e74f5c7 + art-only changes:22Vitest tests passed, TypeScript passed, production build passed. Existing Vite bundle-size warning persists. This build uses current runtime imports; it does not imply new A002 assets are already wired to GameScene or emitted in dist.
