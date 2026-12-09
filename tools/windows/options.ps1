# 설치 선택 창 (setup.ps1이 부른다). 이 파일은 UTF-8(BOM)로 저장해야 한글이 깨지지 않는다.
# 돌려주는 값: @{ Shortcut = [bool]; Dict = [bool]; GoogleIme = [bool] }, 취소하면 $null. -NoShow는 창을 만들기만 한다(시험용).
function Show-SetupOptions([bool]$ImeInstalled, [bool]$DictInstalled, [switch]$NoShow) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $font = New-Object System.Drawing.Font('Malgun Gothic', 10)
  $small = New-Object System.Drawing.Font('Malgun Gothic', 9)
  $gray = [System.Drawing.Color]::FromArgb(90, 90, 90)

  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Nihongo 타자연습 설치'
  $form.Font = $font
  $form.ClientSize = New-Object System.Drawing.Size(500, 392)
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.StartPosition = 'CenterScreen'
  $form.TopMost = $true
  $ico = Join-Path $PSScriptRoot 'nihongo.ico'
  if (Test-Path $ico) { $form.Icon = New-Object System.Drawing.Icon($ico) }

  function Add-Label([string]$text, [int]$x, [int]$y, [int]$h, $f, $color) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $text; $l.Font = $f
    $l.Location = New-Object System.Drawing.Point($x, $y)
    $l.Size = New-Object System.Drawing.Size((480 - $x), $h)
    if ($color) { $l.ForeColor = $color }
    $form.Controls.Add($l); return $l
  }
  function Add-Check([string]$text, [int]$y, [bool]$checked) {
    $c = New-Object System.Windows.Forms.CheckBox
    $c.Text = $text; $c.Checked = $checked
    $c.Location = New-Object System.Drawing.Point(20, $y)
    $c.Size = New-Object System.Drawing.Size(460, 26)
    $form.Controls.Add($c); return $c
  }

  [void](Add-Label '일본어 긴 글 타자연습을 이 컴퓨터에 설치합니다.' 20 18 24 $font $null)
  [void](Add-Label '앱에 필요한 것(Node, 꾸러미)은 자동으로 받습니다. 인터넷이 필요하고 몇 분 걸립니다.' 20 44 22 $small $gray)

  $cbShortcut = Add-Check '바탕화면과 시작 메뉴에 바로가기 만들기' 84 $true

  $cbDict = Add-Check '사전도 설치 (단어 뜻 보기 · 단어장 · 학습에 필요)' 124 (-not $DictInstalled)
  $dictNote = if ($DictInstalled) { '이미 설치되어 있습니다.' } else { '일일·일한·일영 사전을 인터넷에서 받습니다. 1분쯤 더 걸리고 디스크를 약 70MB 씁니다.' }
  [void](Add-Label $dictNote 38 152 24 $small $gray)
  if ($DictInstalled) { $cbDict.Enabled = $false }

  $cbIme = Add-Check 'Google 일본어 입력도 설치 (한자 변환까지 연습할 때)' 190 $false
  $imeNote = if ($ImeInstalled) {
    '이미 설치되어 있습니다.'
  } else {
    "로마자로 치는 기본 연습에는 필요 없습니다.`n" +
    "한자로 변환해 확정하는 'IME 모드'를 쓸 때, Windows 기본 입력기보다 변환이 낫습니다.`n" +
    "Google의 무료 프로그램이며, 설치 중 Windows가 허용 여부를 한 번 묻습니다."
  }
  [void](Add-Label $imeNote 38 218 66 $small $gray)
  if ($ImeInstalled) { $cbIme.Enabled = $false }

  $ok = New-Object System.Windows.Forms.Button
  $ok.Text = '설치'
  $ok.Size = New-Object System.Drawing.Size(110, 36)
  $ok.Location = New-Object System.Drawing.Point(254, 338)
  $ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
  $cancel = New-Object System.Windows.Forms.Button
  $cancel.Text = '취소'
  $cancel.Size = New-Object System.Drawing.Size(110, 36)
  $cancel.Location = New-Object System.Drawing.Point(372, 338)
  $cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
  $form.Controls.AddRange(@($ok, $cancel))
  $form.AcceptButton = $ok
  $form.CancelButton = $cancel

  if ($NoShow) { $n = $form.Controls.Count; $form.Dispose(); return @{ Controls = $n } }
  $r = $form.ShowDialog()
  $picked = @{ Shortcut = $cbShortcut.Checked; Dict = ($cbDict.Checked -and -not $DictInstalled); GoogleIme = ($cbIme.Checked -and -not $ImeInstalled) }
  $form.Dispose()
  if ($r -ne [System.Windows.Forms.DialogResult]::OK) { return $null }
  return $picked
}
