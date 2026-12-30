# Nihongo 실행기 (Windows, PowerShell 5.1 이상). macOS의 just -g mac app 실행기와 같은 동작이다.
#   1) 화면 소스가 빌드보다 새로우면 다시 빌드
#   2) 떠 있는 서버가 소스보다 오래되었으면 끄고 다시 띄움(이 실행기가 띄운 기록 = %LOCALAPPDATA%\Nihongo\server.pid)
#   3) 전용 프로필의 Chrome(없으면 Edge) 앱 창을 연다. 주소에 빌드 시각을 붙여 옛 화면 캐시를 피한다
#   4) 그 창이 모두 닫히면 이 실행기가 띄운 서버를 끈다
# 바로가기는 install-shortcut.ps1이 만든다. 이 파일은 UTF-8(BOM)로 저장해야 한글이 깨지지 않는다.
$ErrorActionPreference = 'Continue'

$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $Repo
$Support = Join-Path $env:LOCALAPPDATA 'Nihongo'
New-Item -ItemType Directory -Force -Path $Support | Out-Null
$Log = Join-Path $Support 'nihongo.log'
$PidFile = Join-Path $Support 'server.pid'
$ChromeProfile = Join-Path $Support 'chrome'   # $Profile은 PowerShell 예약 변수라 쓰지 않는다
$BuildOut = Join-Path $Repo 'dist\web\index.html'

function Write-Log([string]$m) { Add-Content -Path $Log -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" -Encoding UTF8 }
function Show-Alert([string]$m) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($m, 'Nihongo') | Out-Null
}
function Get-NewerFile([string[]]$paths, [datetime]$than) {
  Get-ChildItem -Path $paths -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt $than } | Select-Object -First 1
}

Write-Log '--- 시작'

# node: 동봉된 runtime\node.exe → PATH의 것(nvm-windows·공식 설치본) (common.ps1)
. (Join-Path $PSScriptRoot 'common.ps1')
$node = Find-Node
if (-not $node) { Show-Alert "Node $NihongoNodeVersion 이상을 찾지 못했습니다. 배포 zip의 압축을 모두 푼 폴더에서 Nihongo.exe 를 실행하세요.`n$Repo"; exit 1 }
if (-not (Test-Path (Join-Path $Repo 'node_modules'))) { Show-Alert "필요한 꾸러미가 없습니다. 배포 zip을 다시 풀거나 npm ci 를 실행하세요.`n$Repo"; exit 1 }

# 포트: 설정 파일(%USERPROFILE%\.config\nihongo\config.json)의 port
$port = 4649
$p = & $node --input-type=module -e "import { loadConfig } from './src/server/config.ts'; console.log((await loadConfig()).port)" 2>$null
if ("$p".Trim() -match '^\d+$') { $port = [int]"$p".Trim() }
$base = "http://127.0.0.1:$port"
function Test-Up {
  try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 -Uri "$base/api/config").StatusCode -eq 200 } catch { return $false }
}

# 1) 화면 빌드 (개발 저장소처럼 vite가 있을 때만. standalone 배포본은 dist\web 이 이미 들어 있다)
$vite = Join-Path $Repo 'node_modules\vite\bin\vite.js'
if (Test-Path $vite) {
  $needBuild = -not (Test-Path $BuildOut)
  if (-not $needBuild) { $needBuild = [bool](Get-NewerFile @('src\web', 'src\core') (Get-Item $BuildOut).LastWriteTime) }
  if ($needBuild) {
    Write-Log '화면 빌드'
    & $node $vite build --logLevel warn *>> $Log
  }
}

# 2) 오래된 서버 다시 띄우기
if (Test-Up) {
  $stale = -not (Test-Path $PidFile)
  if (-not $stale) { $stale = [bool](Get-NewerFile @('src\server', 'src\core', 'package.json') (Get-Item $PidFile).LastWriteTime) }
  if ($stale) {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) {
      $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)"
      # 이 앱의 서버(node ... src/server/main.ts)일 때만 끈다
      if ($proc -and $proc.CommandLine -match 'src[\\/]server[\\/]main\.ts') {
        Write-Log "오래된 서버 $($proc.ProcessId) 를 다시 띄움"
        Stop-Process -Id $proc.ProcessId -Force
        for ($i = 0; $i -lt 50 -and (Test-Up); $i++) { Start-Sleep -Milliseconds 100 }
      }
    }
  }
}

# 서버 띄우기: 창 없이(CreateNoWindow). 출력은 버린다 — 오류를 보려면 저장소에서 npm start
$server = $null
if (-not (Test-Up)) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $node
  $psi.Arguments = 'src/server/main.ts'
  $psi.WorkingDirectory = $Repo
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $server = [System.Diagnostics.Process]::Start($psi)
  Set-Content -Path $PidFile -Value $server.Id
  $ok = $false
  for ($i = 0; $i -lt 150; $i++) {
    if (Test-Up) { $ok = $true; break }
    if ($server.HasExited) { break }
    Start-Sleep -Milliseconds 100
  }
  if (-not $ok) {
    if (-not $server.HasExited) { $server.Kill() }
    Remove-Item $PidFile -ErrorAction SilentlyContinue
    Show-Alert "서버를 띄우지 못했습니다. 저장소 폴더에서 npm start 로 오류를 확인하세요.`n$Repo"
    exit 1
  }
  Write-Log "서버 $($server.Id) 시작 ($base)"
}

# 3) 앱 창: Chrome → 없으면 Edge(둘 다 --app 지원)
$browser = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

$stamp = if (Test-Path $BuildOut) { (Get-Item $BuildOut).LastWriteTimeUtc.Ticks } else { (Get-Date).Ticks }
if (-not $browser) {
  Start-Process "$base/?b=$stamp"   # 기본 브라우저. 서버는 계속 떠 있다
  exit 0
}
$browserArgs = @(
  "--user-data-dir=`"$ChromeProfile`"",
  '--no-first-run', '--no-default-browser-check', '--disable-features=Translate',
  "--app=$base/?b=$stamp", '--window-size=1100,800'
)
Start-Process -FilePath $browser -ArgumentList $browserArgs

# 4) 전용 프로필의 브라우저가 모두 끝날 때까지 기다린 뒤, 이 실행기가 띄운 서버만 끈다
if ($server) {
  $exe = Split-Path $browser -Leaf
  $mark = "*$ChromeProfile*"
  Start-Sleep -Seconds 3
  while (Get-CimInstance Win32_Process -Filter "Name='$exe'" | Where-Object { $_.CommandLine -like $mark } | Select-Object -First 1) {
    Start-Sleep -Seconds 2
  }
  if (-not $server.HasExited) { $server.Kill() }
  if ((Get-Content $PidFile -ErrorAction SilentlyContinue) -eq "$($server.Id)") { Remove-Item $PidFile -ErrorAction SilentlyContinue }
  Write-Log "서버 $($server.Id) 끔"
}
Write-Log '--- 끝'
