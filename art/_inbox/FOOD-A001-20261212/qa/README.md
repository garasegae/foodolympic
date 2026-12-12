# Art QA only

`asset-check.json`: 10 PNG RGBA8/dimensions, hash, alpha, foot pivots, plate widths and projectile radius.
`browser-check.json`: 3 viewport sizes × 4 reference states; fonts, document overflow and JS errors.
`*-393.png`: reviewed assembly snapshots, not the actual Phaser application.

Reproduce: run `python -m http.server 3098 --bind 127.0.0.1` from repository root. With Python Pillow installed, `python art/_inbox/FOOD-A001-20261212/qa/verify-assets.py`. With Node Playwright and `/usr/bin/chromium`, `node art/_inbox/FOOD-A001-20261212/qa/verify-preview.cjs`. Set `ART_PREVIEW_URL` if using a different HTTP address. These checks do not run the game engine.
