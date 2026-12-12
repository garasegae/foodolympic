# 착지 바닥 보정 — 실제 Phaser 렌더 검수

마스터의 진행 지시에 따라 디자인 검수에서 발견한 착지 Y 오차를 실제 코드 수정안으로 전달합니다. 표시 크기를 바꿔도 원화의 가시 바닥이 접시 표면에 오도록 GameScene.seatSushiInPlate의 위치 계산만 수정했습니다.

기존식은 고정 8.6667 오프셋을 확대해 x1 +21.0786, x2 +12.61, x3 -0.26 world 오차를 냈습니다. 수정식은 surfaceY = 물리 landing.y + physicalRadius, image.y = surfaceY - (inkBottom - pivotY) * restScale입니다. 이동 접시 X 추적과 그림자, 물리/점수/시뮬 결과는 유지합니다.

`legacy-*.png`는 같은 실행 코드에서 옛 Y 계산만 되돌린 의도적 대조군입니다. `fixed-*.png`는 실제 수정한 GameScene/Phaser WebGL 렌더 캡처입니다. 이전의 조립 HTML 캡처가 아닙니다. 표면은 납품 아트의 surface pivot 기준이며, 알파 바닥은 alpha>=16 등록 메타를 씁니다.

검증: 기존22개 테스트, tsc --noEmit, Vite production build PASS. Chromium WebGL에서 원래 엔진 simulateThrow가 예측한 퍼펙트 명중을 실제 commitThrow/resolveThrow 경로로 실행했습니다. 기본156·축소64·확대312 × 접시3종(9조건), 이동 접시1조건의 최종 가시 바닥 오차0world입니다. 이동 접시의 상대X 유지도 확인했습니다. 이전/수정 코드의 같은 조건에서 엔진 예측·점수·착지점은 동일합니다.

QA는 브라우저 메모리에서 게임 핸들만 노출하고 렌더 재생을 빨리 했으며, 캡처 중 다음 발로 넘어가는850ms 타이머만 정지했습니다. 첫 검증에서는 이 자동 재장전이 캡처 전에 실행돼 한 확대 조건이 실패했습니다. 게임 결함으로 오인하지 않고 QA의 자동 다음 발 타이머를 정지한 뒤 전체를 재실행했습니다. 엔진/판정/그림 배치 함수는 테스트용으로 고치지 않았습니다. 대조군의 옛 Y 계산 치환만 별도입니다.

재현: 저장소 루트에서 `npm ci --cache /tmp/food-qa-npm-cache`, `npm run dev -- --host 127.0.0.1 --port 3102 --strictPort`. Playwright와 Chromium이 있는 환경에서 `NODE_PATH=/opt/codex/cua_node/lib/node_modules node tools/qa/landing-contact.cjs`. 다른 포트는 FOOD_QA_ORIGIN, 다른 Chromium은 CHROMIUM_PATH로 지정합니다. 실제 iPhone/네이티브 래핑 검수는 미진행입니다. QA PNG는 런타임으로 승격하지 않습니다.

푸드 회신 요청: 수정 적용 commit, 접시3종 실제 화면, 이동 접시의 X 동반 유지. 김밥/메달/SFX 샘플은 별도 PR #4이므로 이 수정 PR을 적용했다고 샘플까지 적용 완료로 표시하지 마세요.
