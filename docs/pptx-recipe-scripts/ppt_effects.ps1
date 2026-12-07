param([string]$Path)
$app = New-Object -ComObject PowerPoint.Application
try {
  $pres = $app.Presentations.Open($Path, $true, $false, $false)
  foreach ($s in $pres.Slides) {
    $seq = $s.TimeLine.MainSequence
    $types = @{}
    foreach ($e in $seq) { $k = "$($e.EffectType)"; if ($types.ContainsKey($k)) { $types[$k]++ } else { $types[$k] = 1 } }
    $last = 0; foreach ($e in $seq) { $t = $e.Timing.TriggerDelayTime + $e.Timing.Duration; if ($t -gt $last) { $last = $t } }
    "{0,2}: {1,4} effects  shapes={2,3}  trans={3}  {4}" -f $s.SlideIndex, $seq.Count, $s.Shapes.Count, $s.SlideShowTransition.EntryEffect, (($types.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 5 | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ', ')
  }
  $pres.Close()
} finally { $app.Quit() }
