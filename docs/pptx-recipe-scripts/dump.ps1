param([string]$Path, [int]$Slide, [string]$Out)
$app = New-Object -ComObject PowerPoint.Application
try {
  $pres = $app.Presentations.Open($Path, $true, $false, $false)
  $s = $pres.Slides.Item($Slide)
  $k = 1600.0 / $pres.PageSetup.SlideWidth
  $eff = @{}
  foreach ($e in $s.TimeLine.MainSequence) { $eff[$e.Shape.Name] = "{0}@{1:0.00}+{2:0.00}" -f $e.EffectType, $e.Timing.TriggerDelayTime, $e.Timing.Duration }
  $lines = @()
  $i = 0
  foreach ($sh in $s.Shapes) {
    $i++
    $t = ""; if ($sh.HasTextFrame) { $t = $sh.TextFrame.TextRange.Text; if ($t.Length -gt 28) { $t = $t.Substring(0, 28) } }
    $lines += ("{0,3} {1,-30} t={2,2} px=({3},{4}) {5}x{6} eff={7} '{8}'" -f $i, $sh.Name, $sh.Type, [int]($sh.Left * $k), [int]($sh.Top * $k), [int]($sh.Width * $k), [int]($sh.Height * $k), $eff[$sh.Name], $t)
  }
  $lines | Set-Content -Path $Out -Encoding utf8
  $pres.Close()
} finally { $app.Quit() }
