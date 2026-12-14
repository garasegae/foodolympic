# GAME SERVICES — 게임센터 / Play Games 연동 (기획)

> 결정: `decisions.md` D-011. 상태: **채택(기획)** — 코드는 네이티브 빌드 단계에서, 플래그 OFF 기본.

## 1. 한 줄 요지
Apple **Game Center** + Google **Play Games Services**는 **OS가 제공하는 소셜 게임 백엔드**다.
우리가 서버·계정·DB를 운영하지 않으므로 **「서버 0」(D-003) 위배가 아니다.** 오히려 D-003에서
"서버 필요"를 이유로 접었던 **글로벌/일일 리더보드**를 서버 0을 지킨 채 되살리는 유일한 길이다.

## 2. 왜 지금 (코어와의 맞물림)
- 이미 있는 것: **점수 + 로컬 BEST**(localStorage), **메달 고정 점수컷**(금4200/은2600/동1200, `engine/medal.ts`), **일일 챌린지(날짜 시드)**.
- **일일 챌린지 × 일일 리더보드 = 강한 훅.** 같은 날 모두가 **동일 시드**로 플레이 → 운이 아닌 실력으로 정당하게 비교 가능. 서버 0 결정론 설계가 그대로 "공정한 전역 랭킹"의 근거가 된다.
- **메달 → 업적(Achievement)** 자연 매핑. 리텐션(재방문) 앵커 + "왜 우리" 코어 증명 강화.
- 비용 0(인프라), 윤리 리스크 없음(강제 아님·무료), BM 방향(무료+보상형광고+비소모 IAP)과 충돌 없음.

## 3. 범위 (MVP에 넣을 것)
- **리더보드 2종:**
  - `all_time_best` — 종목별(초밥 던지기) 최고 점수 전역 랭킹.
  - `daily_challenge` — 일일 챌린지 점수. **날짜별 롤링**(그날 시드 기준). 플랫폼 리더보드의 "일간/주간" 리셋 사용.
- **업적(초기 세트, 데이터 SSOT):** 첫 금/은/동, 퍼펙트 1회, 퍼펙트 N연속, 한 세트 x3 전부 명중, 캐릭터 3종 전부 플레이, 일일 챌린지 7일 참여 등. (수치·id는 `content`에)
- **제외(v2/서버 필요):** 실시간 대전, 친구 초대 매치메이킹, 서버 권위 점수검증(치트 방지는 플랫폼 기본 수준까지만).

## 4. 아키텍처 (서버 0·결정론·SSOT 준수)
- **추상화 계층 `src/platform/gameServices.ts`** — 인터페이스:
  `isAvailable()`, `signIn()`, `submitScore(boardId, score)`, `unlockAchievement(id)`, `showLeaderboard(boardId)`.
  - **웹/미지원 = no-op 구현**(현재 세션은 웹이므로 항상 no-op). 네이티브에서만 실제 플러그인.
  - **플래그 `GAME_SERVICES_ENABLED`(기본 false)** — BM 코드와 동일 원칙(확정 전 死코드 없음). 네이티브 빌드 때 ON.
- **제출 지점(렌더/후처리 side-effect, 엔진 밖):** 세트 종료 시 총점 → `all_time_best`·(+일일챌린지면)`daily_challenge`, BEST 갱신 시, 메달 획득 시 업적.
  - **결정론 불변:** 제출은 시뮬 결과를 "읽기"만 한다. 엔진/틱/RNG에 접근·변형 금지. `Date.now()`는 엔진 밖(제출 계층)에서만.
- **SSOT:** 보드/업적 **id·표시명·조건은 `content`(JSON)** 에. 코드는 매핑만. 플랫폼별 실제 id는 App Store Connect / Play Console에서 발급 → 설정 파일로 주입.

## 5. 플러그인 후보 (빌드 시점에 유지보수 상태 재확인)
- Capacitor 통합 플러그인: `@openforge/capacitor-game-connect`(Game Center + Play Games 단일 API) 등.
- 대안: iOS는 `GameKit` 브리지 직접, Android는 Play Games SDK 브리지. 플러그인 유지보수가 끊겼으면 얇은 네이티브 브리지 자작.
- **선정 기준:** 최근 커밋·Capacitor 6/7 대응·양 플랫폼 동시 지원·라이선스(OSS 게이트). 결정 시 `adr/`에 근거.

## 6. 플랫폼 설정 (마스터 권한 필요 — 네이티브 빌드 단계)
- **iOS:** App Store Connect에서 리더보드·업적 정의, Game Center capability 활성, 샌드박스 계정으로 TestFlight 검증.
- **Android:** Play Console의 Play Games Services 프로젝트 생성, 리더보드·업적 정의, OAuth·테스터 설정.
- **공통:** 실기기/TestFlight 검증 필요(웹·시뮬 불가). 빌드는 Xcode Cloud(C-급, 마스터 확인).

## 7. 프라이버시 / 저작권
- 플레이어는 **본인 OS 계정(Game Center/Play)** 으로 식별 — **우리에게 PII 저장 0.** 서버 0·프라이버시 원칙 유지.
- 아이콘·배너는 플랫폼 기본 UI 사용(자체 에셋 불필요). 자체 업적 아이콘 제작 시 저작권 게이트 통과분만.

## 8. 단계
1. (지금) 기획 확정 + 추상화 인터페이스 설계 — 본 문서. **코드 미착수**(웹에서 검증 불가한 死코드 방지).
2. 첫 Capacitor 네이티브 빌드 때: `gameServices` no-op 계층 + 제출 지점 와이어링(플래그 OFF) → 웹 회귀 0 확인.
3. 플러그인 선정·네이티브 구현 → App Store Connect/Play Console 정의 → 실기기 검증(마스터).
4. 리더보드/업적 id를 `content` SSOT로 확정, ON.
