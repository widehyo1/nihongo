# Nihongo 바로가기를 바탕화면과 시작 메뉴에 만든다 (Windows). 저장소를 옮기면 다시 실행한다.
#   설치.cmd(setup.ps1)가 부른다. 따로 부르려면 npm run app:windows   또는   powershell -ExecutionPolicy Bypass -File tools\windows\install-shortcut.ps1
# 이 파일은 UTF-8(BOM)로 저장해야 한글이 깨지지 않는다.
$ErrorActionPreference = 'Stop'

$launch = Join-Path $PSScriptRoot 'launch.ps1'
$icon = Join-Path $PSScriptRoot 'nihongo.ico'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$powershell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'

. (Join-Path $PSScriptRoot 'common.ps1')
if (-not (Find-Node)) { Write-Warning "Node $NihongoNodeVersion 이상이 없습니다. 저장소 폴더의 '설치.cmd'를 실행하세요." }
if (-not (Test-Path (Join-Path $repo 'node_modules'))) { Write-Warning "의존성이 없습니다. 저장소 폴더의 '설치.cmd'를 실행하세요: $repo" }

$exe = Join-Path $repo 'Nihongo.exe'
$useExe = Test-Path $exe

$shell = New-Object -ComObject WScript.Shell
$dirs = @(
  [Environment]::GetFolderPath('Desktop'),
  (Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs')
)
foreach ($dir in $dirs) {
  $path = Join-Path $dir 'Nihongo 타자연습.lnk'
  $lnk = $shell.CreateShortcut($path)
  if ($useExe) {
    $lnk.TargetPath = $exe
    $lnk.Arguments = ''
    $lnk.WindowStyle = 1
  } else {
    $lnk.TargetPath = $powershell
    # 창 없이 실행기만 돈다(-WindowStyle Hidden). 바로가기 자체도 최소화(7)로 열어 깜빡임을 줄인다
    $lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launch`""
    $lnk.WindowStyle = 7
  }
  $lnk.WorkingDirectory = $repo
  $lnk.IconLocation = "$icon,0"
  $lnk.Description = '일본어 긴 글 타자연습'
  $lnk.Save()
  Write-Host "만들었습니다: $path"
}
Write-Host '바탕화면이나 시작 메뉴의 "Nihongo 타자연습"으로 여세요. 시작 메뉴에서 검색해도 나옵니다.'
