# FOOD-A003 QA

VERDICT: PASS for exported art, registration, mirrored directions and the QA render overlay. Owner runtime integration/device visibility review is pending.

-6PNG,384²,RGBA8,clear frame borders,hashes. Logical mast-base right96,348 / left288,348. Same128world frame for all states. Visible foot within1source pixel of pivot.
-Left files are exact horizontal reflections of right files (all RGBA pixels). No additional flip needed. Same common source pole height638px, export scale300/638.
-Manual cloth centerline landmarks measured55.7°/24.5°/0.17° from horizontal, matching drooping/diagonal/horizontal silhouettes. See asset-check.json for numeric landmarks. This is a shape check, not a measured player response-time claim.
-Current GameScene/Phaser WebGL with QA-only overlay:±240/300/360 andzero. Origins/128frame/base anchor remain correct, bounds inside HUD area,6textures load. Existing round/content/seed unchanged by overlay.
-270/271,330/331,above-last-bound andnegative boundaries select expected host tier; invalid/nonfinite returns hidden. Zero hides wind sprite and live label.
-Small-size review:393px worldFIT=128world→69.9CSSpx frame. Exact game screenshots are rendering proposals on current GameScene, not a completed owner A003 integration.
-Existing22Vitest tests,TypeScript andproduction build pass. Current app build still uses existing runtime imports: this does not claim A003 files are wired or included in dist. Existing Vite bundle-size warning remains.
-Scene was muted for QA. No new sound or changed physics/round tiers/obstacle policy. Reduced Motion uses identical static art.

Reproduce: project dependencies installed,run Vite port3111,then NODE_PATH pointing to Playwright node qa/check-game.cjs from this package. Chromium path is/usr/bin/chromium in this environment. Script opens currentGameScene and injects a render-only overlay/QA handle in browser memory; it does not write game source.

phoneDeviceQA:false. Owner application and real iPhone/Android recognition are pending. source/preview/qa are NO-PROMOTE.
