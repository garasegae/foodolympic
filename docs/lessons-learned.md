# LESSONS LEARNED — 새로 데인 것 (재발 방지)

> 같은 실수 두 번 금지. 데일 때마다 한 줄 추가.

- **2026-12-11 Playwright↔Phaser 좌표:** FIT 스케일 + letterbox 환경에서 Playwright `mouse.move`(CSS px)로 만든 드래그가 게임이 받는 월드 드래그와 ~0.88배 어긋났다(캔버스 오프셋/DPR 영향). → UI 입력 매핑에 의존하는 "명중" 검증은 불안정. **엔진 함수를 디버그로 잠깐 노출해 직접 속도 주입**으로 end-to-end를 검증하는 게 확실. 디버그 전역은 커밋 전 반드시 제거.
- **2026-12-12 Vite 소형 SVG 인라인 ↔ Phaser load.svg:** 빌드(preview)에서 작은 SVG가 base64 data-URI로 인라인되자 Phaser `load.svg`가 `atob`에서 터지며 씬 전체가 블랭크(dev는 멀쩡). → SVG는 `?url` 대신 **`?raw`로 받아 `URL.createObjectURL(Blob)`** 로 로드. 인라인 정책과 무관하게 동작. PNG(대용량)는 `?url` 그대로 OK.
- **2026-12-12 아트 등록은 frame≠ink:** 접시 원화는 목표 가시폭의 3배로 제작됨 → PNG 프레임폭을 그대로 표시폭으로 쓰면 작아진다. 반드시 `scale=(2*halfWidth)/inkWidth`, origin=`pivot/frame`. 납품 `assets.json`이 단일 출처.
- **2026-12-12 오버레이 depth:** 바람 아이콘을 HUD와 같은 y대에 뒀다가 HUD 패널(depth↑)에 가려 안 보였다. → 겹치는 레이어는 좌표+depth 둘 다 확인. 실기 캡처로만 잡힘.
- **2026-12-11 화면 검증은 바이트비교 금지:** 스크린샷 파일 크기가 같다고 "변화 없음"으로 단정했는데, 실제론 타이밍 문제였다(미스 비행이 길어 캡처 프레임이 어정쩡). → 상태를 숫자로(노출된 state) 읽어 판단. 눈+상태 둘 다.
- **2026-12-13 Phaser `alpha` 트윈 `delay` ↔ 렌더:** `tweens.add({alpha:0, delay:360})`를 주자 지연 구간 동안 오브젝트가 **화면에 그려지지 않았다**(`.alpha===1`, `.visible===true`로 상태는 멀쩡 — 육안/스크린샷으로만 잡힘). 같은 오브젝트를 정적으로 두거나 scale 트윈만 걸면 정상. → **지연 페이드는 `time.delayedCall(ms, () => tweens.add({alpha:0, duration}))`로**(트윈 자체 `delay` 옵션 회피). 상태 숫자가 정상이어도 실기 캡처로 최종 확인할 것.
