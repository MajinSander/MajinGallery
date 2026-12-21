# Captures a real animated window with MajinStream and checks that frames keep
# flowing, with the control panel minimized and with it on screen.
param([Parameter(Mandatory)][string]$Exe, [string]$Card)
$ErrorActionPreference = 'Stop'
$statusPath = Join-Path $env:APPDATA 'MajinStream\status.json'
$failures = 0

$window = @'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$form = New-Object Windows.Forms.Form
$form.Text = 'Juego de prueba'
$form.ClientSize = '800,600'
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 15
$script:n = 0
$timer.Add_Tick({ $script:n = ($script:n + 5) % 256; $form.BackColor = [Drawing.Color]::FromArgb($script:n, 80, 200) })
$timer.Start()
[Windows.Forms.Application]::Run($form)
'@
$script = Join-Path ([IO.Path]::GetTempPath()) 'majinstream-window.ps1'
Set-Content $script $window -Encoding utf8
$game = Start-Process pwsh -ArgumentList '-NoProfile', '-WindowStyle', 'Hidden', '-File', $script -PassThru

function Measure-Stream($name) {
  # The first readings include the start-up.
  Start-Sleep 4
  $fps = @()
  foreach ($i in 1..4) {
    Start-Process $Exe -ArgumentList '--status' -Wait # Writes the status now
    Start-Sleep 1
    $script:s = Get-Content $statusPath -Raw | ConvertFrom-Json
    $fps += $s.fps
  }
  $low = ($fps | Measure-Object -Minimum).Minimum
  if ($s.capturing -and $low -ge 15) { "PASS ${name}: fps $($fps -join ', ')" }
  else { $script:failures++; "FAIL ${name}: capturing=$($s.capturing) source=$($s.source) error=$($s.error) fps $($fps -join ', ')" }
}

Remove-Item $statusPath -ErrorAction SilentlyContinue
$app = Start-Process $Exe -ArgumentList '--minimized' -PassThru
try {
  # The window can take a while to open on a cold machine: ask until it's captured.
  foreach ($i in 1..15) {
    Start-Process $Exe -ArgumentList '--game=pwsh.exe' -Wait
    Start-Sleep 1
    if ((Test-Path $statusPath) -and (Get-Content $statusPath -Raw | ConvertFrom-Json).capturing) { break }
  }
  Measure-Stream 'panel minimized'
  Start-Process $Exe -ArgumentList '--show' -Wait
  Measure-Stream 'panel on screen'
  if ($Card) {
    Start-Process $Exe -ArgumentList "`"--card=$Card`"" -Wait
    $game.Kill() # Drawn by the same CPU that stands in for the GPU here
    Measure-Stream 'capture card'
    if ($s.source -ne $Card) { $failures++; "FAIL the card is not the source: $($s.source)" }
    if ($s.hdrContent -and [Math]::Abs($s.measuredPeakNits - 600) -lt 15) { "PASS the card's HDR brightness is read: $($s.measuredPeakNits) nits" }
    else { $failures++; "FAIL the card's HDR brightness: hdr=$($s.hdrContent) peak=$($s.measuredPeakNits)" }
    Get-Content (Join-Path $env:APPDATA 'MajinStream\capturadora.txt') -ErrorAction SilentlyContinue
  }
  Start-Process $Exe -ArgumentList '--quit' -Wait
  if (-not $app.WaitForExit(10000)) { $failures++; 'FAIL MajinStream did not close' }
}
finally {
  foreach ($p in $app, $game) { if (-not $p.HasExited) { $p.Kill() } }
}
"$failures failures"
exit $failures
