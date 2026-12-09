# Nihongo 타자연습

일본어 긴 글 타자연습. 한컴 타자연습의 긴 글 연습 UX(원문과 입력이 한 쌍, 쪽당 5줄, 실시간 타수·정확도)를 기준으로 만든 개인 학습용 앱이다.
내 컴퓨터에서 서버(`127.0.0.1`)를 띄우고 브라우저 창으로 쓴다.

- **서재**: 글 폴더의 `.txt`를 골라 긴 글 연습·타자 검정(5분)
- **가져오기**: VocaDB에서 가사를 찾아 글로 저장
- **단어장·한자**: 사전에서 뜻을 골라 담고 복습
- **입력 방식**: 로마자 직접 입력(IME 끔) 또는 IME 확정 비교(IME로 변환해 확정한 글자를 원문과 비교)

## 필요한 것

- Node **24.22.1 이상** (`.nvmrc`). TypeScript를 Node가 직접 실행하고 `node:sqlite`를 쓴다.
- Chrome 또는 Edge
- Git

## 설치와 실행

### 공통 (macOS · Linux · WSL)

```bash
git clone https://github.com/widehyo1/nihongo.git
cd nihongo
nvm install && nvm use     # .nvmrc의 버전
npm ci
npm start                  # 화면을 빌드하고 서버를 띄운다
```

브라우저에서 <http://127.0.0.1:4649>를 연다. 포트는 설정 파일의 `port`다.

앱 창(주소창·탭 없음)으로 열려면 Chrome의 `--app`을 쓴다.

```bash
# WSL에서 Windows Chrome으로
"/mnt/c/Program Files/Google/Chrome/Application/chrome.exe" --app=http://localhost:4649 --window-size=1100,800
```

### Windows (더블클릭 설치)

명령어를 칠 필요가 없다. Node·Git을 미리 깔지 않아도 된다.

1. 앱 폴더를 받는다: GitHub 저장소 화면의 **Code → Download ZIP**, 또는 받은 zip 파일.
2. zip을 **압축 풀기** 한다(zip 안에서 바로 실행하면 안 된다). 푼 폴더가 앱 본체이므로 `문서` 같은 지워지지 않을 곳에 둔다.
3. 폴더 안의 **`설치.cmd`** 를 더블클릭한다. "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**.
   선택 창이 뜨면 필요한 것에 체크하고 **설치**를 누른다.
   - 바탕화면과 시작 메뉴에 바로가기 만들기 (기본 체크)
   - 사전도 설치 (기본 체크. 단어 뜻 보기·단어장·학습에 필요, 1분쯤 더 걸린다)
   - Google 일본어 입력도 설치 (기본 해제. 한자 변환까지 연습하는 IME 모드를 쓸 때 체크)
4. 몇 분 뒤 앱 창이 열리고, 바탕화면과 시작 메뉴에 **Nihongo 타자연습** 이 생긴다. 다음부터는 이 바로가기로 연다.

`설치.cmd`가 하는 일: 맞는 Node가 없으면 nodejs.org에서 전용 Node를 `%LOCALAPPDATA%\Nihongo\node`에 받고(관리자 권한 불필요, 체크섬 확인), 필요한 꾸러미 받기, 화면 빌드, 바로가기 만들기. 인터넷이 필요하다. 다시 실행해도 되고, 새 버전 폴더로 바꾸거나 폴더를 옮긴 뒤에도 다시 실행한다.

- zip으로 건네줄 때: `git archive --format=zip -o nihongo.zip HEAD` (비공개 저장소라 Download ZIP은 권한이 있는 계정만 된다).
- WSL 안의 저장소는 `node_modules`가 리눅스용이라 Windows에서 쓸 수 없다. Windows 쪽에 따로 받는다.
- 직접 설치(Git·nvm-windows), 자료 옮기기, 문제 해결은 [docs/07-windows.md](docs/07-windows.md).

### macOS (앱)

`npm run app`은 `just -g mac app`을 부른다. 이 레시피는 저장소가 아니라 개인 전역 justfile에 있고, 저장소의 `.local-app.env`를 설정으로 읽어 `/Applications/Nihongo.app`을 만든다. 전역 justfile이 없는 컴퓨터에서는 위의 공통 방법을 쓴다.

## 자료 위치

저장소에는 코드만 있다. 글·사전·기록은 저장소 밖에 있고, 다른 컴퓨터로 옮길 때는 직접 복사한다(`~`는 Windows에서 `C:\Users\<이름>`).

| 자료 | 위치 | 비고 |
|---|---|---|
| 설정 | `~/.config/nihongo/config.json` | 처음 실행 때 기본값으로 만들어진다. `NIHONGO_CONFIG`로 위치를 바꾼다 |
| 연습 글 | `~/nihongo-texts/**/*.txt` | 설정의 `textsDir`. 파일 이름이 제목, 하위 폴더는 묶음 |
| 사전 | `~/.local/share/nihongo/dict/dict.sqlite` | 아래 "사전" |
| 기록·단어장·카드 | `~/.local/share/nihongo/` | 설정의 `dataDir` |

글이 하나도 없으면 서재가 비어 있다. `textsDir`에 UTF-8 `.txt`를 넣거나 가져오기 화면에서 저장한다.

### 사전

사전이 없어도 연습은 되지만 사전 패널·단어장·학습 화면은 쓸 수 없다. 받는 방법은 셋 중 하나다.

- **Windows 설치 프로그램**: `설치.cmd`의 선택 창에서 "사전도 설치"(기본 체크).
- **앱 안에서**: **설정 → 사전 → [사전 내려받기]**. 사전이 없다는 안내가 나오는 곳(사전 패널, 한자·학습 화면)에도 같은 버튼이 있다.
- **명령으로**: `npm run import:dict -- --download all`

일일·일한 위키낱말사전(kaikki.org)과 JMdict를 받아 `dict.sqlite`(약 70MB)를 만든다. 1분쯤 걸린다.

한자 화면의 상용한자 표는 배포 허락이 없는 개인 자료라 위 방법으로는 들어오지 않는다. 자료 파일이 있으면 따로 넣는다.

```bash
npm run import:dict -- --kanji "일본상용한자 2136자 Ver 2.01 20200729.zip"
npm run import:dict -- --help
```

## IME 모드에서 변환하기

IME 확정 비교 모드는 OS의 일본어 입력기를 그대로 쓴다. 앱은 조합 중의 키(Space, 후보 선택 등)를 건드리지 않고 확정된 글자만 받는다.

- **macOS**: 라이브 변환이 켜져 있으면 치는 대로 변환된다.
- **Windows**: 치는 동안 뜨는 목록은 예측 후보다. **Space**로 변환하고, 한 번 더 누르면 변환 후보 목록이 뜬다. Enter로 확정한다.
  - 기본 입력기(Microsoft IME)는 가사처럼 문맥이 없는 글에서 변환이 약하다(`ないだしかい` → `ないだし会`). **Google 일본어 입력**을 권한다. `설치.cmd`의 선택 창에서 체크하거나 [따로 설치](docs/07-windows.md#6-google-일본어-입력)한다.
  - 어느 입력기든 짧게 끊어 치면 드문 한자가 첫 후보가 아닐 수 있다(`ないだ` → `凪いだ`). 한자만 먼저 확정하고(`なぎ` → `凪`) `いだ`를 잇거나, 후보 목록에서 고른다(한 번 고르면 입력기가 기억한다).

## 개발

```bash
npm run dev          # Vite 개발 서버 (화면 + API)
npm test             # 단위 시험 (vitest)
npm run typecheck
npm run test:e2e     # Playwright. 처음에는 npx playwright install chromium
```

구조: `src/core`(판정·로마자·세션, 화면과 서버가 같이 씀), `src/server`(Hono API, 글·사전·기록), `src/web`(화면), `tools`(사전 가져오기, 실행기).

## 문서

| 문서 | 내용 |
|---|---|
| [01](docs/01-hancom-taja-long-text-analysis.md) | 한컴 타자연습 긴 글 연습 분석 |
| [02](docs/02-nihongo-long-text-app-design.md) | 앱 설계: 글 폴더, 입력 방식, 판정, 화면 |
| [03](docs/03-implementation-plan.md) | 구현 계획 |
| [04](docs/04-lyrics-sources.md) | 가사 출처 |
| [05](docs/05-kanji-study-design.md) | 한자 학습 설계 |
| [06](docs/06-library-lyrics-vocab-design.md) | 서재·가져오기·사전·단어장 설계 |
| [07](docs/07-windows.md) | Windows에서 쓰기 |
