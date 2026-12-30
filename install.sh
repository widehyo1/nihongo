#!/bin/sh
# Nihongo macOS 앱 설치 스크립트 (/Applications/Nihongo.app 생성).
#   사용: ./install.sh
#   옵션(환경변수):
#     APP_DIR=~/Applications ./install.sh   # 설치 경로 변경 (기본: /Applications)
#     SKIP_INSTALL=1 ./install.sh           # npm ci 건너뛰기
set -eu

ROOT=$(cd "$(dirname "$0")" && pwd)
APP_NAME='Nihongo'
APP_ID='local.nihongo.launcher'
START='node src/server/main.ts'
PORT=4649
PORT_CMD='node --input-type=module -e "import { loadConfig } from \"./src/server/config.ts\"; console.log((await loadConfig()).port)"'
HEALTH='/api/config'
BUILD='node node_modules/vite/bin/vite.js build --logLevel warn'
BUILD_OUT='dist/web/index.html'
WEB_SRC='src/web src/core'
SERVER_SRC='src/server src/core package.json'
ICON='tools/app-icon.png'
WINDOW='1100,800'

q() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }

APP_DIR=${APP_DIR:-/Applications}
APP="$APP_DIR/$APP_NAME.app"
mkdir -p "$APP_DIR"
[ -w "$APP_DIR" ] || { echo "$APP_DIR 에 쓸 수 없습니다. APP_DIR=~/Applications ./install.sh 로 다시 실행하세요." >&2; exit 1; }

# 같은 이름의 다른 앱을 덮어쓰지 않는다
if [ -e "$APP" ]; then
  old=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist" 2>/dev/null || true)
  [ "$old" = "$APP_ID" ] || { echo "$APP 은(는) 다른 앱입니다(번들 ID: ${old:-없음})." >&2; exit 1; }
fi

# Node 찾기: .nvmrc 버전(nvm) → PATH의 node
WANT=''
if [ -f "$ROOT/.nvmrc" ]; then
  WANT=$(tr -d 'v \r\n' < "$ROOT/.nvmrc")
fi
NODE=''
if [ -n "$WANT" ]; then
  NODE="${NVM_DIR:-$HOME/.nvm}/versions/node/v$WANT/bin/node"
  [ -x "$NODE" ] || NODE=$(ls -d "${NVM_DIR:-$HOME/.nvm}"/versions/node/v"$WANT"*/bin/node 2>/dev/null | tail -1 || true)
fi
[ -n "$NODE" ] && [ -x "$NODE" ] || NODE=$(command -v node || true)
if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  echo "Node ${WANT:-24.22.1} 이상을 찾지 못했습니다. Node를 설치한 뒤 다시 실행하세요." >&2
  exit 1
fi
export PATH="$(dirname "$NODE"):$PATH"

# Node 최소 버전 확인
if [ -n "$WANT" ]; then
  "$NODE" -e '
const [cur, want] = process.argv.slice(1).map((s) => s.replace(/^v/, "").split(".").map(Number));
for (let i = 0; i < 3; i++) {
  if ((cur[i] || 0) !== (want[i] || 0)) process.exit((cur[i] || 0) > (want[i] || 0) ? 0 : 1);
}
' "$("$NODE" -v)" "$WANT" || {
    echo "Node 버전이 낮습니다: $("$NODE" -v) (필요: v$WANT 이상)" >&2
    exit 1
  }
fi

echo "Node $("$NODE" -v): $NODE"

if [ "${SKIP_INSTALL:-0}" != "1" ]; then
  if [ ! -f "$ROOT/node_modules/.package-lock.json" ] || [ "$ROOT/package-lock.json" -nt "$ROOT/node_modules/.package-lock.json" ]; then
    echo "의존성 설치: npm ci"
    (cd "$ROOT" && npm ci --no-audit --no-fund)
  fi
fi

echo "화면 빌드: $BUILD"
(cd "$ROOT" && sh -c "$BUILD")

echo "앱 만들기: $APP"
rm -rf "$APP"
osacompile -o "$APP" -e 'do shell script "/bin/sh " & quoted form of (POSIX path of (path to me) & "Contents/Resources/launch.sh") & " --bootstrap"'
PL="$APP/Contents/Info.plist"
plutil -replace CFBundleName -string "$APP_NAME" "$PL"
plutil -replace CFBundleIdentifier -string "$APP_ID" "$PL"
plutil -replace CFBundleVersion -string 1 "$PL"

if [ -n "$ICON" ] && [ -f "$ROOT/$ICON" ]; then
  SET=$(mktemp -d)/AppIcon.iconset
  mkdir -p "$SET"
  for s in 16 32 128 256 512; do
    sips -z "$s" "$s" "$ROOT/$ICON" --out "$SET/icon_${s}x${s}.png" >/dev/null
    sips -z $((s * 2)) $((s * 2)) "$ROOT/$ICON" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null
  done
  iconutil -c icns "$SET" -o "$APP/Contents/Resources/applet.icns"
  rm -rf "$(dirname "$SET")"
  rm -f "$APP/Contents/Resources/Assets.car"
  plutil -remove CFBundleIconName "$PL" 2>/dev/null || true
fi

L="$APP/Contents/Resources/launch.sh"
{
  echo '#!/bin/sh'
  for v in ROOT NODE APP_NAME APP_ID START PORT PORT_CMD HEALTH BUILD BUILD_OUT WEB_SRC SERVER_SRC WINDOW; do
    eval "printf '%s=%s\n' $v \"\$(q \"\$$v\")\""
  done
  cat <<'EOF'
if [ "${1:-}" = "--bootstrap" ]; then
  UID_NUM=$(id -u)
  LABEL="${APP_ID}.run.$$.$(date +%s)"
  PLIST=$(mktemp "${TMPDIR:-/tmp}/${LABEL}.XXXXXX.plist")
  cat > "$PLIST" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>$0</string><string>--job</string><string>${LABEL}</string><string>${PLIST}</string></array>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
</dict></plist>
PLISTEOF
  /bin/launchctl bootstrap "gui/$UID_NUM" "$PLIST"
  exit 0
fi
JOB_LABEL=
JOB_PLIST=
if [ "${1:-}" = "--job" ]; then
  JOB_LABEL="${2:-}"
  JOB_PLIST="${3:-}"
fi
export PATH="$(dirname "$NODE"):$PATH"
LOG="$HOME/Library/Logs/$APP_NAME.log"
SUPPORT="$HOME/Library/Application Support/$APP_NAME"
PROFILE="$SUPPORT/chrome"
PIDFILE="$SUPPORT/server.pid"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
mkdir -p "$SUPPORT"
alert() { osascript -e "display alert \"$APP_NAME\" message \"$1\""; }
cd "$ROOT" || { alert "저장소를 찾지 못했습니다: $ROOT. install.sh 를 다시 실행하세요."; exit 1; }
[ -x "$NODE" ] || { alert "node를 찾지 못했습니다: $NODE. install.sh 를 다시 실행하세요."; exit 1; }
echo "--- $(date '+%F %T') 시작" >> "$LOG"

if [ -n "$PORT_CMD" ]; then P=$(sh -c "$PORT_CMD" 2>>"$LOG") && [ -n "$P" ] && PORT=$P; fi
URL="http://127.0.0.1:$PORT/"
up() { curl -fs -o /dev/null --max-time 1 "http://127.0.0.1:$PORT$HEALTH"; }

# 화면 소스가 빌드보다 새로우면 다시 빌드
if [ -n "$BUILD" ] && { [ ! -f "$BUILD_OUT" ] || [ -n "$(find $WEB_SRC -newer "$BUILD_OUT" -print -quit 2>/dev/null)" ]; }; then
  sh -c "$BUILD" >> "$LOG" 2>&1
fi

# 떠 있는 서버가 소스보다 오래되었으면 끄고 다시 띄운다
if up && { [ ! -f "$PIDFILE" ] || [ -n "$(find $SERVER_SRC -newer "$PIDFILE" -print -quit 2>/dev/null)" ]; }; then
  OLD=$(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | head -1)
  if [ -n "$OLD" ] && [ "$(lsof -a -p "$OLD" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')" = "$ROOT" ]; then
    echo "오래된 서버 $OLD 를 다시 띄움" >> "$LOG"
    kill "$OLD"
    i=0
    while up && [ $i -lt 50 ]; do i=$((i + 1)); sleep 0.1; done
  fi
fi

SERVER=
if ! up; then
  sh -c "exec $START" >> "$LOG" 2>&1 &
  SERVER=$!
  echo "$SERVER" > "$PIDFILE"
  i=0
  until up; do
    i=$((i + 1))
    if [ $i -gt 150 ] || ! kill -0 "$SERVER" 2>/dev/null; then
      alert "서버를 띄우지 못했습니다. $LOG 를 보세요."
      kill "$SERVER" 2>/dev/null
      rm -f "$PIDFILE"
      exit 1
    fi
    sleep 0.1
  done
fi

STAMP=$( [ -n "$BUILD_OUT" ] && stat -f %m "$BUILD_OUT" 2>/dev/null || date +%s )
if [ -x "$CHROME" ]; then
  "$CHROME" --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check --disable-features=Translate \
    --app="${URL}?b=$STAMP" --window-size="$WINDOW" >> "$LOG" 2>&1
  if [ -n "$SERVER" ]; then
    while pgrep -qf -- "--user-data-dir=$PROFILE"; do sleep 2; done
    kill "$SERVER" 2>/dev/null
    [ "$(cat "$PIDFILE" 2>/dev/null)" = "$SERVER" ] && rm -f "$PIDFILE"
  fi
else
  open "${URL}?b=$STAMP"
fi
echo "--- $(date '+%F %T') 끝" >> "$LOG"
if [ -n "${JOB_LABEL:-}" ]; then
  rm -f "${JOB_PLIST:-}"
  /bin/launchctl bootout "gui/$(id -u)/$JOB_LABEL" >/dev/null 2>&1 || true
fi
EOF
} > "$L"
chmod +x "$L"

codesign --force --deep -s - "$APP"
LSREG=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
[ -x "$LSREG" ] && "$LSREG" -f "$APP" || true

echo "완료: $APP"
