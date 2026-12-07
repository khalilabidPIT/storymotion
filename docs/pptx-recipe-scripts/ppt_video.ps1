param([string]$File, [int]$Slide, [string]$Out, [int]$Seconds = 14)
$ppt = New-Object -ComObject PowerPoint.Application
try {
  $p = $ppt.Presentations.Open($File, -1, -1, 0)   # read-only, untitled copy
  for ($k = $p.Slides.Count; $k -ge 1; $k--) { if ($k -ne $Slide) { $p.Slides.Item($k).Delete() } }
  $p.Slides.Item(1).SlideShowTransition.AdvanceOnTime = -1
  $p.Slides.Item(1).SlideShowTransition.AdvanceTime = $Seconds
  # CreateVideo(FileName, UseTimingsAndNarrations, DefaultSlideDuration, VertResolution, FramesPerSecond, Quality)
  $p.CreateVideo($Out, -1, $Seconds, 720, 10, 60)
  $deadline = (Get-Date).AddMinutes(8)
  while ($p.CreateVideoStatus -eq 1 -or $p.CreateVideoStatus -eq 2) {
    if ((Get-Date) -gt $deadline) { throw "video timed out" }
    Start-Sleep -Seconds 2
  }
  "status $($p.CreateVideoStatus); size $((Get-Item $Out).Length) bytes"
  $p.Close()
} finally { $ppt.Quit() }
