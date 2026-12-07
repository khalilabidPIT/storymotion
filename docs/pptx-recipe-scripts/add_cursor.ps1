param([string]$In, [string]$Out, [string]$Png)
$app = New-Object -ComObject PowerPoint.Application
try {
  $pres = $app.Presentations.Open($In, $false, $false, $false)
  $W = $pres.PageSetup.SlideWidth; $H = $pres.PageSetup.SlideHeight
  $k = $W / 1600.0   # points per stage pixel

  function Seq($n) { return ,($pres.Slides.Item($n).TimeLine.MainSequence) }
  function Fx($seq, $shape, $type, $delay, $dur, $exit = $false) {
    $e = $seq.AddEffect($shape, $type, 0, 2); $e.Timing.TriggerDelayTime = $delay; $e.Timing.Duration = $dur
    if ($exit) { $e.Exit = -1 }
    return $e
  }
  function DropFx($seq, $shape) {
    for ($i = $seq.Count; $i -ge 1; $i--) { if ($seq.Item($i).Shape.Name -eq $shape.Name) { $seq.Item($i).Delete() } }
  }
  function PxName($sl, $pred) { foreach ($sh in $sl.Shapes) { if (& $pred $sh) { $sh } } }
  function CountUp($sl, $text, $values, $t0, $step) {
    $seq = $sl.TimeLine.MainSequence
    foreach ($sh in @($sl.Shapes)) {
      if ($sh.HasTextFrame -and $sh.TextFrame.TextRange.Text -eq $text) {
        DropFx $seq $sh
        for ($i = 0; $i -lt $values.Count; $i++) {
          $d = $sh.Duplicate(); $c = $d.Item(1); $c.Left = $sh.Left; $c.Top = $sh.Top
          $c.TextFrame.TextRange.Text = $values[$i]; $c.Name = "Count " + $text + " " + $i
          Fx $seq $c 10 ($t0 + $i * $step) 0.1 | Out-Null
          Fx $seq $c 10 ($t0 + ($i + 1) * $step) 0.1 $true | Out-Null
        }
        Fx $seq $sh 10 ($t0 + $values.Count * $step) 0.25 | Out-Null
      }
    }
  }
  function Pulse($sl, $cx, $cy, $d, $label, $t, $dur, $keep = $false) {
    $seq = $sl.TimeLine.MainSequence
    $c = $sl.Shapes.AddShape(9, ($cx - $d / 2) * $k, ($cy - $d / 2) * $k, $d * $k, $d * $k)
    $c.Fill.ForeColor.RGB = 0xCBE000; $c.Line.ForeColor.RGB = 0xFFFFFF; $c.Line.Weight = 1.25
    $c.TextFrame.TextRange.Text = $label; $c.TextFrame.TextRange.Font.Size = 8; $c.TextFrame.TextRange.Font.Bold = -1
    $c.TextFrame.TextRange.Font.Color.RGB = 0x783A00; $c.TextFrame.MarginLeft = 0; $c.TextFrame.MarginRight = 0; $c.TextFrame.MarginTop = 0; $c.TextFrame.MarginBottom = 0
    $c.TextFrame.WordWrap = 0; $c.Name = "Step lit " + $label
    Fx $seq $c 10 $t 0.2 | Out-Null
    if (-not $keep) { Fx $seq $c 10 ($t + $dur) 0.2 $true | Out-Null }
  }

  # ---- section slides 2 and 7: big outlined number + small label ----
  foreach ($pair in @(@(2, "01"), @(7, "02"))) {
    $sl = $pres.Slides.Item($pair[0])
    $tb = $sl.Shapes.AddTextbox(1, 1110 * $k, 190 * $k, 440 * $k, 480 * $k); $tb.Name = "Section number"
    $tb.TextFrame.WordWrap = -1
    $r = $tb.TextFrame2.TextRange; $r.Text = $pair[1]
    $r.Font.Name = "Arial"; $r.Font.Bold = -1; $r.Font.Size = 330 * $k; $r.ParagraphFormat.Alignment = 1
    $r.Font.Fill.Visible = 0; $r.Font.Line.Visible = -1; $r.Font.Line.ForeColor.RGB = 0xFFD87F; $r.Font.Line.Weight = 2.25
    $tb.TextFrame2.VerticalAnchor = 3
    Fx (Seq $pair[0]) $tb 10 0.3 0.9 | Out-Null
    foreach ($sh in $sl.Shapes) { if ($sh.HasTextFrame -and $sh.Name -notmatch 'Section' -and $sh.TextFrame.TextRange.Text -match 'Knowledge|Migration Engine') { $sh.Width = 1000 * $k } }
  }
  foreach ($sh in $pres.Slides.Item(2).Shapes) { if ($sh.HasTextFrame -and $sh.TextFrame.TextRange.Text -match 'SECTION 01|Section 01') { $sh.Copy(); $new = $pres.Slides.Item(7).Shapes.Paste()
      $new.Item(1).TextFrame.TextRange.Text = $sh.TextFrame.TextRange.Text -replace '01', '02'; $new.Item(1).Left = $sh.Left; $new.Item(1).Top = $sh.Top
      Fx (Seq 7) $new.Item(1) 10 0.1 0.8 | Out-Null; break } }

  # ---- slide 3 : like the HTML ----
  $s3 = $pres.Slides.Item(3); $q3 = Seq 3
  foreach ($sh in @($s3.Shapes)) {
    $wpx = $sh.Width / $k; $hpx = $sh.Height / $k
    if ($sh.Type -eq 1 -and $hpx -le 7 -and $wpx -gt 80 -and $wpx -lt 140) {          # the TIME / COST bars fill left to right
      DropFx $q3 $sh; $e = Fx $q3 $sh 22 1.0 1.8; $e.EffectParameters.Direction = 4
    }
  }
  # gauge arcs: the exported pictures draw a (nearly) full ring, so they are replaced by native arcs of the right length
  $arcs = @()
  foreach ($e in @($q3)) { $sh = $e.Shape
    if ($sh.Type -eq 28 -and $e.EffectType -eq 22 -and [Math]::Abs($sh.Width / $k - 74) -lt 3) { $arcs += $sh } }
  $arcs = @($arcs | Sort-Object { $_.Top })
  $vals = @(0.35, 0.30); $cols = @(0x0057F9, 0xDBAB12)       # orange F95700, cyan 12ABDB (BGR)
  for ($i = 0; $i -lt $arcs.Count -and $i -lt 2; $i++) {
    $o = $arcs[$i]
    $rad = $o.Width * 33.0 / 80.0; $cx = $o.Left + $o.Width / 2; $cy = $o.Top + $o.Height / 2
    DropFx $q3 $o; $o.Delete()
    $n = 48; $sweep = 2 * [Math]::PI * $vals[$i]
    $fb = $s3.Shapes.BuildFreeform(1, $cx, $cy - $rad)
    for ($j = 1; $j -le $n; $j++) { $t = -[Math]::PI / 2 + $sweep * $j / $n; $fb.AddNodes(0, 0, $cx + $rad * [Math]::Cos($t), $cy + $rad * [Math]::Sin($t)) }
    $a = $fb.ConvertToShape(); $a.Name = "Gauge arc " + $i
    $a.Fill.Visible = 0; $a.Line.ForeColor.RGB = $cols[$i]; $a.Line.Weight = 5.5 * $k
    Fx $q3 $a 21 1.0 1.8 | Out-Null
  }
  foreach ($sh in @($s3.Shapes)) {                                                              # progress line grows under the steps
    $wpx = $sh.Width / $k
    if ($wpx -gt 1100 -and $wpx -lt 1200 -and $sh.Height / $k -lt 4) { $e = Fx $q3 $sh 22 0.9 3.0; $e.EffectParameters.Direction = 4 }
  }
  $cxs = @(218, 509, 800, 1091, 1382)
  for ($i = 0; $i -lt 5; $i++) { Pulse $s3 $cxs[$i] 708 46 ([string]($i + 1)) (1.2 + $i * 0.6) 0.7 }
  # label fixes (the two small texts overlapped / wrapped)
  foreach ($sh in $s3.Shapes) { if ($sh.HasTextFrame) { $t = $sh.TextFrame.TextRange.Text
    if ($t -match '^TWO FUNCTIONS') { $first = $sh }
    if ($t -match '^knowledge & context graph underneath') { $sub = $sh }
    if ($t -match '^WHY IT MATTERS') { $sh.TextFrame.WordWrap = 0; $sh.TextFrame2.TextRange.Font.Spacing = 1 } } }
  foreach ($sh in $s3.Shapes) { if ($sh.HasTextFrame -and $sh.TextFrame.TextRange.Text -like 'knowledge & context graph underneath*') { try { $sh.IncrementLeft(26 * $k) } catch { "shift skipped: $_" } } }

  # ---- slide 4 : hopping dots on the arrows, a dot travelling the feedback line ----
  $s4 = $pres.Slides.Item(4); $q4 = Seq 4; $n = 0
  foreach ($sh in @($s4.Shapes)) {
    $wpx = $sh.Width / $k; $hpx = $sh.Height / $k; $ypx = $sh.Top / $k
    if ($sh.Type -eq 1 -and $wpx -ge 7 -and $wpx -le 9 -and $hpx -le 9 -and $ypx -gt 355 -and $ypx -lt 368) {
      $m = Fx $q4 $sh 0 (1.4 + $n * 0.3) 1.4
      $b = $m.Behaviors.Add(1); $b.MotionEffect.Path = "M 0 0 L 0.0170 0 E"; $m.Timing.RepeatCount = 5; $m.Timing.Duration = 1.0
      $n++
    }
    if ($sh.Type -eq 1 -and $wpx -ge 8 -and $wpx -le 10 -and $ypx -gt 505 -and $ypx -lt 515 -and ($sh.Left / $k) -gt 1300) {
      $m = Fx $q4 $sh 0 1.8 4.5
      $b = $m.Behaviors.Add(1); $b.MotionEffect.Path = ("M 0 0 L {0:0.0000} 0 E" -f (-(1367 - 240) / 1600.0)); $m.Timing.RepeatCount = 2; $m.Timing.Duration = 4.5
    }
  }

  # ---- slide 10 : 61 counts up ----

  # ---- slide 6 : buttons, cursor click, the five learning-loop steps ----
  $s = $pres.Slides.Item(6); $seq = Seq 6
  $bx = 734; $bw = 100; $bh = 23
  function Btn($name, $y, $text, $fill, $line, $fg) {
    $b = $s.Shapes.AddShape(5, $bx * $k, $y * $k, $bw * $k, $bh * $k); $b.Name = $name
    $b.Adjustments.Item(1) = 0.5
    if ($line -ne $null) { $b.Line.ForeColor.RGB = $line; $b.Line.Weight = 1.25 } else { $b.Line.Visible = 0 }
    $b.Fill.ForeColor.RGB = $fill
    $b.TextFrame.WordWrap = 0; $b.TextFrame.MarginLeft = 0; $b.TextFrame.MarginRight = 0; $b.TextFrame.MarginTop = 0; $b.TextFrame.MarginBottom = 0
    $b.TextFrame.TextRange.Text = $text; $b.TextFrame.TextRange.Font.Size = 6.5; $b.TextFrame.TextRange.Font.Bold = -1
    $b.TextFrame.TextRange.Font.Color.RGB = $fg; $b.TextFrame.TextRange.Font.Name = "Ubuntu"; $b.TextFrame.TextRange.ParagraphFormat.Alignment = 2
    $b.TextFrame.VerticalAnchor = 3
    return $b
  }
  $ap = Btn "Approve button" 405 "Approve" 0xAB5700 $null 0xFFFFFF
  $co = Btn "Correct button" 434 "Correct" 0xFFFFFF 0xAB5700 0xAB5700
  foreach ($b in @($ap, $co)) { Fx $seq $b 10 1.4 0.5 | Out-Null }
  $pill = Btn "Approved pill" 418 (([string][char]0x2713) + " Approved") 0x8A870F $null 0xFFFFFF
  $pill.Height = 26 * $k

  # cursor: starts below the slide (never visible before its turn), glides up to Approve
  $sx = 860; $sy = 940; $tx = 780; $ty = 413
  $pic = $s.Shapes.AddPicture($Png, 0, -1, $sx * $k, $sy * $k, 14, 16); $pic.Name = "Cursor"
  Fx $seq $pic 10 2.6 0.3 | Out-Null
  $mv = Fx $seq $pic 0 2.6 1.5
  $b = $mv.Behaviors.Add(1)
  $b.MotionEffect.Path = ("M 0 0 L {0:0.0000} {1:0.0000} E" -f ((($tx - $sx) * $k) / $W), ((($ty - $sy) * $k) / $H))
  $mv.Timing.Duration = 1.5
  $r2 = 20
  $ring = $s.Shapes.AddShape(9, 784 * $k - $r2 / 2, 417 * $k - $r2 / 2, $r2, $r2)
  $ring.Name = "Click ripple"; $ring.Fill.Visible = 0; $ring.Line.ForeColor.RGB = 0xB35700; $ring.Line.Weight = 2.25
  Fx $seq $ring 10 4.15 0.15 | Out-Null; Fx $seq $ring 10 4.3 0.35 $true | Out-Null
  foreach ($x in @($ap, $co)) { Fx $seq $x 10 4.6 0.2 $true | Out-Null }
  Fx $seq $pill 10 4.7 0.4 | Out-Null

  # the five steps of the learning loop light up one after another (twice)
  $nodes = @(@(1207, 627), @(1270, 672), @(1246, 747), @(1168, 747), @(1143, 672))
  for ($i = 0; $i -lt 5; $i++) { Pulse $s $nodes[$i][0] $nodes[$i][1] 24 ([string]($i + 1)) (2.0 + $i * 0.9) 0.7 $true }

  $pres.SaveAs($Out, 24); $pres.Close()
  "saved $Out"
} finally { $app.Quit() }
