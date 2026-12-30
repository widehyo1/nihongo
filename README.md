# Nihongo 타자연습

한컴 타자연습의 긴 글 연습 UX(원문과 입력 한 쌍, 쪽당 5줄, 실시간 타수·정확도)를 기준으로 만든 일본어 긴 글 타자연습 앱이다.

- **서재**: 연습 글을 직접 쓰거나(`.txt` 파일·ZIP 가져오기/내보내기 지원) 골라 긴 글 연습 및 5분 타자 검정
- **가져오기**: VocaDB에서 가사를 검색해 연습 글로 저장
- **사전·단어장·한자**: 사전에서 뜻을 골라 단어장에 담고 복습
- **입력 방식**: 로마자 직접 입력(IME 끔) 또는 OS 일본어 IME 확정 비교

## 설치와 실행

### Windows (무설치 zip)

Node.js나 Git 설치 없이 바로 실행할 수 있다.

1. GitHub Releases에서 `nihongo-v<버전>-win-x64.zip`을 내려받아 **압축을 푼다**(zip 안에서 바로 실행하지 않는다).
2. 폴더 안의 **`Nihongo.exe`**를 실행한다. "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**.
3. 전용 Chrome(또는 Edge) 앱 창이 열린다.

데이터(글·기록·단어장·사전)는 사용자 홈 폴더에 저장되므로 새 버전 zip으로 폴더를 교체해도 그대로 유지된다.

### macOS (앱 설치)

Node.js **24.22.1 이상**(`.nvmrc`)과 Chrome(또는 Edge)이 필요하다.

```bash
git clone https://github.com/widehyo1/nihongo.git
cd nihongo
./install.sh
```

`/Applications/Nihongo.app`이 생성되며 Spotlight에서 **Nihongo**를 검색해 실행할 수 있다(`/Applications`에 쓰기 권한이 없으면 `APP_DIR=~/Applications ./install.sh`).
업데이트할 때는 저장소 폴더에서 `git pull` 후 앱을 다시 열면 된다.

상세 설치 안내는 [INSTALL.md](INSTALL.md)를 참고한다.

## 사전 내려받기

사전이 없어도 타자 연습은 가능하지만 사전 패널·단어장·학습 화면은 쓸 수 없다.
앱 안의 **설정 → 사전 → [사전 내려받기]**를 누르면 일일·일한 위키낱말사전(kaikki.org)과 JMdict를 받아 `dict.sqlite`(약 70MB)를 만든다(1분 내외).

## 자료 위치

글·사전·기록은 앱 폴더 밖에 저장되므로 앱을 업데이트해도 유지된다(`~`는 Windows에서 `C:\Users\<이름>`).

| 자료 | 위치 | 비고 |
| --- | --- | --- |
| 설정 | `~/.config/nihongo/config.json` | 첫 실행 때 생성. `NIHONGO_CONFIG`로 위치 변경 가능 |
| 연습 글 | `~/nihongo-texts/**/*.txt` | 파일명이 제목, 하위 폴더가 묶음 |
| 사전 | `~/.local/share/nihongo/dict/dict.sqlite` | 위 "사전 내려받기"로 생성 |
| 기록·단어장·카드 | `~/.local/share/nihongo/` | 설정의 `dataDir` |

연습 글은 앱에서 직접 쓰거나 VocaDB에서 가져올 수 있고, `~/nihongo-texts`에 UTF-8 `.txt` 파일을 넣어도 된다. macOS·Windows 간에 글을 옮길 때는 서재의 **내보내기/가져오기(ZIP)**를 쓴다.

## IME 모드에서 변환하기

IME 확정 비교 모드는 OS의 일본어 입력기를 그대로 쓴다. 앱은 조합 중의 키(Space, 후보 선택 등)를 건드리지 않고 확정된 글자만 원문과 비교한다.

- **macOS**: 라이브 변환이 켜져 있으면 치는 대로 변환된다.
- **Windows**: 치는 동안 뜨는 목록은 예측 후보다. **Space**로 변환하고, 한 번 더 누르면 변환 후보 목록이 뜬다. **Enter**로 확정한다.
  - 기본 Microsoft IME는 가사처럼 문맥이 짧은 글에서 변환이 약하므로 **Google 일본어 입력**을 권한다.
  - 드문 한자가 첫 후보로 나오지 않으면 한자만 먼저 확정하거나 후보 목록에서 고른다.
