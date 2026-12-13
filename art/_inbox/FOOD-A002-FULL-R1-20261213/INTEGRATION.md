# 푸드 연결 위치 — FOOD-A002 전체 제작본

이 문서는 `e74f5c7`의 `src/game/art.ts`, `GameScene.ts`, `audio.ts`를 기준으로 한 반영 지침입니다. 게임 코드는 이번 납품 PR에서 변경하지 않았습니다.

## 1. 등록

- 기존 A001을 유지하고 이 폴더의 `assets.json.items`를 그 위에 병합합니다. A002-SAMPLE은 이 전체본에 같은 바이트로 포함되어 있습니다. 둘을 별개 레벨/종목으로 등록하지 않습니다.
- 이미지 URL은 PNG 기준입니다. PNG와 SVG는 같은 아이콘의 대안입니다. 양쪽을 동시에 그리지 않습니다.
- Vite의 동적 에셋 누락을 막으려면 `import.meta.glob('./assets/*.png', { eager:true, query:'?url', import:'default' })`로 이 폴더 전체를 명시적으로 묶거나 기존처럼 정적 `?url` import를 작성합니다. base URL만 문자열로 만들어 dist가 자동 포함되리라 가정하지 않습니다.
- 기존 함수 `setAthletePose`는 `char_${id}_${pose}` 텍스처 키와 `char_${id}_throw_${pose}` 메타 키를 사용합니다. 새 핫도그·마카롱도 이 규칙으로 연결합니다.

| 기존 씬 텍스처 키 | 이 폴더 파일 / 메타 키 |
|---|---|
| char_gimbap_aim / release | char_gimbap_throw_aim / release |
| char_hotdog_aim / release | char_hotdog_throw_aim / release |
| char_macaron_aim / release | char_macaron_throw_aim / release |
| char_*_face_focus / happy / sad | 같은 이름 파일·메타 |
| medal_gold / silver / bronze | 같은 등급의 `_3x` PNG + `_3x` 메타를 한 쌍으로 사용 |
| obstacle_01 / obstacle_02 | 같은 이름 |
| crowd_left_* / crowd_right_* | 같은 이름, 상태 idle/cheer/boo |
| fx_perfect / fx_spark_01~03 | 같은 이름 |
| icon_sound_on/off / icon_haptic_on/off | 같은 이름 PNG 또는 SVG |
| bg | bg_festival_day_clean (관중 레이어와 함께 교체) |

`medal_*`128px와 `_3x`384px는 해상도 대안입니다. 각각 같은128world 프레임으로 표시합니다. 384px 원본을384world로 키우지 않습니다. PNG 프레임 메타와 실제 텍스처를 일치시킵니다.

## 2. 선수: 기존 위치·크기 그대로

`placeArt(img, artKey, 260,1195,[aw,aw])`, `aw=content.render.athleteWorld`를 그대로 사용합니다. 현재 aw180은 샘플 값이며64world 원본 등록식으로 되돌리거나 다른 기종에서 임의 축소하지 않습니다. origin=(256/512,480/512). alpha bbox로 재맞춤하지 않습니다.

표정 파일은 **전신 교체**입니다. 기존 얼굴이 구워져 있으므로 얼굴 오버레이로 얹으면 눈과 입이 겹칩니다. `faceMode=whole_body_swap_not_overlay`를 따릅니다. 몸과 표정 둘을 동시에 그리지 않습니다. 우선순위/복귀 시간은 `motion.json.athlete`입니다.

- 조준 중에는 throw_aim, 발사 뒤150ms는 throw_release. 이 동안 face_focus 전신으로 바꿔 팔을 원래대로 되돌리지 않습니다.
- 명중 뒤 happy800ms, 실패/장애물 뒤 sad650ms 후 idle. 다음 입력·장전·라운드·캐릭터 선택이 시작되면 남은 표정 타이머를 취소합니다.
- 복귀 콜백은 generation token으로 이전 상태인지 검사합니다. 뒤늦게 실행된 콜백이 새 aim을 idle로 덮어쓰지 않게 합니다.
- focus는 준비/입력 시작의 선택 연출입니다. 정상 조준 포즈 자체에도 집중 표정이 있으므로 강제로 끼워 넣지 않습니다.

### 손·고무줄 방향 회신

**현재 컵 두 곳 → 초밥 중앙 연결을 유지합니다.** 고정 전신 포즈의 손은 던지기 반응을 보여줍니다. 기존 제안의 `leftCup→gripAnchor→sushiCenter` 경유 방식은 철회합니다. 최대260world 당김과 좌·우 입력에서 고정된 손 앵커를 끼우면 줄이 부자연스럽게 꺾입니다. 이번에는 팔 리그나 초밥을 쥔 손을 필수로 추가하지 않습니다.

검수할 것은 손이 실제로 줄을 쥔다고 표시하는 별도 선/끈이 없는지, 두 줄이 실제 컵 앵커에서 시작해 실제 초밥 위치로 가는지입니다. 물리 입력/당김 범위는 바꾸지 않습니다.

## 3. 장애물: 임시 갈색 원 교체

`GameScene.ts`의 `for (const o of this.round.obstacles)`에서 원 도형을 **함께 남기지 말고** 이미지로 교체합니다. `obstaclePos(o,t)`를 그대로 위치에 씁니다. ID별 모양 선택은 고정된 순서/해시로 하며 엔진 RNG를 소비하지 않습니다. 프레임이 아닌 **몸체 pivot**이 좌표에 옵니다. `assets.json`의 bodyDiameterWorld56, frameWorld, pivotPx를 같이 사용합니다. 잎은 장식이며 전체 alpha 중심으로 재맞추지 않습니다. 실제 충돌 원은 기존 o.r28입니다.

## 4. 관중 + 깨끗한 배경은 한 묶음

원래 배경에는 얼굴이 포함되어 있습니다. 새 관중을 원래 배경 위에 얹지 않습니다. 아래 셋을 같은 변경으로 적용합니다.

1. bg 텍스처를 `bg_festival_day_clean`으로 교체(1080×1920 → world720×1280).
2. 좌·우 관중을 각 anchorWorld에 하나씩 등록(depth2).
3. **같은 clean 배경 텍스처의 복제**를 depth3에 두고 `motion.json.crowd.railClipPolygons` 두 다각형으로 GeometryMask합니다. 그러면 난간이 관중 몸 아래를 가립니다. 새 난간을 다시 그릴 필요가 없습니다. 기준은 world 좌표입니다.

```js
const railShape = scene.make.graphics({ x: 0, y: 0 }, false);
railShape.fillStyle(0xffffff);
for (const points of motion.crowd.railClipPolygons) {
  railShape.fillPoints(points.map(([x,y]) => ({ x,y })), true);
}
// full clean background image, origin0,0, size720x1280, same position as base
railForeground.setDepth(3).setMask(railShape.createGeometryMask());
```

관중 6컷은 좌우 각각3상태입니다. 새 이벤트 때 기존 트윈/복귀 타이머를 취소하고 정확한 앵커를 복구합니다. 환호/야유는 모션·동명 소리를 함께 시작하고900ms 후 idle. 애니메이션 수치는 motion.json, 오디오 동시 재생 제한은 audio.json입니다. Reduce Motion에서는 상태 교체만 합니다.

관중을 아직 배선하지 못한 빌드라면 **원래 배경 + 새 관중 비표시**로 유지합니다. 깨끗한 배경만 먼저 적용해 관중을 전부 없애거나, 원래 얼굴과 새 얼굴을 겹치지 않습니다.

## 5. FX·메달·토글

- 메달은 기존 고정 점수컷을 사용합니다. 금/은/동 아트 교체로 판정 수치를 바꾸지 않습니다.
- fx_perfect는 정적 장식 워드마크입니다. 글자는 Jua를 path로 바꿨으므로 런타임 폰트 누락으로 깨지지 않습니다. 동적 점수/콤보 숫자는 기존 live Jua text를 유지합니다. motion.json의 표시 크기/제한 범위/Reduce Motion을 따릅니다.
- spark3종은 기존 별 도형 파티클을 대체합니다. 풀8개,420ms 기준. 새 프레임마다 스프라이트를 누적 생성하지 않습니다.
- 토글은64px 원본/32viewBox입니다.48world 아이콘 viewport 안에 균등 표시하고 실제 터치 버튼은44 CSS px 이상 확보합니다. 소리/진동 상태와 접근성 라벨은 기존 설정을 유지합니다. 꺼짐은 대각선이 있어 색 없이도 구분됩니다.

## 6. 오디오 배선

`audio.json.cues`의 id는 기존 `FeedbackBus.fire` 키입니다. `fileBase`는 파일명입니다. 총10큐이며 OGG/MP3는20파일입니다. WAV는 제작 원본입니다.

| id | 파일 | 이벤트 |
|---|---|---|
| stretch | sfx_stretch | 당김 시작1회, 매 pointermove 반복 금지 |
| launch | sfx_launch | 기존0.65게인 유지, 새 파일 아님 |
| land | sfx_land | 일반 안착 |
| perfect | sfx_perfect | 퍼펙트, 일반 land와 최대음량 중복 금지 |
| miss | sfx_miss | 미스 |
| obstacle | sfx_obstacle | 충돌 |
| select | sfx_select | 선택/탭 |
| finish | sfx_finish | 최종 종료1회 |
| crowd_cheer | crowd_cheer | 명중/퍼펙트 관중 환호 |
| crowd_boo | crowd_boo | 미스/충돌 관중 아쉬움 |

`art.ts AUDIO`에 모든큐의 OGG/MP3 URL을 넣습니다. `content.audio.cues`에 sampleGain을 병합하고 기존 fallback freq/dur/haptic 필드는 지우지 않습니다. crowd_*도 큐 항목을 추가해 믹스 게인을 한 곳에서 관리합니다. 군중음은 인간 녹음이 아니라 직접 만든 음식 캐릭터풍 합성 목소리+박수입니다. 최대 동시1,450ms 재발동 제한으로 겹침을 막습니다.

브라우저 user gesture unlock/소리 OFF/미지원 MP3 fallback/디코드 실패의 기존 합성 fallback을 유지합니다. 아직 디코드되기 전 소리가 없다고 엔진 진행을 기다리게 하지 않습니다.

## 7. 적용 회신 요청

적용commit과 함께 다음 원본 캡처/영상으로 회신해 주세요. 전체 발주 #3은 적용 검수까지 열어 둡니다.

- 3선수 idle/aim/release 및 happy/sad, 발 위치/크기와 상태 복귀.
- 최대/좌/우 당김, 취소, 빠른 다음 입력에서 컵→초밥 줄 연결/오래된 타이머 덮어쓰기 없음.
- 관중 idle/cheer/boo, 난간 가림, 두 얼굴 겹침 없음. Reduce Motion.
- 장애물2종의 그림과 충돌원, 은·동메달, PERFECT/spark/콤보.
- 토글4상태, OGG/MP3·소리OFF·재개, 실제 폰 스피커 음량/반복 피로감.

이번은 제작본/등록 검수입니다. 푸드 GameScene 전체 통합, 실제 라운드 플레이와 iPhone/Android 청취 승인을 대신하지 않습니다.
