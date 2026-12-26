$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$outDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$api = 'http://127.0.0.1:51135/api/character-drawing-plan'
$houseLines = @(@(20,78),@(90,24),@(160,78),@(153,155),@(28,155),@(20,78),@(70,90),@(108,90),@(108,155),@(70,155),@(70,90),@(120,100),@(140,100),@(140,120),@(120,120),@(120,100))
$flowerLines = @(@(90,30),@(103,60),@(135,50),@(117,78),@(145,100),@(110,98),@(90,125),@(70,98),@(35,100),@(63,78),@(45,50),@(77,60),@(90,30),@(90,125),@(90,165),@(90,125),@(90,140),@(66,128),@(52,140),@(90,150),@(90,150),@(117,132),@(132,145),@(90,160))
$abstractLines = @(@(25,125),@(42,95),@(62,110),@(78,70),@(96,105),@(112,55),@(134,90),@(160,62),@(43,42),@(45,42),@(47,42),@(105,35),@(107,35),@(109,35),@(150,135),@(152,135),@(154,135))
$phases = @('IDENTITY','GIFT_MISUNDERSTANDING','CO_CREATION','FREE_PAUSE','CHARACTER_RECALL')
$cases = @(
  @{ drawing='house'; label='房子与门窗'; memory='刚提交'; summary='The child just submitted a drawing of a small house with a roof, walls, door and window. Make a distinct friendly response drawing that refers to the house.'; strokes='player: house roof, walls, door, window'; lines=$houseLines; phases=$phases },
  @{ drawing='flower'; label='花束礼物'; memory='角色曾经回应'; summary='The child offered a flower drawing. Earlier the character misunderstood it as a sun, then the child added a stem and leaves. Remember the misunderstanding gently and draw a meaningful response.'; strokes='player: flower petals, stem, two leaves'; lines=$flowerLines; phases=@('GIFT_MISUNDERSTANDING','CHARACTER_RECALL') },
  @{ drawing='abstract'; label='抽象曲线与点'; memory='共同创作后强记忆'; summary='The child and character drew together. The child added a wandering curve and three dots to the shared picture. Draw a new concrete little creature that echoes the curve and uses the three dots as meaningful details.'; strokes='player: one winding curve and three separate dots'; lines=$abstractLines; phases=@('CO_CREATION','CHARACTER_RECALL') }
)
$results = [System.Collections.Generic.List[object]]::new()
$index = 1
foreach ($case in $cases) {
  $bmp = [Drawing.Bitmap]::new(180,180); $g = [Drawing.Graphics]::FromImage($bmp)
  $g.Clear([Drawing.Color]::FromArgb(255,255,253,246))
  $pen = [Drawing.Pen]::new([Drawing.Color]::FromArgb(255,43,43,43),4)
  $pen.StartCap=[Drawing.Drawing2D.LineCap]::Round; $pen.EndCap=[Drawing.Drawing2D.LineCap]::Round; $pen.LineJoin=[Drawing.Drawing2D.LineJoin]::Round
  for ($i=0; $i -lt $case.lines.Count; $i+=2) { if ($i+1 -lt $case.lines.Count) { $g.DrawLine($pen,[Drawing.Point]::new($case.lines[$i][0],$case.lines[$i][1]),[Drawing.Point]::new($case.lines[$i+1][0],$case.lines[$i+1][1])) } }
  $stream=[IO.MemoryStream]::new(); $bmp.Save($stream,[Drawing.Imaging.ImageFormat]::Png); $image=[Convert]::ToBase64String($stream.ToArray())
  foreach ($phase in $case.phases) {
    $id='drawing-plan-'+$index; $memoryId=if($phase -eq 'CHARACTER_RECALL'){'m-1'}else{'m-live-e-'+$index}
    $body=@{request_id=$id;session_id='run-001';phase_id=$phase;canvas_revision=1;memory_id=$memoryId;evidence_event_ids=@('e-1');memory_summary=$case.summary;canvas_image_base64=$image;stroke_summary=$case.strokes}|ConvertTo-Json -Depth 5 -Compress
    $started=[DateTimeOffset]::UtcNow
    try { $plan=Invoke-RestMethod -Uri $api -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 300; $result=@{case_id=('case-{0:d2}' -f $index);drawing=$case.drawing;memory_condition=$case.memory;phase=$phase;status='live_plan_received';duration_ms=[int]([DateTimeOffset]::UtcNow-$started).TotalMilliseconds;request=$body;plan=$plan} }
    catch { $message=$_.ErrorDetails.Message; if(-not $message){$message=$_.Exception.Message}; $result=@{case_id=('case-{0:d2}' -f $index);drawing=$case.drawing;memory_condition=$case.memory;phase=$phase;status='live_plan_failed';duration_ms=[int]([DateTimeOffset]::UtcNow-$started).TotalMilliseconds;request=$body;error=$message} }
    $results.Add($result); $index++; Write-Output ("{0} {1} {2} {3}ms" -f $result.case_id,$phase,$result.status,$result.duration_ms)
  }
  $pen.Dispose();$g.Dispose();$bmp.Dispose();$stream.Dispose()
}
$results|ConvertTo-Json -Depth 30|Set-Content -Encoding utf8 (Join-Path $outDir 'results.json')
$ok=@($results|Where-Object{$_.status -eq 'live_plan_received'} | ForEach-Object { [pscustomobject]@{ duration_ms = $_['duration_ms'] } })
if($ok.Count -gt 0){
  $stats=$ok|Measure-Object -Property duration_ms -Average -Minimum -Maximum
  Write-Output ("SUMMARY ok={0}/{1} avg={2}ms min={3}ms max={4}ms" -f $ok.Count,$results.Count,[math]::Round($stats.Average,0),$stats.Minimum,$stats.Maximum)
}
