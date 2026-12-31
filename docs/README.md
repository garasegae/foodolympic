# docs — 트리거 표

> "이 일을 할 땐 이 문서를 연다." 새 문서는 반드시 여기 링크한다(고아 금지).

| 언제 | 문서 |
|---|---|
| 세션 시작마다 | `STATUS.md` → `decisions.md` |
| 운영 지침 전체 | `../CLAUDE.md` |
| 현재 사실 확인/갱신 | `STATUS.md` |
| 미결·결정 확인/갱신 | `decisions.md` |
| 작업 기록 | `worklog.md` |
| 종목별 재미·표현 판정, 알려진 버그 | [qa/2026-12-28-fun-expression-audit.md](qa/2026-12-28-fun-expression-audit.md) — D-038 |
| 햄버거 화면 시안 선택·구현 | [product/mockups/burger.md](product/mockups/burger.md) |
| 데인 것(재발 방지) | `lessons-learned.md` |

| 게임 코드 구조 | `../src/engine/`(결정론 로직) · `../src/game/`(렌더/입력) · `../src/content/`(JSON SSOT) |
| 밸런스/수치 수정 | `../src/content/sushi-toss.json` (코드 하드코딩 금지) |
| 캐릭터 스탯/추가 | `../src/content/characters.json` + `../src/engine/characters.ts` |

| 시장·경쟁 근거 | `research/market.md` (경쟁 비교표 + 포지셔닝 + 리스크) |
| 컨셉·차별점 | `product/concept.md` |
| 코어 루프·깊이 | `product/core-loop.md` |
| MVP 스코프·로드맵 | `roadmap.md` |
| 수익모델·윤리선 | `product/bm.md` |
| 게임센터/Play 리더보드·업적 | `product/game-services.md` |
| 종목2 햄버거 쌓기 기획 | `product/event2-burger-stack.md` |
| 팝콘·푸딩 시험 화면 | [실제 화면](qa/2026-12-29-trial-events.jpg) — D-044 |
| 재료 나누기 화면·결정 | [실제 화면](qa/2026-12-29-sort-trial.jpg) — D-045·D-046 |
| 주문 조립 속도 규칙 | [속도 규칙](qa/2026-12-30-serve-speed.jpg) — D-048, [난이도 상향](qa/2026-12-30-serve-harder.jpg) — D-048b |
| 리듬 떡메 장단·반주 | [실제 화면](qa/2026-12-30-rhythm-jangdan.jpg) — D-049 |
| 그릴 뒤집기 난이도 완화 | [실제 화면](qa/2026-12-30-grill-spacing.jpg) — D-047 |
| 10종 종목 선택·대회 준비 화면 | [실제 화면](qa/2026-12-30-ten-events.jpg) — D-046 |
| 종목7~10 기획(라테아트·롤말기·그릴뒤집기·면뽑기) | [product/events-7-10.md](product/events-7-10.md) — D-035(기획) |
| 재미 4기둥(대회·정체성·손맛·오늘의 대회/스트릭/성적표) 설계 | [product/fun-pillars.md](product/fun-pillars.md) — D-019 |
| 수집·성장(코인·결정론 상점·도감·데일리 미션) 설계 | [product/collection-progression.md](product/collection-progression.md) — D-034(설계) / 최소 루프 구현 D-034a |
| 대회 메타 엔진·콘텐츠 | `src/engine/tournament.ts` + `content/tournament.json`·`rivals.json` (SSOT) · 흐름 `src/game/tournamentFlow.ts` · 씬 `TournamentScene`/`TournamentResultScene` |
| 수집·성장 코인/해금(코드) | `src/meta/economy.ts`(지갑·해금 판정 한 곳) + `content/collection.json`(SSOT: 기본해금·코인보상·상점) · 카피 `menu.json.collection` · UI `TournamentScene` · 지급 6씬 `showDone`+`TournamentResultScene` |
| 손맛(콤보 크레셴도·올퍼펙트 피날레) | `src/game/juice.ts` + `content/juice.json`(SSOT) · `FeedbackBus.firePitched` |
| 오늘의 대회 날짜 시드·스트릭·성적표 카드 | `src/game/daily.ts`(시드·스트릭 세이브) · `src/game/scorecard.ts`(PNG 공유, 서버 0) |
| 선수 선택 화면(5종목 공통)·일시정지 | `GameScene.showCharacterSelect`(단일 레이아웃, 모드 토글=초밥 전용) · 공용 `src/game/pause.ts`(PauseOverlay 씬 + `installPauseButton`) — D-020 |

| 승인 아트 적용·피벗·토큰·납품 범위 | [design/design-rules.md](design/design-rules.md) → [FOOD-A001 전달서](../art/_inbox/FOOD-A001-20261212/HANDOFF.md) |
| 아트 통합 결과·워홀 회신 | [design/food-a001-response.md](design/food-a001-response.md) |
| 디자인 에셋 발주(1차) | `design/asset-brief.md` + `design/reference/` (현 임시 상태 참조) |
| 디자인·사운드 발주(2차) | [design/asset-brief-r2.md](design/asset-brief-r2.md) — 던지기동작·장애물·메달·퍼펙트FX·토글아이콘·SFX |
| 디자인 발주(3차) | [design/asset-brief-r3-wind.md](design/asset-brief-r3-wind.md) — 바람 표시(방향+세기 3단) |
| 디자인·SFX 발주(햄버거) | [design/asset-brief-b001-burger.md](design/asset-brief-b001-burger.md) — FOOD-B001: 재료 9-slice·베이스·낙하/붕괴 FX·워드마크·SFX 6큐·허브 썸네일·캐릭터 등장(Q1~Q3) |
| 디자인·SFX 발주(음료 따르기) | [design/asset-brief-c001-pour.md](design/asset-brief-c001-pour.md) — FOOD-C001 · **게임 적용 완료**(워홀 PR #13) |
| 디자인·SFX 발주(리듬 떡메) | [design/asset-brief-d001-rhythm.md](design/asset-brief-d001-rhythm.md) — FOOD-D001 · **게임 적용 완료**(워홀 PR #13) |
| 디자인·SFX 발주(재료 썰기) | [design/asset-brief-e001-slice.md](design/asset-brief-e001-slice.md) — FOOD-E001 · **게임 적용 완료** |
| 디자인 발주(초밥 측면뷰 재설계) | [design/asset-brief-a004-sushi-sideview.md](design/asset-brief-a004-sushi-sideview.md) — FOOD-A004 · ❌ **폐기(D-025로 초밥 종목 제외)** |
| 디자인 발주(재료 받기) | [design/asset-brief-f001-catch.md](design/asset-brief-f001-catch.md) — FOOD-F001: 폭 가변 바구니(192→128)·재료·폭탄·FX·썸네일·SFX |
| 디자인 발주(주문 조립) | [design/asset-brief-g001-serve.md](design/asset-brief-g001-serve.md) — FOOD-G001: 재료·주문표(8칸)·완료 체크·FX·썸네일·SFX |
| 디자인 발주(수집·육성 라커룸·상세·코스튬) | [design/asset-brief-i001-collection.md](design/asset-brief-i001-collection.md) — FOOD-I001: 라커룸/상세 메타 UI·완성도 게이지·레벨/칭호·코인/자물쇠 아이콘·코스튬 1차 · [적용 결과](design/food-i001-collection-response.md) |
| 디자인 발주(라테아트) | [design/asset-brief-j001-latte.md](design/asset-brief-j001-latte.md) — FOOD-J001: 라테 표면 캔버스·가이드선·시작점·크림 트레일·등급 FX 3종·썸네일·SFX 5큐(패턴 6종 좌표 고정) · [적용 결과](design/food-j001-latte-response.md) |
| 디자인 발주(종목 8·9·10 묶음) | [design/asset-brief-klm-roll-grill-noodle.md](design/asset-brief-klm-roll-grill-noodle.md) — FOOD-K001(김밥 말기)·L001(그릴 뒤집기)·M001(면 뽑기): 바탕·단계 스프라이트·가이드·FX·썸네일·SFX 각 5큐. 전부 렌더 전용, 종목별 독립 납품 가능 · [적용 결과](design/food-klm-application.md) |
| 효과음 발주(팝콘 잡기·재료 나누기) | [design/asset-brief-n001-popcorn-sort-sfx.md](design/asset-brief-n001-popcorn-sort-sfx.md) — FOOD-N001: 전용 효과음 14큐 · **게임 적용 완료** |
| 디자인 시안(마스코트 배치) | [FOOD-H001 발주서](design/asset-brief-h001-mascot-placement.md) · [6종목 배치 시안과 좌표](design/food-h001-mascot-placement-response.md) |
| 재료 받기·주문 조립 아트 통합·검수 | [design/food-f001-g001-response.md](design/food-f001-g001-response.md) |
| FOOD-C001·D001 통합 결과·워홀 회신 | [design/food-c001-d001-response.md](design/food-c001-d001-response.md) |
| FOOD-E001 통합 결과·워홀 회신 | [design/food-e001-slice-response.md](design/food-e001-slice-response.md) |
| 발주 현황 한곳(무엇 발주/납품/다음) | [design/order-queue.md](design/order-queue.md) — 발주 큐·예정 목록 |
| 햄버거 아트·SFX 적용 | [design/food-b001-burger-response.md](design/food-b001-burger-response.md) |
| A003 윈드삭 통합 결과·워홀 회신 | [design/food-a003-windsock-response.md](design/food-a003-windsock-response.md) |
| 2차 던지기·금메달·발사음 샘플 적용 / 착지 보정 정정 | [FOOD-A002 샘플 전달서](../art/_inbox/FOOD-A002-SAMPLE-R1-20261212/HANDOFF.md) |
| A002 샘플 통합 결과·워홀 회신 | [design/food-a002-sample-response.md](design/food-a002-sample-response.md) |
| A002 전체본(A–H) 통합 결과·워홀 회신 | [design/food-a002-full-response.md](design/food-a002-full-response.md) |
| 사운드/햅틱 피드백 구현 | `src/game/audio.ts` + `content/sushi-toss.json`의 `audio`(큐·햅틱 SSOT) |

## 아직 없음 (해당 단계 진입 시 생성)
- `qa/*` — QA
- `operations/release.md` — 출시
