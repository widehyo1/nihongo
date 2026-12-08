# 구현 계획

[02 설계 문서](02-nihongo-long-text-app-design.md) §8의 제안값을 모두 채택하고(2026-12-08) 구현 순서를 정한다.

## 1. 결정 사항

| # | 항목 | 결정 |
|---|---|---|
| 1 | 실행 형태 | 로컬 웹앱. Node 서버가 디렉터리를 읽고, 브라우저가 화면을 그린다. `npm start` 한 번으로 실행하고 `http://127.0.0.1:<port>`에서 연다 |
| 2 | 기본 입력 방식 | B. IME를 끄고 친 로마자를 앱이 가나로 바꾼다. A(IME 확정 비교)는 M6에서 붙인다 |
| 3 | 읽기 자동 생성 | kuromoji(npm `kuromoji` 0.1.2, IPADIC). 서버와 같은 런타임에서 돌아서 Python이 필요 없다. 2022년 이후 갱신이 없으므로 `ReadingProvider` 인터페이스 뒤에 두어 SudachiPy로 바꿀 수 있게 한다 |
| 4 | 글 디렉터리 | 저장소 밖. 기본값 `~/nihongo-texts`, 설정 파일에서 바꾼다 |
| 5 | 자유 연습 결과 표시 | 글이 끝날 때만 보여 준다. 쪽마다 보여 주는 것은 설정으로 둔다 |

## 2. 기술 구성

| 영역 | 선택 | 이유 |
|---|---|---|
| 런타임 | Node 24 LTS (nvm, `.nvmrc`) | 사용자 환경 규칙(nvm)에 맞춘다 |
| 언어 | TypeScript | 서버와 브라우저가 판정 코드를 함께 쓴다 |
| 서버 | Hono + `@hono/node-server` | 작은 JSON API와 정적 파일 제공만 한다 |
| 화면 | Vite + 바닐라 TS(DOM 직접 조작) | 화면이 둘(목록, 연습)뿐이라 프레임워크가 필요 없다. 키 입력마다 바뀌는 부분만 다시 그린다 |
| 테스트 | Vitest (단위), Playwright (끝에서 끝 스모크, M4 이후) | |
| 로마자 변환 | 직접 구현 | 기존 라이브러리(wanakana)는 "입력 중 접두사가 목표 가나의 어떤 표기와 맞는가"를 알려 주지 않는다 |

설치한 버전은 `package-lock.json`에 고정한다. 계획 시점의 최신 버전은 vite 8.4, typescript 7.0, vitest 5.1, hono 4.13이다.

## 3. 디렉터리 구조

```
nihongo/
  package.json  .nvmrc  tsconfig.json  vite.config.ts
  src/
    core/            브라우저·서버 공용 순수 함수 (DOM, fs 없음)
      text.ts          Segment/Line 타입, 루비 파싱, 정규화
      kana.ts          가타카나→히라가나, 가나 판별
      romaji.ts        로마자 → 가나 변환기 (상태 기계)
      judge.ts         위치별 판정, 줄 집계
      metrics.ts       정확도, 타/분, 字/분, 최소 타수
      session.ts       타이머, 줄·쪽 넘김, 모드, 끝 처리 (시간은 주입)
      kinsoku.ts       금칙 규칙
    server/
      main.ts          Hono 앱, 정적 파일, API
      config.ts        설정 파일 읽기, 기본값
      library.ts       texts_dir 훑기, 인코딩 판별, 메타 정보
      reading.ts       ReadingProvider: 읽기 파일 > 루비 > kuromoji, 캐시
      store.ts         results.jsonl, progress.json
    web/
      index.html  main.ts  style.css
      list.ts          글 목록 화면
      practice.ts      연습 화면 (렌더링, 키 입력 연결)
      layout.ts        글자 폭 측정(canvas) + 줄 나누기 + 쪽 나누기
      result.ts        결과 화면
  tests/
    core/*.test.ts   fixtures/ (작은 샘플 txt, 저작권 없는 자작 문장)
    e2e/*.spec.ts
  docs/  tools/
```

## 4. 설정과 자료 위치

- 설정 파일은 `~/.config/nihongo/config.json`이다. 없으면 기본값으로 만든다.

```json
{ "textsDir": "~/nihongo-texts", "dataDir": "~/.local/share/nihongo", "port": 4649,
  "inputMode": "romaji", "linesPerPage": 5, "gaugeMaxKpm": 800, "testSeconds": 300,
  "enterOnly": true, "autoAdvance": false, "resultPerPage": false,
  "punctMap": { "ー": "-", "、": ",", "。": ".", "「": "[", "」": "]" } }
```

- `dataDir` 아래에 다음을 둔다.
  - `readings/<text_sha1>.json`: 자동 생성한 읽기와 사용자가 고친 읽기
  - `results.jsonl`
  - `progress.json`
- 서버는 `127.0.0.1`에만 바인딩한다. `textsDir` 밖의 경로는 API로 읽을 수 없게 막는다(`..`, 심볼릭 링크로 밖을 가리키는 경우 포함).

## 5. 핵심 자료형

```ts
// 표시 단위. 루비가 있는 한자 덩어리 하나, 또는 가나·기호 한 글자.
type Segment = { surface: string; reading: string; ruby: boolean };
type Line = { segments: Segment[] };            // 원문의 한 줄(문단). 화면 줄 나누기 전
type Target = { units: string[]; segOf: number[] };
// 모드 B: units = 줄 전체 읽기를 가나 한 글자씩 나눈 것(요음은 별도 글자). segOf = 각 단위가 속한 Segment 번호
// 모드 A: units = surface 글자들

type UnitState = 0 | 1 | 2;                     // 미입력/조합 중, 맞음, 틀림 (원본 01 §5.3)
type LineTally = { correctUnits: number; typedUnits: number; correctStrokes: number };
```

### 5.1 로마자 변환기 (`romaji.ts`)

원본은 "친 글자와 원문 글자를 각각 자모 키 열로 나눠 비교"했다. 같은 구조로 만든다. 입력한 로마자를 표준 IME 규칙으로 가나 열로 바꾸고, 그 가나 열을 목표 가나와 위치별로 비교한다.

- 출력은 `{ committed: string[]; pending: string }`이다. 예: `kanj` → `["か","ん"]` + `"j"`.
- 지원 규칙:
  - 헵번식과 훈령식을 모두 받는다.
  - `nn`/`n'`/자음 앞의 `n`은 `ん`이다.
  - 자음을 겹치면 `っ`이다.
  - `x`/`l` 접두사는 작은 글자다.
  - `ー` `、` `。` `「」`는 `punctMap`을 따른다.
- `n`은 다음 키가 올 때까지 결정을 미룬다. 줄을 넘길 때 남아 있는 `n`은 `ん`으로 확정한다.
- 조합 중 판정: `pending`이 목표 위치 가나(요음이면 두 글자)의 로마자 표기 중 하나의 접두사이면 상태 0, 아니면 2로 표시한다(원본의 부분 점수에 해당).

### 5.2 판정과 지표 (`judge.ts`, `metrics.ts`)

원본 공식(01 §5.5)을 옮긴다.

```
judgeLine(target.units, typed) → { states: UnitState[], tally: LineTally }
accuracy = (line.correctUnits + done.correctUnits) / (line.typedUnits + done.typedUnits) × 100
kpm      = (line.correctStrokes + done.correctStrokes) × 60000 / elapsedMs
cpm      = 맞은 Segment의 surface 글자 수 합 × 60000 / elapsedMs
```

- `correctStrokes`는 맞은 가나 하나마다 `minStrokes(가나, 다음 가나)`를 더한 값이다. 가장 짧은 로마자 표기의 길이이고, 예는 다음과 같다.
  - `か`=2, `し`=2(`si`), `ちゃ`=3(`cya`), `っ`=1
  - `ん`은 다음 가나가 모음·や행·な행이면 2, 아니면 1
- Segment 색은 그 Segment에 속한 단위가 모두 1이면 맞음, 하나라도 2면 틀림, 나머지는 진행 중으로 칠한다.

### 5.3 세션 (`session.ts`)

- 순수 상태 기계다. `dispatch(state, event, nowMs) → state` 형태다.
- 이벤트: `key(ch)`, `backspace`, `enter`, `tick`, `abort`
- 규칙(원본 01 §5.2~5.6):
  - 첫 `key`에서 `startedAt`을 정한다.
  - 줄 길이를 채운 뒤 `enter`를 누르면 줄을 넘기고 집계를 누적한다.
  - `linesPerPage`줄을 마치면 쪽을 넘긴다.
  - 마지막 줄을 마치면 끝난다.
  - 검정 모드는 `testSeconds`가 지나도 끝난다.
- 시간은 인자로 받아서 테스트에서 시계를 고정할 수 있게 한다.

## 6. API

| 메서드 · 경로 | 응답 |
|---|---|
| `GET /api/texts` | `[{ id, title, group, chars, error?, best?, lastLine? }]` (id = texts_dir 기준 상대 경로) |
| `GET /api/texts/:id` | `{ id, title, sha1, lines: Line[] }`. 읽기까지 채운 것이고, 처음 호출할 때 kuromoji로 만들어 캐시한다 |
| `PUT /api/texts/:id/reading` | 줄·Segment 단위로 고친 읽기를 저장한다 |
| `POST /api/results` | 결과 한 건을 `results.jsonl`에 덧붙이고 `progress.json`을 갱신한다 |
| `GET /api/config` | 화면에 필요한 설정값 |

## 7. 마일스톤

각 단계는 끝 조건을 통과해야 다음으로 넘어간다. `core`는 테스트를 먼저 쓴다(red → green).

| # | 내용 | 끝 조건 |
|---|---|---|
| M0 | 뼈대: `package.json`, `.nvmrc`(24), TS 설정, Vite 개발 서버와 Hono를 함께 띄우는 `npm run dev`, `npm test`, `npm start` | `npm test`가 빈 테스트로 통과하고, `npm run dev`에서 빈 화면과 `/api/config` 응답이 나온다 |
| M1 | `core`: `text`(루비 파싱·정규화), `kana`, `romaji`, `judge`, `metrics` | 아래 §8의 테스트 케이스가 모두 통과한다 |
| M2 | 서버: `config`, `library`(UTF-8, BOM, Shift_JIS 대체, `# 제목`, 하위 폴더 묶음), `reading`(읽기 파일 > 루비 > kuromoji, 캐시), API의 읽기 부분 | fixtures 디렉터리로 `GET /api/texts`와 `GET /api/texts/:id`를 테스트한다. 루비 있는 글은 루비 읽기를 쓰고, 루비 없는 한자는 kuromoji 읽기가 채워진다. 경로 탈출 요청은 400을 돌려준다 |
| M3 | `web/layout`: canvas `measureText`로 글자 폭을 재서 줄을 나누고, 금칙(`kinsoku`)과 쪽 나누기를 한다. 루비 Segment는 쪼개지 않는다 | 단위 테스트에서 폭 측정 함수를 가짜로 주입해 줄 나누기, 금칙, 쪽 수를 확인한다 |
| M4 | 연습 화면(모드 B): 원문·입력 쌍 5줄, 루비 표시, 상태 색, 조합 중 로마자 표시, 정확도·타/분 게이지, 쪽 표시, 경과 시간, Esc로 돌아가기. 로마자 모드에서 `compositionstart`가 오면 "IME를 끄세요" 안내를 띄운다 | Playwright로 fixture 글 한 쪽을 키 입력으로 끝까지 친다. 틀린 키 1개를 넣으면 정확도가 기대값(§8 공식으로 계산한 값)과 맞는다 |
| M5 | 결과 화면, `POST /api/results`, `progress.json`(이어 치기), 목록 화면(글자 수, 쪽 수, 최고 기록, 마지막 위치) | 한 글을 끝내면 `results.jsonl`에 한 줄이 생기고, 목록의 최고 기록과 이어 치기 위치가 바뀐다 |
| M6 | 모드 A(IME 확정 비교): `compositionend`의 확정 글자를 surface와 비교한다. 조합 중에는 판정하지 않는다 | 단위: 확정 문자열 판정. e2e: `insertText`로 확정 입력을 흉내 내서 한 줄을 친다 |
| M7 | 타자 검정 5분 모드(시간이 줄어들고, 끝나면 바로 결과), 설정 화면(§4 항목) | 시계를 고정한 세션 테스트에서 300000ms가 지나면 끝나고, 화면에 감소하는 타이머가 보인다 |
| M8 | 읽기 고치기 UI: 연습 화면에서 Segment를 클릭해 읽기를 고치고 `PUT`으로 저장한다 | 고친 읽기가 다시 열었을 때 반영되고, 판정 목표가 바뀐다 |

예상 규모(개인 작업 기준): M0~M2 1차, M3~M5 2차, M6~M8 3차로 나누어 진행한다. 1차가 끝나면 API로 실제 글을 확인할 수 있고, 2차가 끝나면 연습을 할 수 있다.

## 8. 핵심 테스트 케이스 (M1)

| 모듈 | 입력 | 기대 |
|---|---|---|
| text | `｜吾輩＜わがはい＞は猫である` (`<>`, `《》`도 같음) | Segment: `吾輩/わがはい/ruby`, `は`, `猫`(읽기 없음 → 서버에서 채움), … |
| text | 앞에 전각 공백이 있는 줄, 빈 줄 | 공백은 지워지고, 빈 줄은 Line이 되지 않는다 |
| romaji | `shi` `si` `ci` | 모두 `し` |
| romaji | `kanji` | `かんじ` (`n` 뒤에 자음이 와서 `ん`으로 확정) |
| romaji | `kanni` / `kani` / `kannni` | `かんい` / `かに` / `かんに` (`nn`이 먼저 `ん`으로 확정된다). **표준 IME 동작과 같은지 확인하는 케이스** |
| romaji | `kitte` | `きって` |
| romaji | 목표 `しゃ`에 pending `sh` | 상태 0 (접두사) |
| romaji | 목표 `か`에 pending `t` | 상태 2 |
| judge | 목표 `ねこ`, 입력 `ねご` | states `[1,2]`, correctUnits 1, typedUnits 2 |
| judge | 한 글자를 빠뜨림: 목표 `abc`, 입력 `ac` | `[1,2]`. 다시 맞추지 않는다(원본과 같음) |
| metrics | correctStrokes 300, 경과 60000ms | 300타/분 |
| metrics | typedUnits 0 | 정확도 0, 0으로 나누기 없음 |
| session | 시계 고정, 첫 키를 t=5000에 누르고 t=65000에 확인 | 경과 60000ms. 화면을 연 뒤의 대기 시간은 빠진다 |
| session | 5줄 완료 후 `enter` | 쪽 +1, 줄 번호 0 |

`n` 처리 케이스는 IME마다 다를 수 있으므로, macOS 일본어 입력기에서 실제로 쳐 보고 기대값을 확정한다.

## 9. 위험 요소와 대응

| 위험 | 대응 |
|---|---|
| kuromoji 읽기 오류(고유명사, 숫자, 문맥에 따른 읽기) | 루비가 있으면 루비를 먼저 쓴다. M8에서 고치기 UI를 둔다. 오류가 많으면 Sudachi로 바꾼다(`ReadingProvider`) |
| 브라우저가 IME 켜짐 상태를 알려 주지 않음 | `compositionstart`를 감지해서 안내한다. 입력 칸 `ime-mode`/`inputmode` 힌트는 보조로만 쓴다 |
| 원문의 숫자·영문·기호를 어떻게 칠지 | 반각 영숫자는 그대로 친다. 전각 영숫자는 반각으로 정규화해서 비교한다. 지원하지 않는 기호는 목표에서 빼고 표시만 한다(`skip` 단위) |
| 긴 글에서 다시 그리기가 느림 | 현재 줄만 다시 그린다. 쪽 단위로만 DOM을 만든다 |

## 10. 진행 상황

| 날짜 | 단계 | 결과 |
|---|---|---|
| 2026-12-08 | M0 | `npm run dev`(Vite + Hono 미들웨어), `npm start`(빌드 후 127.0.0.1:4649), `npm test`, `npm run typecheck` 동작 확인 |
| 2026-12-08 | M1 | `src/core/{kana,text,romaji,judge,metrics,session}.ts`, 테스트 45개 통과. `n` 처리 기대값은 MS-IME 기준(`kanni`→`かんい`)으로 넣었다. macOS 입력기로는 아직 확인하지 않았다 |
| 2026-12-08 | M2 | `src/server/{library,reading,app}.ts`. `GET /api/texts`, `GET /api/texts/:id`(읽기를 채워 `dataDir/readings/<sha1>.json`에 캐시). 인코딩 판별 순서는 BOM → UTF-8 → Shift_JIS. 경로 탈출과 밖을 가리키는 링크는 400을 돌려준다. 테스트 62개 통과. kuromoji의 한계로 숫자 한자는 글자마다 따로 읽는다(`八日`→`はち/にち`). M8의 읽기 고치기로 보완한다 |
| 2026-12-08 | M3 | `src/core/kinsoku.ts`, `src/web/layout.ts`(`wrapLine`, `layoutLines`, `canvasMeasure`). 줄 머리 금지 문자는 앞줄에 붙이고(폭 초과 허용), 줄 끝의 여는 괄호는 다음 줄로 넘긴다. 루비 Segment는 쪼개지 않고 폭은 max(본문, 루비 × 0.5)로 잰다. 테스트 71개 통과. `canvasMeasure`는 DOM이 필요해 M4 e2e에서 확인한다 |
| 2026-12-08 | M4 | `src/web/{main,list,practice,result,api,dom}.ts`, `style.css`. 해시 라우터(`#/`, `#/practice/<id>?mode=free\|test`), 원문·입력 쌍 5줄, 루비, 상태 색, 조합 중 로마자(맞음/틀림), 정확도·타/분 게이지, 쪽, 타이머, Esc. 입력 줄 글꼴은 원문의 0.8배이고, 읽기가 입력 줄에 들어가도록 줄 나누기의 rubyScale도 0.8로 둔다. Playwright e2e 3개 통과(`npm run test:e2e`, 테스트 설정 `tests/e2e/config.json`). 목록은 최소판이다(M5에서 보강) |
| 2026-12-08 | M5 | `src/core/summary.ts`(字/분, 오타 집계), `src/server/store.ts`(`results.jsonl`), `POST /api/results`, 목록 요약(최고 타/분·정확도, 횟수, 이어 치기), 결과 화면(최고 기록 갱신, 자주 틀린 글자 10개, 저장 상태, R 다시). Esc로 그만두면 결과를 보여 주고 저장한다. **계획과 다른 점**: ① `progress.json`을 따로 두지 않고 글별 마지막 기록의 `next_line`에서 이어 칠 위치를 구한다. ② 긴 문단 중간에서 그만둔 위치를 잃지 않도록 `next_seg`(문단 안의 Segment 번호)를 더했다. ③ 목록의 쪽 수는 화면 폭에 따라 달라지므로 줄 수(行)로 대신 보여 준다. 단위 테스트 81개, e2e 6개 통과. R(다시)은 e2e로 확인하지 않았다 |
| 2026-12-08 | M6 | `buildTargetIme`(표시 글자를 단위로, 공백 제외, 전각 영숫자는 NFKC로 정규화, 키 수는 Segment 읽기의 최소 타수를 글자에 나눠 줌), 세션 `commit` 이벤트(`inputMode: "ime"`에서만 받고, 조합 중 문자열은 판정하지 않음). 화면은 현재 입력 줄 안에 실제 `<input>`을 두고 조합 표시를 브라우저에 맡긴다. `compositionend`나 조합이 아닌 `input`에서 확정 글자를 넘긴다. 목록에 입력 방식 선택(브라우저 localStorage 저장)을 두고, URL `&input=ime\|romaji`로도 바꿀 수 있다. 단위 테스트 88개, e2e 10개 통과. **e2e의 조합 이벤트는 흉내 낸 것이다. macOS 실제 일본어 입력기로는 확인하지 않았다** |
| 2026-12-08 | M7 | 세션 옵션 `enterOnly`(false면 줄을 채운 뒤 Space로도 넘김, 원본 동작), `autoAdvance`, 일시 정지(`pause`/`resume`, 멈춘 시간은 경과에서 뺌). 시간 종료나 중단으로 끝날 때 치던 줄의 입력도 집계에 넣는다(완료 줄 수에는 넣지 않음). `PUT /api/config`(검증 후 설정 파일에 저장, 바로 반영. dataDir·port는 바꿀 수 없음), 설정 화면 `#/settings`, 자유 연습에서 쪽마다 결과 보기(보는 동안 정지, 닫는 키는 입력으로 쓰지 않음), 검정 배지·감소 타이머. e2e는 Playwright 가짜 시계로 5분 종료와 정지를 확인한다. 단위 테스트 97개, e2e 13개 통과. e2e 설정 복사본과 기록은 `.e2e-run/`에 둔다(`test-results/`는 Playwright가 실행 시작 때 비운다) |
| 2026-12-08 | M8 | `src/server/readingEdits.ts`(편집은 자동으로 채운 기본 줄의 Segment 범위 `[start,end)`와 읽기로 저장하고, 범위를 합쳐 한 Segment로 만들 수 있다. 겹치는 편집은 새 것으로 바꾸고, `reading: null`은 원래대로), `PUT /api/texts/:id/reading`(sha1이 다르면 409, 가나가 아닌 읽기·잘못된 범위는 400), 응답 Segment에 `span`·`user`. 읽기 편집 화면 `#/reading/<id>?line=N`(클릭 선택, Shift+클릭 범위 넓히기, Enter 저장, 원래대로). **계획과 다른 점**: 연습 화면 안에서 고치지 않고 별도 화면으로 했다. 친 뒤에 목표가 바뀌면 판정이 어긋나기 때문이다. 진입점은 목록의 "읽기", 연습 시작 전 화면 아래쪽, 결과 화면이다. 읽기 파일(.reading.txt)을 고치면 기본 줄이 달라질 수 있어 그 전의 편집은 쓰지 않는다. 단위 테스트 106개, e2e 16개 통과 |

## 11. 바로 다음 작업 (초기 계획)

M0과 M1을 진행한다. M1은 §8 표를 Vitest 케이스로 먼저 옮기고, `kanni`처럼 IME 동작 확인이 필요한 케이스는 `todo`로 표시해 둔다.
