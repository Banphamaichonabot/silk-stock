# SilkCopy: คัดลอกรูปจากแอปคลังเป็น "ไฟล์" ลงคลิปบอร์ด Windows (เหมือนกด Ctrl+C ไฟล์ใน Explorer)
# แอปคลังดาวน์โหลดรูปเป็น silk-<token>-1.jpg, -2.jpg ... ลงโฟลเดอร์ Downloads แล้วเรียก silkcopy:copy?t=<token>&n=<จำนวน>
# สคริปต์นี้รอให้ไฟล์ครบ ย้ายไปเก็บที่ Pictures\SilkCopy แล้วใส่ทั้งหมดลงคลิปบอร์ดทีเดียว จากนั้นกด Ctrl+V ในแชทได้เลย
param([string]$Url = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
function Note($msg, $icon = 'Info') {
  try { $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true
    $n.ShowBalloonTip(4000, 'SilkCopy', $msg, $icon); Start-Sleep -Seconds 5; $n.Dispose() } catch {}
}
if ($Url -notmatch '^silkcopy:(//)?copy\?') { exit 1 }
$q = @{}; foreach ($kv in ($Url -split '\?', 2)[1] -split '&') { $p = $kv -split '=', 2; if ($p.Count -eq 2) { $q[$p[0]] = [uri]::UnescapeDataString($p[1]) } }
$t = "$($q['t'])"; $n = 0; [int]::TryParse("$($q['n'])", [ref]$n) | Out-Null
if ($t -notmatch '^[a-z0-9]{6,24}$' -or $n -lt 1 -or $n -gt 40) { exit 1 }
$dl = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path
$dir = Join-Path ([Environment]::GetFolderPath('MyPictures')) 'SilkCopy'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
# ล้างไฟล์เก่าเกิน 2 วัน
Get-ChildItem $dir -Filter 'silk-*' -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-2) } | Remove-Item -Force -ErrorAction SilentlyContinue
$deadline = (Get-Date).AddSeconds(25); $files = @()
while ((Get-Date) -lt $deadline) {
  $files = @(Get-ChildItem $dl -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "^silk-$t-(\d+)( \(\d+\))?\.(jpg|jpeg|png)$" })
  $busy = @(Get-ChildItem $dl -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*silk-$t-*" -and $_.Extension -in '.crdownload', '.partial', '.tmp' })
  if ($files.Count -ge $n -and $busy.Count -eq 0) { break }
  Start-Sleep -Milliseconds 300
}
if ($files.Count -eq 0) { Note 'ไม่พบรูปที่ดาวน์โหลด ลองกดคัดลอกใหม่อีกครั้ง' 'Warning'; exit 1 }
Start-Sleep -Milliseconds 300
$out = New-Object System.Collections.Specialized.StringCollection
foreach ($f in ($files | Sort-Object { [int]([regex]::Match($_.Name, "^silk-$t-(\d+)").Groups[1].Value) })) {
  $dest = Join-Path $dir $f.Name
  Move-Item -Force -LiteralPath $f.FullName -Destination $dest
  [void]$out.Add($dest)
}
[System.Windows.Forms.Clipboard]::SetFileDropList($out)
Note ("คัดลอก " + $out.Count + " รูปแล้ว กด Ctrl+V ในแชทได้เลย")
