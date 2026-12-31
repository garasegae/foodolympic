# 디자인 발주 큐 — 현황 한곳 (Art Order Queue)

> **발주 = 발주서를 레포에 올리고 `docs/README.md` 트리거 표에 등재.** 워홀이 레포에서 읽고 `art/_inbox/FOOD-XXX/`로 납품 → 제품팀이 통합·회신서 작성.
> 이 문서는 **"무엇이 발주됐고 / 무엇이 납품됐고 / 다음에 뭘 발주할지"** 를 한눈에 본다. 상태가 바뀌면 여기부터 고친다.

## 발주 현황 (코드별)

| 코드 | 대상 | 발주서 | 상태 | 비고 |
|---|---|---|---|---|
| FOOD-A001 | 초밥 1차(배경·선수3·접시·초밥·발사대·UI·폰트) | `asset-brief.md` | ✅ 납품·통합 | `food-a001-response.md` |
| FOOD-A002 | 초밥 2차(던지기포즈·메달·장애물·토글·표정·관중·FX·SFX) | `asset-brief-r2.md` | ✅ 납품·통합 | `food-a002-full-response.md` |
| FOOD-A003 | 바람자루(윈드삭 6컷) | `asset-brief-r3-wind.md` | ✅ 납품·통합 | `food-a003-windsock-response.md` |
| FOOD-B001 | 햄버거(재료6·접시·번·윗빵·썸네일·SFX6) | `asset-brief-b001-burger.md` | ✅ 납품·통합 | `food-b001-burger-response.md` |
| FOOD-C001 | 음료 따르기(유리잔·음료·물줄기·넘침 효과·효과음·썸네일) | `asset-brief-c001-pour.md` | ✅ 납품·통합 | [회신](food-c001-d001-response.md) |
| FOOD-D001 | 리듬 떡메(노트·레인·타격점·떡메·타격 효과·효과음·박자 클릭·썸네일) | `asset-brief-d001-rhythm.md` | ✅ 납품·통합 | [회신](food-c001-d001-response.md) |
| FOOD-E001 | 재료 썰기(재료·도마·칼 궤적·단면·효과음 5종·썸네일) | `asset-brief-e001-slice.md` | ✅ 납품·통합 | [회신](food-e001-slice-response.md) |
| FOOD-E002 | 재료 썰기 **공중 재설계(D-023)** 세트 — 폭탄(하자) 정식 아트·슬래시 트레일 FX·날아가는 재료 반 조각 스프라이트 | (미작성) | 🅿️ 큐(프로토=폭탄 SVG 플레이스홀더로 대체 중) | — |
| FOOD-A004 | 초밥 **측면뷰 재설계(D-024)** 세트 — 측면 그릇 ×1/×2/×3·측면 슬링샷 선수 구도·(선택)측면 선반 배경·측면 비행 초밥 | `asset-brief-a004-sushi-sideview.md` | ❌ **폐기(D-025로 초밥 종목 자체 제외)** | 발주 보류 — 초밥은 로스터에서 빠짐 |
| FOOD-F001 | 재료 받기(재료 5종·폭탄·폭 가변 바구니 192→128·받기 FX·썸네일·SFX 5큐) | `asset-brief-f001-catch.md` | ✅ 납품·통합 | [회신](food-f001-g001-response.md) |
| FOOD-G001 | 주문 조립(재료 아이콘 8종·주문표 8칸·완료 체크·완성/실수 FX·썸네일·SFX 5큐) | `asset-brief-g001-serve.md` | ✅ 납품·통합 | [회신](food-f001-g001-response.md) |
| FOOD-H001 | 마스코트 배치 **시안**(6화면 — HUD 얼굴 배지 공통 + 공간 허락 시 전신) | `asset-brief-h001-mascot-placement.md` | ✅ 게임 적용 | 제목 줄 얼굴 배지 확정(D-031) · [회신](food-h001-mascot-placement-response.md) |
| FOOD-I001 | 수집·육성 메타 UI(라커룸·상세 프레임·완성도 게이지·상세 배경·레벨 링·장착 슬롯·칭호 리본) + 정식 코인/자물쇠 아이콘 + (선택)컬렉션 포즈 + **코스튬 1차** + (선택)칭호 뱃지 | `asset-brief-i001-collection.md` | ✅ 납품·통합 | D-034 라커룸/선수 상세와 오버레이 3종 · [회신](food-i001-collection-response.md) |
| FOOD-J001 | 라테아트(라테 표면 캔버스·가이드선·시작점·크림 트레일 브러시·완성 등급 FX 3종·썸네일·SFX 5큐) | `asset-brief-j001-latte.md` | ✅ **게임 적용** | [적용 결과](food-j001-latte-response.md) · 패턴 6종 좌표 고정 |
| FOOD-K001 | 김밥 말기(김발·롤 단계 단면·회전 가이드·완성/터짐 FX·썸네일·SFX 5큐) | `asset-brief-klm-roll-grill-noodle.md` (K절) | ✅ **게임 적용** | [적용 결과](food-klm-application.md) |
| FOOD-L001 | 그릴 뒤집기(그릴판·재료 4단계 raw/cooking/done/burned·뒤집기/완성/탐 FX·썸네일·SFX 5큐) | `asset-brief-klm-roll-grill-noodle.md` (L절) | ✅ **게임 적용** | [적용 결과](food-klm-application.md) |
| FOOD-M001 | 면 뽑기(반죽 덩이·면 가닥 세로 스케일·목표/한계 가이드·완성/끊김 FX·썸네일·SFX 5큐) | `asset-brief-klm-roll-grill-noodle.md` (M절) | ✅ **게임 적용** | [적용 결과](food-klm-application.md) |
| FOOD-N001 | 팝콘 잡기·재료 나누기 **효과음만**(14큐, 이름 16개, OGG+MP3) | `asset-brief-n001-popcorn-sort-sfx.md` | ✅ **납품·적용 완료** | 2026-12-31 납품(`3b68f33`), 규격 검사 통과 후 게임 연결. 실제 폰 청취는 남음 |

## 다음에 발주할 것 (예정 — 아직 미발주)

단일 경기에서 10종목을 선택할 수 있다. 다음 에셋은 준비되는 순서대로 발주서를 쓰고 README에 등재한다.

1. **종목 전용 선수 포즈(선택)** — 음료를 붓는 자세, 떡메를 내려치는 자세, 칼을 쥔 자세. 현재는 공용 도구와 선수 표정을 적용했다.
2. **스토어·출시 에셋** — 앱 아이콘(iOS/Android 규격), 스플래시, 스토어 스크린샷 프레임, 피처 그래픽. (출시 단계 진입 시.)
3. ~~**메타 UI** — 수집/해금 화면~~ → **FOOD-I001로 발주됨**(라커룸·상세·코스튬). 남은 것: 설정·온보딩 일러스트, 신규 선수(로스터 확장용).
4. **BM 토글 에셋(기본 OFF)** — 광고제거/IAP 아이콘, 보상형 광고 UI. (BM 확정 후 — 지금은 코드/아트 모두 유예.)
