# 07. Windows에서 쓰기

macOS의 `/Applications/Nihongo.app`(`just -g mac app`)과 같은 실행기를 Windows용으로 둔다: `tools/windows/`.

## 1. 처음 한 번

### 1.1 쉬운 방법: `설치.cmd`

압축을 푼(또는 git으로 받은) 폴더에서 **`설치.cmd`를 더블클릭**한다. Node·Git을 미리 깔 필요가 없고 명령어도 치지 않는다. 순서는 [README](../README.md#windows-더블클릭-설치).

`설치.cmd` → `tools/windows/setup.ps1`이 하는 일:

1. Node: PATH에 `.nvmrc` 이상인 node가 있으면 그것을 쓴다. 없으면 nodejs.org의 zip을 `%LOCALAPPDATA%\Nihongo\node`에 받는다(SHA-256 확인, PATH와 시스템 설정은 건드리지 않음).
2. `npm ci` (이미 받았고 `package-lock.json`이 그대로면 건너뜀)
3. 화면 빌드
4. 바로가기(`install-shortcut.ps1`)
5. 앱 열기(`launch.ps1`)

`-ExecutionPolicy Bypass`로 부르므로 실행 정책을 바꿀 필요가 없다. 실패하면 창이 닫히지 않고 이유를 보여 준다.

### 1.2 직접 설치 (개발용)

1. 설치: [Git](https://git-scm.com/download/win), Node **24.22 이상**, Chrome(없으면 Edge를 쓴다).
   - Node는 [nvm-windows](https://github.com/coreybutler/nvm-windows)를 권한다. nvm-windows는 `.nvmrc`를 자동으로 읽지 않으므로 버전을 직접 준다.
     ```powershell
     winget install CoreyButler.NVMforWindows   # 설치 뒤 PowerShell을 새로 연다
     nvm install 24.22.1
     nvm use 24.22.1
     ```
   - `npm`이 "이 시스템에서 스크립트를 실행할 수 없으므로 ... npm.ps1"로 막히면 실행 정책을 한 번 풀어 준다(관리자 권한 불필요). 풀지 않으려면 `npm.cmd ci`처럼 `npm.cmd`로 부른다.
     ```powershell
     Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
     ```
   - WSL에 Node가 있어도 Windows PowerShell에서는 보이지 않는다. WSL 안의 저장소도 `node_modules`가 리눅스용이라 쓸 수 없으므로 Windows 쪽에 따로 받는다.
2. 받기와 의존성 (PowerShell):
   ```powershell
   cd $HOME
   git clone https://github.com/widehyo1/nihongo.git
   cd nihongo
   npm ci
   ```
   비공개 저장소라 처음에 GitHub 로그인 창이 뜬다(Git Credential Manager).
3. 바로가기 만들기: `npm run app:windows` → 바탕화면과 시작 메뉴에 **Nihongo 타자연습**이 생긴다. 저장소 폴더를 옮기면 다시 실행한다.

## 2. 저장소 밖 자료

git에 들어 있지 않으므로 Mac에서 복사한다. 경로의 `~`는 Windows에서 `C:\Users\<이름>`이다.

| 자료 | Mac | Windows |
|---|---|---|
| 연습 글 | `~/nihongo-texts` | `C:\Users\<이름>\nihongo-texts` |
| 사전(71MB) | `~/.local/share/nihongo/dict/dict.sqlite` | `C:\Users\<이름>\.local\share\nihongo\dict\dict.sqlite` |
| 기록·단어장·카드 (선택) | `~/.local/share/nihongo/` 전체 | `C:\Users\<이름>\.local\share\nihongo\` |
| 설정 (처음 실행 때 기본값으로 만들어짐) | `~/.config/nihongo/config.json` | `C:\Users\<이름>\.config\nihongo\config.json` |

사전은 복사하는 대신 다시 만들어도 된다(상용한자 zip은 저장소에 없으므로 따로 옮긴다):

```powershell
npm run import:dict -- --download all --kanji "일본상용한자 2136자 Ver 2.01 20200729.zip"
```

## 3. 두 컴퓨터에서 같이 쓸 때

- **연습 글**은 OneDrive·Dropbox 같은 동기화 폴더에 두고, 앱의 설정 화면에서 글 폴더를 그쪽으로 바꾸면 양쪽이 같은 글을 본다.
- **기록·단어장(dataDir)** 은 동기화 폴더에 두지 않는다. 두 컴퓨터가 동시에 쓰면 `results.jsonl`, 카드, 사전 DB가 충돌할 수 있다. 한쪽만 쓸 때 가끔 복사한다.
- 코드는 `git pull`로 맞춘다. 바로가기는 그대로 두면 된다(실행기가 열 때 화면을 다시 빌드하고, 바뀐 서버를 다시 띄운다).

## 4. 실행기 동작 (`tools/windows/launch.ps1`)

1. 화면 소스(`src/web`, `src/core`)가 빌드보다 새로우면 다시 빌드한다.
2. 떠 있는 서버가 소스보다 오래되었으면(이 실행기가 띄운 기록 `%LOCALAPPDATA%\Nihongo\server.pid` 기준) 끄고 다시 띄운다. 명령줄이 `src/server/main.ts`인 node만 끈다.
3. 전용 프로필(`%LOCALAPPDATA%\Nihongo\chrome`)의 Chrome 앱 창을 연다. 주소에 빌드 시각(`?b=`)을 붙여 옛 화면 캐시를 피하고, 번역 팝업을 끈다.
4. 그 창을 모두 닫으면 이 실행기가 띄운 서버를 끈다.

node는 `common.ps1`의 `Find-Node`가 찾는다: PATH의 node가 `.nvmrc` 이상이면 그것, 아니면 `설치.cmd`가 받아 둔 전용 Node.

로그: `%LOCALAPPDATA%\Nihongo\nihongo.log`. 서버가 뜨지 않으면 저장소 폴더에서 `npm start`로 오류를 본다.

## 5. 알려진 점

- `.ps1` 파일은 UTF-8(BOM)으로 저장되어 있다. 편집기로 고칠 때 BOM을 지우면 Windows PowerShell 5.1에서 한글 메시지가 깨진다. 줄 끝은 `.gitattributes`로 CRLF.
- 이 실행기는 macOS에서 작성했다. 2026-12-09에 Windows 11에서 직접 설치(nvm-windows, `npm ci`, `npm run app:windows`)와 앱 창 실행을 확인했다.
- `설치.cmd`는 2026-12-09에 Node가 PATH에 없는 상태, 공백과 한글이 든 경로에서 Node 받기·`npm ci`·빌드·서버 응답까지 확인했다(15초). 바로가기 만들기와 앱 열기 단계는 `설치.cmd`를 거쳐서는 아직 돌려 보지 않았다.
- IME 모드에서 Microsoft IME는 치는 동안 예측 후보만 보여 준다. Space로 변환하고, 한 번 더 누르면 변환 후보 목록이 뜬다. 앱은 조합 중의 키를 건드리지 않는다.
- Microsoft IME는 짧은 입력에서 드문 한자를 첫 후보로 주지 않는다. 변환 엔진(`MSIME.Japan`)으로 확인: `ないだ` → `ないだ`, `ないだしかい` → `ないだし会`, `うみがないだ` → `海が凪いだ`, `なぎ` → `凪`. 한자만 먼저 확정하거나(`なぎ` → `凪`, 이어서 `いだ`) 후보 목록에서 고른다.
