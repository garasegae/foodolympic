# STATUS — 현재 사실 (한 곳)

> 지금 이 프로젝트가 **사실로서** 어떤 상태인지만 적는다. 계획·미결은 `decisions.md`로.

- **단계:** 코어 프로토타입 1종 완료 (초밥 던지기). 재미 검증 통과.
- **코드명:** foodolympic
- **레포:** github.com/garasegae/foodolympic (비공개)
- **개발 브랜치:** `claude/awesome-hawking-1aaddn`
- **정체성:** 2D 캐주얼 아케이드 게임 "푸드림픽". iOS+Android.
- **스택:** Phaser 3 + TS + Vite → Capacitor. 서버 0.
- **BM:** 방향만(무료+보상형광고+비소모성 IAP). 코드 미구현(지침대로 유예).

## 완료된 것
- 2026-12-11: Solo Product Agent 지침 `CLAUDE.md` 고정 + `docs/` 문서 시스템.
- 2026-12-11: 스택/정체성/서버0 확정 (decisions D-001~D-004).
- 2026-12-11: **초밥 던지기 코어 프로토타입** 구현.
  - 결정론 엔진(`src/engine/`): 시드RNG(xorshift) + 고정 dt 시뮬 + 접시 착지/점수. sim/render 분리.
  - Phaser 씬(`src/game/`): 슬링샷 조준(궤적 프리뷰) → 발사 → 비행 → 착지/점수 팝업 → 5발 세트 → 세트종료/재시작. 로컬 BEST(localStorage).
  - content JSON SSOT(`src/content/sushi-toss.json`), zod 검증.
  - 검증: tsc 0, 결정론 테스트 9개 통과, 프로덕션 빌드 OK, 실기(Playwright) 부팅·조준·명중(x3 +300)·BEST 갱신 확인.

- 2026-12-11: **리서치 완료** → `research/market.md`. 시장(하이브리드 BM 흐름)·경쟁 비교표·포지셔닝·리스크 확정.

## 지금 할 일 (다음)
- **네이밍 교체 필요(긴급·상표):** "Food Olympics/푸드림픽"은 출시명 불가(USOPC 상표). 올림픽 비연상 신규명 확정 → 마스터 결정 대기(D-005).
- 그다음 후보: 기획 단계(컨셉·코어루프·스코프 문서화) 또는 종목 깊이화(D-009) 중 택1.
- 미해결: 접시 "상위%" 메달 → 고정 점수컷 설계(D-006).
