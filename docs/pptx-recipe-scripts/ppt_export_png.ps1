param([string]$Path, [string]$OutDir, [int[]]$Slides)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$app = New-Object -ComObject PowerPoint.Application
try {
  $pres = $app.Presentations.Open($Path, $true, $false, $false)
  foreach ($i in $Slides) { $pres.Slides.Item($i).Export((Join-Path $OutDir ("s$i.png")), "PNG", 1600, 900) }
  $pres.Close()
} finally { $app.Quit() }
