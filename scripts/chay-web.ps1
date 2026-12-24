# Dung server dev (Next.js) cua LEDAT-GIS va mo trinh duyet. Duoc goi boi chay-web.bat (bam doi file .bat la du).
# Chi dung ky tu ASCII de khong loi font/ma hoa trong cua so dong lenh Windows.
#
# Lam chac hon ban dau:
#  - Next.js 16 chi cho MOT `next dev` cho moi thu muc (khoa .next\dev\lock): neu da co server cua thu muc nay, dung lai no
#    (mo trinh duyet) thay vi khoi dong them mot cai se tu thoat ngay.
#  - Khong chi kiem tra "co ai dang nghe cong 3000" ma goi thu trang: trang phai tra loi va la LEDAT-GIS.
#  - Cong 3000 do chuong trinh khac dung -> tu chon cong trong tiep theo (3001..3010).
#  - Server cu cua thu muc nay bi treo (khong tra loi) -> hoi co tat di va chay lai khong.
#  - Thieu / hong node_modules -> npm install; thieu Node.js -> bao ro.
#  - Server tu thoat -> in ma loi va goi y, khong dong cua so.
# Dat bien moi truong CHAY_WEB_NO_BROWSER=1 de chay ma khong mo trinh duyet (de thu).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$Host.UI.RawUI.WindowTitle = 'LEDAT-GIS dev server'

function Say([string]$m, [string]$color = 'Gray') { Write-Host $m -ForegroundColor $color }
function Fail([string]$m) { Say $m 'Red'; exit 1 }
function Open-Url([string]$url) {
  if ($env:CHAY_WEB_NO_BROWSER -eq '1') { Say "[khong mo trinh duyet] $url" 'DarkGray'; return }
  Start-Process $url
}

# ---- 1. Node.js va thu vien ----
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Khong tim thay Node.js. Cai Node.js (https://nodejs.org) roi chay lai.' }
$nextCmd = Join-Path $root 'node_modules\.bin\next.cmd'
if (-not (Test-Path $nextCmd)) {
  Say 'Chua cai day du node_modules, dang chay npm install ...' 'Yellow'
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { Fail 'npm install loi (xem thong bao o tren).' }
  if (-not (Test-Path $nextCmd)) { Fail 'Sau npm install van thieu node_modules\.bin\next.cmd - xoa thu muc node_modules roi chay lai.' }
}

# ---- 2. Trang co tra loi khong? ----
function Test-Site([int]$port, [int]$timeout = 20) {
  try {
    $r = Invoke-WebRequest -Uri "http://localhost:$port/" -UseBasicParsing -TimeoutSec $timeout
    return ($r.StatusCode -eq 200 -and $r.Content -match 'LEDAT')
  } catch { return $false }
}

# ---- 3. Da co server dev cua thu muc nay chua? ----
function Get-OurDevProcesses {
  $pattern = '*' + [WildcardPattern]::Escape($root) + '*'
  @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
      $_.CommandLine -and $_.CommandLine -like $pattern -and ($_.CommandLine -match 'next[\\/]dist[\\/]bin[\\/]next"?\s+dev' -or $_.CommandLine -match 'start-server\.js')
    })
}
$ours = Get-OurDevProcesses
if ($ours.Count -gt 0) {
  $ids = $ours | ForEach-Object { $_.ProcessId }
  $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { $_.LocalPort } | Sort-Object -Unique)
  foreach ($p in $ports) {
    if (Test-Site $p 25) {
      Say "Server da chay san o cong $p, mo trinh duyet ..." 'Green'
      Open-Url "http://localhost:$p"
      Start-Sleep -Seconds 2
      exit 0
    }
  }
  Say ('Co server dev cua thu muc nay dang chay (PID ' + ($ids -join ', ') + ') nhung trang khong tra loi - co the da bi treo.') 'Yellow'
  Say 'Next.js chi cho mot server dev moi thu muc, nen khong the chay them cai thu hai.' 'Yellow'
  $a = Read-Host 'Tat server cu va chay lai? (Y/N)'
  if ($a -notmatch '^(y|Y)') { Fail 'Khong chay them. Dong cua so server cu (hoac tat tien trinh node) roi chay lai.' }
  foreach ($p in $ours) {
    # Tat ca tien trinh cha (npm) de khong con tien trinh mo coi.
    $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" -ErrorAction SilentlyContinue
    $kill = if ($parent -and $parent.CommandLine -match 'npm-cli\.js|npm\\bin') { $parent.ProcessId } else { $p.ProcessId }
    & taskkill.exe /PID $kill /T /F | Out-Null
  }
  Start-Sleep -Seconds 2
}

# ---- 4. Chon cong ----
$port = $null
for ($c = 3000; $c -le 3010; $c++) {
  $busy = Get-NetTCPConnection -LocalPort $c -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $busy) { $port = $c; break }
  if ($c -eq 3000) {
    $name = (Get-Process -Id $busy.OwningProcess -ErrorAction SilentlyContinue).ProcessName
    Say "Cong 3000 dang bi chuong trinh khac dung ($name, PID $($busy.OwningProcess)) - thu cong tiep theo ..." 'Yellow'
  }
}
if (-not $port) { Fail 'Cac cong 3000-3010 deu dang bi dung. Dong bot chuong trinh dang chiem cong roi chay lai.' }

# ---- 5. Chay server, doi no len roi moi mo trinh duyet ----
Say "Dang khoi dong server tai http://localhost:$port ... (dong cua so nay de tat server)" 'Cyan'
$proc = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "npm run dev -- -p $port" -NoNewWindow -PassThru
$opened = $false
$t0 = Get-Date
while (-not $proc.HasExited) {
  if (-not $opened -and ((Get-Date) - $t0).TotalSeconds -lt 240 -and (Test-Site $port 4)) {
    $opened = $true
    Say "Server da san sang, mo trinh duyet: http://localhost:$port" 'Green'
    Open-Url "http://localhost:$port"
  }
  Start-Sleep -Seconds 1
}
$proc.WaitForExit()
$code = $proc.ExitCode
Say ''
Say "Server da dung (ma thoat $code)." 'Yellow'
if (-not $opened) {
  Say 'Trinh duyet chua kip mo vi server khong len duoc. Cac nguyen nhan hay gap:' 'Yellow'
  Say ' - Co chu "Another next dev server is already running": da co server dev cua thu muc nay (cua so cu, hoac do cong cu khac chay); chay lai file nay se tu dung lai server do.' 'Yellow'
  Say ' - Loi dong "Module not found" / thieu goi: xoa thu muc node_modules roi chay lai (se tu npm install).' 'Yellow'
  Say ' - Loi trong code (cac dong do o tren): gui nguyen van cho nguoi ho tro.' 'Yellow'
}
if ($code -ne 0) { exit $code }
exit 0
