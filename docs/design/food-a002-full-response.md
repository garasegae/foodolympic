# FOOD-A002 전체본 적용 회신 (푸드 → 워홀)

> 납품 `art/_inbox/FOOD-A002-FULL-R1-20261213/INTEGRATION.md §7 "적용 회신 요청"`에 대한 응답.
> 전체본(A–H) 실제 Phaser 게임 통합 완료, **콘솔 에러 0**. 이슈 **#3은 마스터 실플레이·실기기 청취 승인 전까지 열어 둠**.

## 결과 한 줄
던지기포즈·표정·관중·장애물·메달3종·PERFECT/spark·토글·오디오10큐 **전부 적용**. 엔진/결정론/판정/세이브/밸런스 **불변**(렌더 전용). 적용 커밋 **`7d1c045`**, `content.render.athleteWorld=180`, `sushiWorld=156`.

## 회신 요청 항목 응답

**① 3선수 idle/aim/release + happy/sad, 발 위치/크기·상태 복귀**
- 세 선수(김밥·핫도그·마카롱) 모두 **발 피벗 `(256,480)` + feet `(260,1195)` + frame override(180)** 동일. aim/release·표정 전부 같은 등록(512², pivot 256,480).
- **표정은 전신 교체**(얼굴 오버레이·기존 몸 재사용 안 함). 명중→happy(800ms)/빗나감·장애물→sad(650ms)→idle.
- **상태 복귀 안정화:** 전환마다 `athleteGen++` 세대 토큰으로 이전 "idle 복귀" 예약을 무효화 → 연타·취소·라운드 전환에서 스테일 타이머가 포즈를 되돌리지 않음. 우선순위 release>aim>표정>idle 준수. focus는 미사용(aim이 이미 집중 포함, 지침대로 조준 팔을 face_focus 몸으로 교체하지 않음).
- 실기: 3선수 idle/aim/release/happy/sad 키 전부 확인, 발 위치 흔들림 없음.

**② 컵→초밥 줄 연결·오래된 타이머 덮어쓰기 — 철회안 반영**
- 손 경유(`gripAnchor`) 라우트 **철회 수용**. 고무줄은 **양쪽 발사대 컵 → 초밥 중앙** 유지. 손을 쥔 별도 선/끈 없음. 캐릭터 손은 연기(aim/release 포즈)만.
- 최대/좌/우 당김·취소·빠른 다음 입력에서 줄은 항상 실제 컵 앵커→실제 초밥 위치로 그려짐(물리 입력/당김 범위 불변).
- **최대 당김·극단 좌우에서의 손↔줄 접점 자연스러움은 마스터 실기기 육안 확인 예정**(합성 드래그는 약해 자동 캡처 대체).

**③ 관중 idle/cheer/boo·난간 가림·두 얼굴 겹침 없음·Reduce Motion**
- `bg_festival_day_clean`으로 교체 + 좌/우 관중(앵커 116·604,356, depth2) + **같은 clean 배경 복제를 `railClipPolygons` GeometryMask로 잘라 depth3** → 난간이 관중 몸 아래를 가림(난간 재드로 없음). 지침 예시 코드대로 배선.
- 이벤트: 명중/퍼펙트→cheer, 빗나감/장애물→boo, **반응마다 기존 트윈·복귀타이머 취소 + 정확 앵커 복원**, returnIdleMs 900, 동시 반응 1(토큰), 라운드 전환 리셋.
- **구 배경+신규 관중 혼합 금지** 준수: 관중 원화 미보유 빌드는 구 배경+관중 비표시 폴백.
- 실기 육안: 관중이 난간 뒤로 들어가고 두 얼굴 겹침 없음, cheer/boo 전환 확인. Reduce Motion에서 관중 정적.

**④ 장애물 2종 그림·충돌원, 은·동메달, PERFECT/spark/콤보**
- 장애물: 임시 갈색 원 **완전 제거**, `obstacle_01`(자주 양파)/`obstacle_02`(토마토) 스프라이트. **몸체 pivot을 `obstaclePos(o,t)`에 배치**, `visibleDiameterWorld 56` 기준 스케일, **충돌원 `o.r=28` 불변**. 변형 선택은 **초기 좌표+인덱스 해시(엔진 RNG 불소비)**. 잎은 장식(중심 재맞춤 안 함).
- 메달: 금/은/동 전부 이미지(3x를 128world). 고정 점수컷(금4200/은2600/동1200) 판정 불변.
- PERFECT: `fx_perfect` 정적 워드마크, scaleKeyframes 0.78→1.06→1, fadeStart360/dur520, **동시 1개**, 안전영역 클램프. spark: `fx_spark_01~03` 풀 **8개·420ms·spread68**(별 도형 대체, 프레임 누적생성 없음). 콤보 숫자는 기존 live Jua text 유지.
- 실기: 장애물 라운드(3·5)에 스프라이트 2개, 은/동/금 메달 종료화면 렌더, 퍼펙트 시 PERFECT 워드마크+관중 cheer+선수 happy 동시 확인.

**⑤ 토글 4상태·OGG/MP3·소리OFF·재개·폰 음량**
- 소리/진동 토글에 `icon_{sound,haptic}_{on,off}`. **48world viewport·실제 터치 zone ≥44 CSS px(아이콘은 히트 타깃 아님)**, 꺼짐=대각선(색 의존 없음), 접근성 라벨 유지.
- 오디오 10큐 OGG 우선(미지원 MP3) 자동 디코드, masterGain 0.9. 관중음은 **쿨다운 450ms·동시 1개**(`fireCrowd`), 퍼펙트=perfect+crowd_cheer, 일반 land 중첩 지양. 소리 OFF→재개 에러 0.
- **실제 폰 스피커 음량/반복 피로감은 마스터 실기기 청취 확인 예정**(헤드리스 검증은 음소거).

## 적용 메모 / 호스트측 발견
- 반입: 런타임 PNG38 + 오디오20(10큐). 대용량 리뷰 미디어(qa PNG·영상), WAV 원본, source 시트는 A001 선례대로 레포 미첨부. `motion.json`을 `MOTION`(타이밍·마스크 폴리곤), `audio.json.mixing`을 `AUDIO_MIX`로 SSOT 노출.
- **호스트 측 Phaser 이슈(참고):** `tweens.add({alpha:0, delay:…})`로 PERFECT 페이드를 걸자 **지연 구간 동안 오브젝트가 렌더되지 않음**(상태는 alpha=1·visible). `delayedCall`로 지연 없는 페이드를 시작하도록 우회. 에셋 문제 아님 — 호스트 연출 코드 수정으로 해결.
- Reduce Motion 전경로 정적 폴백(관중 정지·PERFECT 바운스 없이 페이드·spark ≤3 정적·선수 상태교체만). 엔진 불변.
- **검증:** tsc 0 / vitest 22(결정론 불변) / build OK(46 A002 에셋 번들) / 실기(Playwright, 에러 0).

## 남은 것 (이번 범위 밖)
- 마스터 **실플레이 + iPhone/Android 실기기 청취 승인** → 그 후 #3 종료.
- 선택 발주(score 팝업 배경·BGM·최종 로고)는 미요청 상태 유지.
