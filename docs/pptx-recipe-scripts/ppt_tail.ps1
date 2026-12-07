param([string]$Path, [int]$Slide)
$app = New-Object -ComObject PowerPoint.Application
try {
  $pres = $app.Presentations.Open($Path, $true, $false, $false)
  $s = $pres.Slides.Item($Slide)
  $n = $s.Shapes.Count
  for ($i = [Math]::Max(1, $n - 12); $i -le $n; $i++) {
    $sh = $s.Shapes.Item($i); $t = ""; if ($sh.HasTextFrame) { $t = $sh.TextFrame.TextRange.Text }
    "{0} {1} | '{2}' | ({3},{4}) {5}x{6}" -f $i, $sh.Name, $t, [int]$sh.Left, [int]$sh.Top, [int]$sh.Width, [int]$sh.Height
  }
  foreach ($e in $s.TimeLine.MainSequence) { if ($e.Index -gt $s.TimeLine.MainSequence.Count - 8) { "effect {0} {1} type={2} delay={3} dur={4} beh={5}" -f $e.Index, $e.Shape.Name, $e.EffectType, $e.Timing.TriggerDelayTime, $e.Timing.Duration, $e.Behaviors.Count } }
  $pres.Close()
} finally { $app.Quit() }
