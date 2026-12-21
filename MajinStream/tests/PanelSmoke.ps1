# Checks that the control panel really appears on the screen while nothing is
# being streamed: the picture on the monitor, not the one the app drew.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
}
'@

# The panel hides from captures by default, so this one needs that turned off.
$dir = Join-Path $env:APPDATA 'MajinStream'
$ini = Join-Path $dir 'settings.ini'
if (Test-Path $ini) { throw "This test replaces $ini and there is one already" }
New-Item $dir -ItemType Directory -Force | Out-Null
Set-Content $ini "[Stream]`r`nHidePanelFromCapture=0" -Encoding unicode

$app = Start-Process $Exe -PassThru
$colours = 0
try {
  Start-Sleep 5
  $panel = [Win]::FindWindow('MajinStreamPanel', [NullString]::Value)
  if ($panel -eq [IntPtr]::Zero) { throw 'The panel window was not found' }
  # On top (without activating it), so nothing else is measured.
  [Win]::SetWindowPos($panel, [IntPtr](-1), 0, 0, 0, 0, 0x13) | Out-Null
  Start-Sleep 2
  $r = New-Object Win+Rect
  [Win]::GetWindowRect($panel, [ref]$r) | Out-Null
  # Below the title bar, which Windows draws, and inside the borders.
  $w = [Math]::Min($r.R - $r.L, 900) - 40; $h = [Math]::Min($r.B - $r.T, 600) - 60
  $shot = New-Object Drawing.Bitmap $w, $h
  $g = [Drawing.Graphics]::FromImage($shot)
  $g.CopyFromScreen($r.L + 20, $r.T + 40, 0, 0, $shot.Size)
  $seen = @{}
  for ($y = 0; $y -lt $h; $y += 4) { for ($x = 0; $x -lt $w; $x += 4) { $seen[$shot.GetPixel($x, $y).ToArgb()] = 1 } }
  $colours = $seen.Count
}
finally {
  if (-not $app.HasExited) { $app.Kill(); $app.WaitForExit() }
  Remove-Item $ini
}
if ($colours -ge 20) { "PASS the idle panel is on the screen: $colours colours" }
else { "FAIL the idle panel is blank: $colours colours"; exit 1 }
