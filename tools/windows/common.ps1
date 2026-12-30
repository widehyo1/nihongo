# 실행기와 설치 스크립트가 같이 쓰는 것 (Windows). 이 파일은 UTF-8(BOM)로 저장해야 한글이 깨지지 않는다.
$NihongoRepo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$NihongoSupport = Join-Path $env:LOCALAPPDATA 'Nihongo'
# standalone zip에 동봉된 전용 Node(최우선). 사용자 PC의 Node·PATH를 건드리지 않는다
$NihongoBundledNode = Join-Path $NihongoRepo 'runtime\node.exe'
# 설치.cmd가 내려받는 전용 Node. PATH를 건드리지 않고 이 앱만 쓴다
$NihongoNodeDir = Join-Path $NihongoSupport 'node'
$NihongoNodeVersion = [version]((Get-Content (Join-Path $NihongoRepo '.nvmrc') -TotalCount 1).Trim().TrimStart('v'))

function Get-NodeVersion([string]$exe) {
  try { return [version]("$(& $exe -p 'process.versions.node')".Trim()) } catch { return $null }
}

# 쓸 수 있는 node.exe: 동봉된 runtime\node.exe → PATH의 것(nvm-windows·공식 설치본) → 전용 Node. 없으면 $null
function Find-Node {
  $cands = @($NihongoBundledNode)
  $onPath = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($onPath) { $cands += $onPath.Source }
  $cands += (Join-Path $NihongoNodeDir 'node.exe')
  foreach ($c in $cands) {
    if (Test-Path $c) {
      $v = Get-NodeVersion $c
      if ($v -and $v -ge $NihongoNodeVersion) { return $c }
    }
  }
  return $null
}

# Google 일본어 입력이 설치되어 있는가 (TSF 입력기 등록으로 본다)
function Test-GoogleIme {
  return (Test-Path 'HKLM:\SOFTWARE\Microsoft\CTF\TIP\{D5A86FD5-5308-47EA-AD16-9C4EB160EC3C}')
}

# 사전이 기본 위치에 있는가(선택 창 표시용). 설정에서 dataDir을 바꿨으면 맞지 않을 수 있고, 실제 판단은 import-dict.ts --if-missing 이 한다
function Test-DictInstalled {
  return (Test-Path (Join-Path $env:USERPROFILE '.local\share\nihongo\dict\dict.sqlite'))
}
