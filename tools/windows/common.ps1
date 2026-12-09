# 실행기와 설치 스크립트가 같이 쓰는 것 (Windows). 이 파일은 UTF-8(BOM)로 저장해야 한글이 깨지지 않는다.
$NihongoRepo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$NihongoSupport = Join-Path $env:LOCALAPPDATA 'Nihongo'
# 설치.cmd가 내려받는 전용 Node. PATH를 건드리지 않고 이 앱만 쓴다
$NihongoNodeDir = Join-Path $NihongoSupport 'node'
$NihongoNodeVersion = [version]((Get-Content (Join-Path $NihongoRepo '.nvmrc') -TotalCount 1).Trim().TrimStart('v'))

function Get-NodeVersion([string]$exe) {
  try { return [version]("$(& $exe -p 'process.versions.node')".Trim()) } catch { return $null }
}

# 쓸 수 있는 node.exe: PATH의 것(nvm-windows·공식 설치본)이 .nvmrc 이상이면 그것, 아니면 전용 Node. 없으면 $null
function Find-Node {
  $cands = @()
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
