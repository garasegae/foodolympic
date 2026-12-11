# WORKLOG — 무엇·왜·결과

## 2026-12-11
- **무엇:** Solo Product Agent 지침을 `CLAUDE.md`로 고정, `docs/` 문서 시스템 뼈대 생성.
- **왜:** 마스터 요청 — 세션 운영 지침을 먼저 박아둠.
- **결과:** `CLAUDE.md`, `docs/{README,STATUS,decisions,worklog,lessons-learned}.md` 생성.

## 2026-12-11 (2) — 초안 리뷰 + 코어 프로토타입
- **무엇:** 게임 기획 초안 리뷰 → 스택/정체성/서버0 확정 → 초밥 던지기 코어 프로토타입 구현·검증.
- **왜:** 미니게임 6종 "넓고 얕음" 리스크 → 깊이 있는 종목 1개로 코어 재미부터 증명(지침 2·3.2).
- **결과:**
  - 확정: Phaser3+TS+Vite→Capacitor / iOS+Android / 서버0(글로벌리더보드·Firebase 제외) / 로컬기록+고정점수컷.
  - 결정론 엔진(rng·sim·types) + Phaser 씬 + content JSON(SSOT, zod).
  - 게이트 전부 통과: tsc 0 / vitest 9 / build OK / 실기(Playwright) 부팅·조준·명중 확인.
  - 발견: Playwright 픽셀↔Phaser 월드 좌표에 ~0.88 배 매핑 오차(테스트 하니스 한정, 게임 로직 무관) → `lessons-learned` 기록.
- **다음:** 마스터 피드백 → 난이도 요소 추가 or 리서치(D-008).
