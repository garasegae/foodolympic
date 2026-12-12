# STATUS — 현재 사실 (한 곳)

> 지금 이 프로젝트가 **사실로서** 어떤 상태인지만 적는다. 계획·미결은 `decisions.md`로.

- **단계:** 기획 완료 + 코어 종목(초밥 던지기) 라운드 난이도까지 구현·검증.
- **코드명:** foodolympic (출시명 미정 — 올림픽 상표 회피 필요, D-005)
- **레포:** github.com/garasegae/foodolympic (비공개)
- **개발 브랜치:** `claude/awesome-hawking-1aaddn`
- **정체성:** 2D 캐주얼 아케이드 게임. 음식 선수 정밀 토스 + 1인 기록·수집. iOS+Android.
- **스택:** Phaser 3 + TS + Vite → Capacitor. 서버 0.
- **BM:** 확정(`product/bm.md`) — 무료+보상형광고+비소모성 IAP. 코드 미구현(유예, 플래그 OFF).

## 완료된 것
- 2026-12-11: Solo Product Agent 지침 `CLAUDE.md` 고정 + `docs/` 문서 시스템.
- 2026-12-11: 스택/정체성/서버0 확정 (decisions D-001~D-004).
- 2026-12-11: **초밥 던지기 코어 프로토타입** 구현.
  - 결정론 엔진(`src/engine/`): 시드RNG(xorshift) + 고정 dt 시뮬 + 접시 착지/점수. sim/render 분리.
  - Phaser 씬(`src/game/`): 슬링샷 조준(궤적 프리뷰) → 발사 → 비행 → 착지/점수 팝업 → 5발 세트 → 세트종료/재시작. 로컬 BEST(localStorage).
  - content JSON SSOT(`src/content/sushi-toss.json`), zod 검증.
  - 검증: tsc 0, 결정론 테스트 9개 통과, 프로덕션 빌드 OK, 실기(Playwright) 부팅·조준·명중(x3 +300)·BEST 갱신 확인.

- 2026-12-11: **리서치 완료** → `research/market.md`.
- 2026-12-12: **기획 문서화** → `product/concept.md`, `core-loop.md`, `roadmap.md`, `bm.md`.
- 2026-12-12: **종목 깊이화 완료** (D-009). 5라운드 난이도(정적→이동접시→장애물→바람→복합), 전부 시드 결정론. 엔진 테스트 13개 + 실기 라운드 진행·바람/장애물 렌더 검증.

## 지금 할 일 (다음)
- 후보: **디자인 시안**(음식 선수·접시·화면 — 현재 전부 임시 도형) 또는 **캐릭터 스탯 시스템**(선수 선택이 조작감 바꾸기) 또는 **고정 점수컷 메달**(D-006).
- 미결정(비긴급): 출시명(D-005, 시안 단계에서), 메달 점수컷(D-006).
