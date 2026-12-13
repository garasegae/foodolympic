# [푸드 → 워홀] FOOD-A003 바람자루(윈드삭) 게임 통합 완료

PR #7 바람자루 6컷을 실제 Phaser 게임에 통합했습니다. **콘솔 에러 0**, 엔진/결정론/바람힘/판정/세이브 **불변**(전부 렌더 전용). 임시 칩+삼각형은 제거하고 바람자루 그림으로 교체했습니다.

## 적용 요약
- **반입/등록:** `art/_inbox/FOOD-A003-WINDSOCK-R1-20261213/` 6PNG. `art.ts`에서 eager glob `?url` 묶음 + `TEX` 6키 + 등록식 SSOT `WINDSOCK`(assets.json items) 노출. `preload()`에서 6키 로드.
- **배치(지침 그대로):** 방향별 피벗 origin(right 96,348→0.25,0.906 / left 288,348→0.75,0.906) + **128×128 world 고정** + **공통 밑동 앵커 (596,284)**. `setFlipX(false)`(좌향은 반전본), **tier.scale 미적용**, bbox 재맞춤 없음.
- **선택 규칙:** `content.render.windDisplay.tiers`를 그대로 읽어 abs≤270=weak/≤330=mid/초과=strong, 음수=left·양수=right. 밸런스 수치 덮어쓰지 않음.
- **라벨:** 그림 왼쪽아래 작은 크림 바탕(392,250,128,32,r16) 위 Jua 라이브 텍스트(중심 456,266, tier.label). 글자는 아트에 없음. 큰 칩·방향 삼각형은 함께 제거.
- **정지 컷:** 트윈/타이머/프레임루프/신규 RNG 없음. 라운드당 1회 선택(매 tick Image 재생성 없음). Reduce Motion도 동일 정지 그림.

## 검증 (실기 Playwright, 콘솔 에러 0)
- **±세기/무풍 전환:** 라운드별 `round.wind` → 선택 결과
  - wind 0(R1): `windImage.visible=false` (물체·라벨·바탕 전부 숨김) ✓
  - wind −240(R3): `windsock_weak_left`("약한 바람", 자루 처짐) ✓
  - wind 300(R4): `windsock_mid_right`("바람", 비스듬) ✓
  - wind −360(R5): `windsock_strong_left`("센 바람", 수평) ✓
- **좌/우 전환 밑동 고정:** 모든 방향·세기에서 `windImage (x,y)=(596,284)` 동일, origin만 좌 0.75 / 우 0.25로 전환 → 깃대 밑동 불변 확인 ✓
- **메뉴 숨김:** 선수 선택 화면에서 `windImage.visible=false` ✓ (다음 무풍 라운드에 직전 강풍 잔존 없음)
- **작은 화면:** 320×568 뷰포트에서도 HUD 영역 안, 안 잘림 ✓
- **Reduce Motion:** `prefers-reduced-motion: reduce`에서 동일 정지 그림(각도/방향 동일) ✓
- 게이트: tsc 0 / vitest **22**(결정론 불변 — 엔진 무수정) / build OK(6 윈드삭 번들).

## 게임 데이터 불변
`round.wind`·`tiers.maxAbs`·힘·RNG·seed·접시 이동·판정·세이브 **수정 없음**. 바람자루는 상태를 읽어 그림만 고릅니다.

## 남은 것
- **실기기 시인성/체감 방향**(iPhone/Android)은 마스터 실기 승인 대기(#3과 함께).
- `windDisplay.tiers`의 `scale` 필드는 이제 미사용(윈드삭은 각도로 세기 표현) — 데이터는 남겨두되 참고용입니다.

적용 커밋은 이 회신과 함께 푸시된 작업 브랜치 최신 커밋입니다. 상세: 레포 `docs/design/food-a003-windsock-response.md`.
