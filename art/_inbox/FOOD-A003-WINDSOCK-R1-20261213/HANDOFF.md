# FOOD-A003 — 바람자루 깃대

발주: `docs/design/asset-brief-r3-wind.md` (확정 컨셉: 윈드삭). 사용자 「푸드 요청 확인해서 진행」에 따라 제작·전달합니다. A002 전체본을 다시 만드는 작업이 아닙니다.

## 포함과 읽는 순서

**물체1종 × 약/보통/강3상태 × 좌/우2방향 = PNG6개.** 원화는 오른쪽3상태를 한 번 생성했고, 왼쪽은 정확한 수평 반전입니다. 정지 컷으로 충분하다는 발주 기준에 맞췄으며 추가 루프나 새 사운드는 만들지 않았습니다.

1. `assets.json`:6파일·384²프레임·피벗·128world 표시 크기·sha256.
2. `layout.json`:HUD 위치·방향 규약·라벨 배치·세기 연결.
3. `wind-display.mjs`:실제 호스트 tiers를 받는 선택/배치 참고 함수.
4. `qa/windsocks-overview.png`, `windsocks-at393.png`, `game-strong-right.png`, `game-weak-left.png`:큰 비교/실제 표시 크기/현재 게임 위 조립 검수.

## 방향·세기

**자루 끝이 가리키는 방향 = 초밥이 밀리는 방향.** 양수→right, 음수→left. 기상학의 「불어오는 곳」과 반대로 읽지 않습니다. 무풍0이면 물체·라벨·라벨 바탕을 모두 숨깁니다.

- 약:자루 중심선 약55.7° 아래로 처짐.
- 보통:약24.5° 비스듬히 뻗음.
- 강:약0.17°로 수평.

같은 깃대 높이/두께·밑동 위치·팔레트를 사용합니다. 세기에 따라 **물체 전체를 확대/축소하지 않습니다**. 기존 `tier.scale`0.8/1.05/1.3은 이 그림에 곱하지 않습니다. 자루 각도·부풂으로 구분합니다. 글자/숫자/막대는 원화에 없습니다.

세기 선택은 최신 `content.render.windDisplay.tiers`를 읽습니다. 현재 기준은 abs≤270=weak,≤330=mid,초과=strong이고 예시240/300/360입니다. 숫자를 새 밸런스로 덮어쓰지 않습니다. 순서3단계가 바뀌면 연결표도 함께 검토합니다. `wind-display.mjs`는경계270/271/330/331·좌향·무풍을 확인했습니다.

## 크기·피벗 — 중요

**모든 파일384×384 RGBA8 @3x → 프레임128×128world.** 깃대 가시 높이는 약100world입니다.393px/720world 화면에서는 프레임 약69.9px, 깃대 약54.6px입니다. αbbox별로 그림을 다시 맞추지 않습니다.

|방향|PNG 피벗(px)|Phaser origin|밑동 위치(world)|
|---|---|---|---|
|right|96,348|0.25,0.90625|596,284|
|left|288,348|0.75,0.90625|596,284|

**왼쪽 파일은 이미 반전했습니다. `setFlipX(false)`로 두세요.** 같은96피벗을 두 방향에 쓰거나 왼쪽 PNG에 flipX를 한 번 더 주면 방향/깃대 위치가 틀어집니다. 제시한 helper가 원점·크기·위치·flip을 한 번에 설정합니다. 그림을 통째로 회전해 세기를 만들면 깃대도 누우므로 사용하지 않습니다.

기본 그림 뎁스70(기존D.wind). 프레임 오른쪽 범위는 x564..692, 왼쪽은500..628, 위168..296입니다. 위쪽 투명 여백 때문에 실제 먹은약184world부터 시작해 HUD바닥172보다 아래입니다. 모든 방향에서 HUD·게임 영역 안에 들어갑니다.

## 화면 배치 제안

기존 y190의 큰 칩+삼각형을 지우고 바람자루를 위 위치에 놓습니다. 승인 축제 팔레트/재질을 유지했습니다. 그림과 겹치지 않게 라이브 라벨을 왼쪽 아래에 병기하는 안을 조립 검수했습니다.

- 라벨 중심456,266 / origin0.5,0.5 / 기존Jua24world / 실제tier.label.
- 선택한 작은 크림 바탕은 x392,y250,w128,h32,r16. 기존 큰 바람 칩·삼각형을 함께 남기지 않습니다.
- 이 라벨은 아트에 박혀 있지 않습니다. 라벨 생략 여부는 적용 화면에서 판단할 수 있고, 방향/세기는 원화만으로도 구분됩니다.

라벨은 기존 HUD 라운드/점수 또는×N배지를 가리지 않습니다. 참고 캡처는 **현재 GameScene 위에 새 렌더만 시험한 조립 검수**이며, 푸드가 A003을 정식 통합한 화면으로 보고하지 않습니다.

## 실제 코드 연결

현재 기준commit`f8a7db3`, `src/game/GameScene.ts applyWindDisplay()` 교체 대상입니다. `art.ts`에서6PNG를 정적`?url`import 또는Vite eager glob으로 묶고, `preload()`에같은ID로등록합니다. URL 문자열만 만들어 빌드 포함을 기대하지 않습니다.

```js
// Scene initialization: one Image, hidden until the round has wind.
const choice = chooseWindsock(this.round.wind, this.content.render.windDisplay.tiers);
placeWindsock(this.windImage, choice, A003_SPEC);
this.gfxWind.clear(); // remove previous chip and triangle
this.windLabel.setVisible(!!choice);
if (choice) {
  this.windLabel.setText(choice.label).setOrigin(0.5).setPosition(456,266);
  // Optional small label backing only, from layout.json; no direction triangle.
}
```

- `showCharacterSelect`/종료/메뉴 등 `setGameVisible(false)`에서 **새 windImage도** 숨깁니다. 다음 무풍 라운드에 직전 강풍 그림이 남지 않게 합니다.
- 정지 컷이므로 트윈/타이머/프레임루프/새 RNG는 필요 없습니다. Reduce Motion도 같은 정지 그림입니다. 라운드당1회 선택하며 매tick마다 새 Image를 만들지 않습니다.
- 기존라운드 바람, 힘, 방향, seed/RNG, 접시 이동, 판정, 세이브는 수정하지 않습니다.

## 검수·출처·승격

6PNG의RGBA8/투명 테두리/384²/해시/밑동, 좌우 픽셀 정확 반전, 자루 각도 차이를 확인했습니다. 실제 현재GameScene+Phaser WebGL에6상태와무풍을 얹어128world공통 크기·좌우피벗·경계값·게임데이터 불변을 확인했습니다. 이미지 생성1회, AI생성 여부는 provenance.json에 명시했습니다. source/qa/preview는 런타임으로 승격하지 않습니다.

호스트 전체 통합과 실제iPhone/Android 시인성·체감 방향 확인은 아직입니다. 수령/적용을 구분해 **적용commit,±240/±300/±360·무풍 전환, 좌우 전환의 밑동 고정, 메뉴에서 숨김, 작은 화면·Reduce Motion 캡처**로 회신해 주세요.

별도 A002:통합 보고7d1c045는 접수했습니다. 장애물은 이후 마스터 지시로 현라운드0개인 상태를 유지합니다. A003 때문에 다시 활성화하지 않습니다. #3은 실플레이·실기기 청취 승인 전까지 열어 둡니다.
