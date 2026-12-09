# Nihongo 설치 (Windows). 저장소 루트의 "설치.cmd"를 더블클릭하면 이 파일이 돈다. 명령어를 칠 필요가 없다.
#   1) Node: PATH에 맞는 버전이 있으면 그것, 없으면 nodejs.org에서 전용 Node를 %LOCALAPPDATA%\Nihongo\node 에 받는다(관리자 권한 불필요)
#   2) 의존성(npm ci)   3) 화면 빌드   4) 바탕화면·시작 메뉴 바로가기   5) 앱 열기
# 시작할 때 선택 창(options.ps1)에서 바로가기, 사전, Google 일본어 입력 설치 여부를 고른다.
# 다시 실행해도 된다(이미 된 단계는 건너뛴다). 새 버전으로 바꾼 뒤에도 이 파일을 다시 실행한다.
# 이 파일은 UTF-8(BOM)로 저장해야 한글이 깨지지 않는다.
param(
  [switch]$Portable,     # PATH의 node를 쓰지 않고 전용 Node를 받는다
  [switch]$NoShortcut,
  [switch]$NoLaunch,
  [switch]$NoDialog,     # 선택 창 없이 진행(기본값: 바로가기 만듦, 사전 설치, Google 일본어 입력 설치 안 함)
  [switch]$NoDict,       # 사전을 받지 않는다(앱의 설정 화면에서 나중에 받을 수 있다)
  [switch]$GoogleIme     # 선택 창 없이 Google 일본어 입력도 설치
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Windows PowerShell 5.1은 진행 막대 때문에 내려받기가 느려진다
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
. (Join-Path $PSScriptRoot 'common.ps1')
Set-Location $NihongoRepo
New-Item -ItemType Directory -Force -Path $NihongoSupport | Out-Null

function Step([string]$m) { Write-Host ''; Write-Host "▶ $m" -ForegroundColor Cyan }
function Fail([string]$m) {
  Write-Host ''
  Write-Host "설치하지 못했습니다: $m" -ForegroundColor Red
  Write-Host '인터넷 연결을 확인하고 "설치.cmd"를 다시 실행해 보세요.'
  exit 1
}

function Install-PortableNode {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $name = "node-v$NihongoNodeVersion-win-$arch"
  $url = "https://nodejs.org/dist/v$NihongoNodeVersion"
  $zip = Join-Path $NihongoSupport "$name.zip"
  Write-Host "Node $NihongoNodeVersion 을 받습니다 (약 35MB): $url/$name.zip"
  Invoke-WebRequest -UseBasicParsing -Uri "$url/$name.zip" -OutFile $zip
  # 받은 파일이 nodejs.org의 체크섬과 같은지 확인한다
  $sums = (Invoke-WebRequest -UseBasicParsing -Uri "$url/SHASUMS256.txt").Content
  $want = ($sums -split "`n" | Where-Object { $_ -match "\s$([regex]::Escape("$name.zip"))\s*$" } | Select-Object -First 1)
  if (-not $want) { Fail "체크섬 목록에 $name.zip 이 없습니다." }
  $want = ($want.Trim() -split '\s+')[0]
  $got = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash
  if ($got -ne $want) { Remove-Item $zip -Force; Fail '받은 Node 파일의 체크섬이 다릅니다.' }
  Write-Host '압축을 풉니다...'
  $tmp = Join-Path $NihongoSupport 'node-extract'
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $tar = Join-Path $env:WINDIR 'System32\tar.exe'   # Windows 10 1803부터 들어 있다. Expand-Archive보다 훨씬 빠르다
  if (Test-Path $tar) { & $tar -xf $zip -C $tmp; if ($LASTEXITCODE -ne 0) { Fail 'Node 압축을 풀지 못했습니다.' } }
  else { Expand-Archive -Path $zip -DestinationPath $tmp -Force }
  if (Test-Path $NihongoNodeDir) { Remove-Item $NihongoNodeDir -Recurse -Force }
  Move-Item (Join-Path $tmp $name) $NihongoNodeDir
  Remove-Item $tmp -Recurse -Force
  Remove-Item $zip -Force
}

# Google 일본어 입력: winget이 있으면 그것으로, 없으면 내려받기 쪽을 연다. 실패해도 앱 설치는 끝낸다.
function Install-GoogleIme {
  if (Test-GoogleIme) { Write-Host '이미 설치되어 있습니다.'; return }
  $winget = Get-Command winget -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($winget) {
    Write-Host 'Windows가 "이 앱이 디바이스를 변경하도록 허용하시겠어요?"라고 물으면 [예]를 누르세요.'
    & $winget.Source install --id Google.JapaneseIME -e --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -eq 0 -or (Test-GoogleIme)) {
      Write-Host '설치했습니다. 키보드의 [Windows] + [Space]를 눌러 "Google 日本語入力"을 고르면 됩니다.'
      Write-Host '목록에 보이지 않으면 Windows에서 로그아웃했다가 다시 로그인하세요.'
      return
    }
    Write-Host '자동 설치가 되지 않았습니다.' -ForegroundColor Yellow
  }
  Write-Host '내려받기 쪽을 엽니다. 받은 파일을 실행해 설치하세요: https://www.google.co.jp/ime' -ForegroundColor Yellow
  Start-Process 'https://www.google.co.jp/ime'
}

$wantIme = [bool]$GoogleIme
$wantDict = -not $NoDict
if (-not ($NoDialog -or $GoogleIme)) {
  $picked = $null
  try {
    . (Join-Path $PSScriptRoot 'options.ps1')
    $picked = Show-SetupOptions -ImeInstalled (Test-GoogleIme) -DictInstalled (Test-DictInstalled)
  } catch {
    # 창을 띄우지 못하면 기본값으로 진행한다
    Write-Host "선택 창을 열지 못해 기본값으로 진행합니다. $($_.Exception.Message)" -ForegroundColor Yellow
    $picked = @{ Shortcut = $true; Dict = $true; GoogleIme = $false }
  }
  if ($null -eq $picked) { Write-Host '설치를 취소했습니다.'; Start-Sleep -Seconds 2; exit 0 }
  if (-not $picked.Shortcut) { $NoShortcut = $true }
  $wantIme = [bool]$picked.GoogleIme
  if (-not $NoDict) { $wantDict = [bool]$picked.Dict -or (Test-DictInstalled) }
}

Write-Host 'Nihongo 타자연습을 설치합니다. 몇 분 걸릴 수 있습니다. 이 창을 닫지 마세요.' -ForegroundColor Green
Write-Host "설치 폴더: $NihongoRepo"

Step '1/5 Node 확인'
$node = $null
if ($Portable) {
  $own = Join-Path $NihongoNodeDir 'node.exe'
  if ((Test-Path $own) -and ((Get-NodeVersion $own) -ge $NihongoNodeVersion)) { $node = $own }
} else { $node = Find-Node }
if (-not $node) {
  try { Install-PortableNode } catch { Fail "Node를 받지 못했습니다. $($_.Exception.Message)" }
  $node = Join-Path $NihongoNodeDir 'node.exe'
  if (-not (Get-NodeVersion $node)) { Fail 'Node가 실행되지 않습니다.' }
}
Write-Host "Node $(Get-NodeVersion $node): $node"
$nodeDir = Split-Path $node
$env:Path = "$nodeDir;$env:Path"   # npm이 부르는 설치 스크립트도 같은 node를 쓰게 한다
$npmCli = Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js'
if (-not (Test-Path $npmCli)) { Fail "npm을 찾지 못했습니다: $npmCli" }

Step '2/5 필요한 꾸러미 받기 (npm ci)'
$stamp = Join-Path $NihongoRepo 'node_modules\.package-lock.json'
$lock = Join-Path $NihongoRepo 'package-lock.json'
if ((Test-Path $stamp) -and ((Get-Item $stamp).LastWriteTime -ge (Get-Item $lock).LastWriteTime)) {
  Write-Host '이미 받아 두었습니다.'
} else {
  & $node $npmCli ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Fail 'npm ci 가 실패했습니다. 위의 메시지를 확인하세요.' }
}

Step '3/5 화면 빌드'
& $node (Join-Path $NihongoRepo 'node_modules\vite\bin\vite.js') build --logLevel warn
if ($LASTEXITCODE -ne 0) { Fail '화면 빌드가 실패했습니다. 위의 메시지를 확인하세요.' }
Write-Host '빌드했습니다.'

Step '4/5 바로가기 만들기'
if ($NoShortcut) { Write-Host '건너뜁니다.' }
else { & (Join-Path $PSScriptRoot 'install-shortcut.ps1') }

if ($wantDict) {
  Step '추가: 사전'
  # 이미 있으면 건너뛴다(--if-missing). 실패해도 앱 설치는 끝낸다 — 앱의 설정 화면에서 다시 받을 수 있다
  & $node (Join-Path $NihongoRepo 'tools\import-dict.ts') --download all --if-missing --cleanup
  if ($LASTEXITCODE -ne 0) { Write-Host '사전을 받지 못했습니다. 앱의 [설정] 화면에서 [사전 내려받기]를 누르면 다시 받습니다.' -ForegroundColor Yellow }
}

if ($wantIme) {
  Step '추가: Google 일본어 입력'
  try { Install-GoogleIme } catch { Write-Host "Google 일본어 입력을 설치하지 못했습니다. $($_.Exception.Message)" -ForegroundColor Yellow }
}

Step '5/5 앱 열기'
if ($NoLaunch) { Write-Host '건너뜁니다.' }
else {
  $ps = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $launch = Join-Path $PSScriptRoot 'launch.ps1'
  Start-Process -FilePath $ps -WindowStyle Hidden -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launch`""
}

Write-Host ''
Write-Host '설치가 끝났습니다. 다음부터는 바탕화면의 "Nihongo 타자연습"으로 여세요.' -ForegroundColor Green
Write-Host '이 폴더가 앱 본체입니다. 지우거나 옮기지 마세요(옮겼다면 "설치.cmd"를 다시 실행).'
Start-Sleep -Seconds 4
exit 0   # 선택 단계(사전, Google 일본어 입력)가 실패해도 설치는 끝난 것이다
