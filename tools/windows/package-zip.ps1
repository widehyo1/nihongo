# Windows 무설치(standalone) 배포용 zip 패키징 스크립트.
#   사용: powershell -NoProfile -ExecutionPolicy Bypass -File tools\windows\package-zip.ps1
#   결과: dist\nihongo-v<package.json version>-win-<arch>.zip
#   zip 구성: Nihongo.exe + runtime\node.exe + dist\web + src\{server,core} + 프로덕션 node_modules + tools
# 이 파일은 UTF-8(BOM)로 저장해야 한글이 깨지지 않는다.
param(
  [ValidateSet('x64', 'arm64')]
  [string]$Arch = 'x64',
  [string]$OutDir = '',
  [switch]$SkipBuild
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $repo

$pkg = Get-Content (Join-Path $repo 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$appVersion = [string]$pkg.version
if (-not $appVersion) { throw 'package.json에 version이 없습니다.' }
$nodeVersion = (Get-Content (Join-Path $repo '.nvmrc') -TotalCount 1).Trim().TrimStart('v')
if (-not $nodeVersion) { throw '.nvmrc에 Node 버전이 없습니다.' }

if (-not $OutDir) { $OutDir = Join-Path $repo 'dist' }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$zipName = "nihongo-v$appVersion-win-$Arch.zip"
$zipPath = Join-Path $OutDir $zipName
$stageRoot = Join-Path $OutDir "stage-win-$Arch"
$stage = Join-Path $stageRoot "Nihongo-v$appVersion"

if (Test-Path $stageRoot) { Remove-Item $stageRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

# 1) 프론트엔드 빌드
if (-not $SkipBuild -or -not (Test-Path (Join-Path $repo 'dist\web\index.html'))) {
  Write-Host '▶ 프론트엔드 빌드 (vite build)' -ForegroundColor Cyan
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'npm run build 실패' }
}

# 2) 공식 포터블 Node 다운로드 + SHA-256 검증 → runtime\node.exe 만 추출
Write-Host "▶ Node v$nodeVersion (win-$Arch) 다운로드 및 SHA-256 검증" -ForegroundColor Cyan
$nodeName = "node-v$nodeVersion-win-$Arch"
$nodeUrl = "https://nodejs.org/dist/v$nodeVersion"
$nodeZip = Join-Path $stageRoot "$nodeName.zip"
Invoke-WebRequest -UseBasicParsing -Uri "$nodeUrl/$nodeName.zip" -OutFile $nodeZip

$sums = (Invoke-WebRequest -UseBasicParsing -Uri "$nodeUrl/SHASUMS256.txt").Content
$wantLine = ($sums -split "`n" | Where-Object { $_ -match "\s$([regex]::Escape("$nodeName.zip"))\s*$" } | Select-Object -First 1)
if (-not $wantLine) { throw "SHASUMS256.txt에서 $nodeName.zip 을 찾지 못했습니다." }
$wantHash = ($wantLine.Trim() -split '\s+')[0]
$gotHash = (Get-FileHash -Algorithm SHA256 -Path $nodeZip).Hash
if ($gotHash -ne $wantHash) { throw "Node 체크섬 불일치: expected=$wantHash got=$gotHash" }

$nodeExtract = Join-Path $stageRoot 'node-extract'
New-Item -ItemType Directory -Force -Path $nodeExtract | Out-Null
$tar = Join-Path $env:WINDIR 'System32\tar.exe'
if (Test-Path $tar) {
  & $tar -xf $nodeZip -C $nodeExtract "$nodeName/node.exe"
  if ($LASTEXITCODE -ne 0) { throw 'tar.exe로 node.exe 추출 실패' }
} else {
  Expand-Archive -Path $nodeZip -DestinationPath $nodeExtract -Force
}
$runtimeDir = Join-Path $stage 'runtime'
New-Item -ItemType Directory -Force -Path $runtimeDir | Out-Null
Copy-Item (Join-Path $nodeExtract "$nodeName\node.exe") (Join-Path $runtimeDir 'node.exe')

# 3) Nihongo.exe 경량 GUI 런처 컴파일 (.NET Framework 4.x 내장 csc.exe)
Write-Host '▶ Nihongo.exe 런처 컴파일' -ForegroundColor Cyan
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'csc.exe를 찾지 못했습니다.' }

$launcherOut = Join-Path $stage 'Nihongo.exe'
$launcherSrc = Join-Path $repo 'tools\windows\launcher.cs'
$iconPath = Join-Path $repo 'tools\windows\nihongo.ico'
& $csc /nologo /target:winexe /optimize+ /utf8output /codepage:65001 `
  /r:System.Windows.Forms.dll `
  "/win32icon:$iconPath" `
  "/out:$launcherOut" `
  $launcherSrc
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $launcherOut)) { throw 'Nihongo.exe 컴파일 실패' }

# 4) 앱 런타임 파일 복사
Write-Host '▶ 앱 파일 복사' -ForegroundColor Cyan
foreach ($f in @('package.json', 'package-lock.json', '.nvmrc')) {
  Copy-Item (Join-Path $repo $f) (Join-Path $stage $f)
}
Copy-Item (Join-Path $repo 'dist\web') (Join-Path $stage 'dist\web') -Recurse
Copy-Item (Join-Path $repo 'src\core') (Join-Path $stage 'src\core') -Recurse
Copy-Item (Join-Path $repo 'src\server') (Join-Path $stage 'src\server') -Recurse

$winToolsStage = Join-Path $stage 'tools\windows'
New-Item -ItemType Directory -Force -Path $winToolsStage | Out-Null
foreach ($f in @('common.ps1', 'launch.ps1', 'install-shortcut.ps1', 'nihongo.ico')) {
  Copy-Item (Join-Path $repo "tools\windows\$f") (Join-Path $winToolsStage $f)
}
Copy-Item (Join-Path $repo 'tools\import-dict.ts') (Join-Path $stage 'tools\import-dict.ts')

# 5) 프로덕션 의존성만 설치 (hono, @hono/node-server, kuromoji)
Write-Host '▶ 프로덕션 의존성 설치 (npm ci --omit=dev)' -ForegroundColor Cyan
Push-Location $stage
try {
  & npm.cmd ci --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw '프로덕션 npm ci 실패' }
} finally {
  Pop-Location
}

# 6) zip 생성 (Compress-Archive: 비ASCII 파일명을 UTF-8 + EFS 플래그로 기록)
Write-Host "▶ zip 패키징: $zipPath" -ForegroundColor Cyan
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path $stage -DestinationPath $zipPath -CompressionLevel Optimal

# 임시 스테이징 정리
Remove-Item $stageRoot -Recurse -Force

$sizeMb = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
Write-Host "완료: $zipPath ($sizeMb MB)" -ForegroundColor Green
