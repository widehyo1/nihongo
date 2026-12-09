# 설치 선택 창 (setup.ps1이 부른다). 이 파일은 UTF-8(BOM)로 저장해야 한글이 깨지지 않는다.
# 돌려주는 값: @{ Shortcut = [bool]; Dict = [bool]; GoogleIme = [bool] }, 취소하면 $null. -NoShow는 창을 만들기만 한다(시험용).
function Show-SetupOptions([bool]$ImeInstalled, [bool]$DictInstalled, [switch]$NoShow) {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $font = New-Object System.Drawing.Font('Malgun Gothic', 10)
  $small = New-Object System.Drawing.Font('Malgun Gothic', 9)
  $gray = [System.Drawing.Color]::FromArgb(90, 90, 90)

  $W = 520          # 창 안쪽 폭
  $pad = 20
  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Nihongo 타자연습 설치'
  $form.Font = $font
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.StartPosition = 'CenterScreen'
  $form.TopMost = $true
  $ico = Join-Path $PSScriptRoot 'nihongo.ico'
  if (Test-Path $ico) { $form.Icon = New-Object System.Drawing.Icon($ico) }

  # 위에서 아래로 쌓는다. 글이 길어 줄이 바뀌면 그만큼 아래로 밀리므로 잘리지 않는다(높이를 고정하지 않는다)
  $script:y = 18
  function Add-Text([string]$text, [int]$x, $f, $color, [int]$gap) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $text; $l.Font = $f
    $l.AutoSize = $true
    $l.MaximumSize = New-Object System.Drawing.Size(($W - $x - $pad), 0)
    $l.Location = New-Object System.Drawing.Point($x, $script:y)
    if ($color) { $l.ForeColor = $color }
    $form.Controls.Add($l)
    $script:y += $l.PreferredSize.Height + $gap
  }
  function Add-Check([string]$text, [bool]$checked) {
    $c = New-Object System.Windows.Forms.CheckBox
    $c.Text = $text; $c.Checked = $checked
    $c.AutoSize = $true
    $c.MaximumSize = New-Object System.Drawing.Size(($W - 2 * $pad), 0)
    $c.Location = New-Object System.Drawing.Point($pad, $script:y)
    $form.Controls.Add($c)
    $script:y += $c.PreferredSize.Height + 2
    return $c
  }

  Add-Text '일본어 긴 글 타자연습을 이 컴퓨터에 설치합니다.' $pad $font $null 4
  Add-Text '필요한 것은 자동으로 받습니다. 인터넷이 필요하고 몇 분 걸립니다.' $pad $small $gray 18

  $cbShortcut = Add-Check '바탕화면과 시작 메뉴에 바로가기 만들기' $true
  $script:y += 14

  $cbDict = Add-Check '사전도 설치 (단어 뜻 보기 · 단어장 · 학습에 필요)' (-not $DictInstalled)
  $dictNote = if ($DictInstalled) { '이미 설치되어 있습니다.' } else { '일일·일한·일영 사전을 받습니다. 1분쯤 더 걸리고 약 70MB를 씁니다.' }
  Add-Text $dictNote 38 $small $gray 14
  if ($DictInstalled) { $cbDict.Enabled = $false }

  $cbIme = Add-Check 'Google 일본어 입력도 설치 (한자 변환까지 연습할 때)' $false
  $imeNote = if ($ImeInstalled) {
    '이미 설치되어 있습니다.'
  } else {
    "로마자로 치는 기본 연습에는 필요 없습니다. 한자로 변환해 확정하는 'IME 모드'를 쓸 때, Windows 기본 입력기보다 변환이 낫습니다. " +
    'Google의 무료 프로그램이며, 설치 중 Windows가 허용 여부를 한 번 묻습니다.'
  }
  Add-Text $imeNote 38 $small $gray 22
  if ($ImeInstalled) { $cbIme.Enabled = $false }

  $ok = New-Object System.Windows.Forms.Button
  $ok.Text = '설치'
  $ok.Size = New-Object System.Drawing.Size(110, 36)
  $ok.Location = New-Object System.Drawing.Point(($W - $pad - 228), $script:y)
  $ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
  $cancel = New-Object System.Windows.Forms.Button
  $cancel.Text = '취소'
  $cancel.Size = New-Object System.Drawing.Size(110, 36)
  $cancel.Location = New-Object System.Drawing.Point(($W - $pad - 110), $script:y)
  $cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
  $form.Controls.AddRange(@($ok, $cancel))
  $form.AcceptButton = $ok
  $form.CancelButton = $cancel
  $form.ClientSize = New-Object System.Drawing.Size($W, ($script:y + 36 + 18))

  if ($NoShow) {
    # 시험용: 화면 밖에 잠깐 띄워 그림으로 남긴다. 잘린 글자가 있으면 Clipped에 그 글이 들어간다
    $form.StartPosition = 'Manual'
    $form.Location = New-Object System.Drawing.Point(-4000, -4000)
    $form.ShowInTaskbar = $false
    $form.Show()
    [System.Windows.Forms.Application]::DoEvents()
    $clipped = @($form.Controls | Where-Object { ($_ -is [System.Windows.Forms.Label] -or $_ -is [System.Windows.Forms.CheckBox]) -and ($_.Height -lt $_.PreferredSize.Height -or $_.Width -lt $_.PreferredSize.Width -or $_.Right -gt $form.ClientSize.Width -or $_.Bottom -gt $form.ClientSize.Height) } | ForEach-Object { $_.Text })
    $shot = $null
    if ($env:NIHONGO_OPTIONS_SHOT) {
      $bmp = New-Object System.Drawing.Bitmap($form.Width, $form.Height)
      $form.DrawToBitmap($bmp, (New-Object System.Drawing.Rectangle(0, 0, $form.Width, $form.Height)))
      $bmp.Save($env:NIHONGO_OPTIONS_SHOT); $bmp.Dispose(); $shot = $env:NIHONGO_OPTIONS_SHOT
    }
    $form.Hide()
    $n = $form.Controls.Count; $size = "$($form.ClientSize.Width)x$($form.ClientSize.Height)"; $form.Dispose()
    return @{ Controls = $n; Clipped = $clipped; Size = $size; Shot = $shot }
  }
  $r = $form.ShowDialog()
  $picked = @{ Shortcut = $cbShortcut.Checked; Dict = ($cbDict.Checked -and -not $DictInstalled); GoogleIme = ($cbIme.Checked -and -not $ImeInstalled) }
  $form.Dispose()
  if ($r -ne [System.Windows.Forms.DialogResult]::OK) { return $null }
  return $picked
}
