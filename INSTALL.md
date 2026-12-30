# 설치 안내 (INSTALL)

## Windows (무설치 zip)

Node.js·Git 설치나 환경변수 설정 없이 바로 실행할 수 있습니다.

1. GitHub Releases에서 `nihongo-v<버전>-win-x64.zip`을 내려받습니다.
2. zip을 **압축 풀기**합니다(zip 안에서 바로 실행하면 안 됩니다).
3. 압축을 푼 폴더에서 **`Nihongo.exe`**를 더블클릭합니다.
   - 첫 실행 시 "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**을 누릅니다.
4. 전용 Chrome(또는 Edge) 앱 창이 열립니다. 사전은 앱 안의 **설정 → 사전 → [사전 내려받기]**로 받을 수 있습니다.

- 데이터(글·기록·단어장·사전)는 사용자 홈 폴더에 저장되므로 새 버전 zip으로 폴더를 교체해도 그대로 유지됩니다.
- 상세 안내 및 문제 해결은 [docs/07-windows.md](docs/07-windows.md)를 참고하세요.

---

## macOS (로컬 앱 설치)

Node.js `24.22.1` 이상(`.nvmrc` 참고)이 설치되어 있어야 합니다.

```bash
git clone https://github.com/widehyo1/nihongo.git
cd nihongo
./install.sh
```

- `/Applications/Nihongo.app`이 생성되며, Spotlight에서 **Nihongo**를 검색해 실행할 수 있습니다.
- `/Applications`에 쓰기 권한이 없으면 `APP_DIR=~/Applications ./install.sh`로 설치할 수 있습니다.
- 업데이트할 때는 저장소 폴더에서 `git pull`만 실행한 뒤 앱을 다시 열면 자동으로 빌드·재시작됩니다(의존성이 바뀌었으면 `./install.sh`를 다시 실행).
- 로컬에서 직접 생성한 `.app`이므로 별도의 Apple Developer 서명/공증 없이 Gatekeeper 차단 없이 실행됩니다.
