# Mint Sync by 0xgle. (c) 2026 0xgle. All rights reserved.
# Keeps 0xgle Mint's auction prices fresh: every hour it fetches the prices of
# your auction house from the Mint Market website (read from the Blizzard API
# by the site, so you need no keys of your own) into
# Interface\AddOns\0xgleMintData\Data.lua. The game reads it at login or /reload.
#
#   SETUP.bat      choose your game folder and auction houses, start the hourly sync
#   SYNC-NOW.bat   fetch now
#   REMOVE.bat     stop the hourly sync
param([switch]$Setup, [switch]$Quiet, [switch]$Remove)

$ErrorActionPreference = "Stop"
$Self = $MyInvocation.MyCommand.Path
$Here = Split-Path -Parent $Self
$ConfigPath = Join-Path $Here "config.json"
$LogPath = Join-Path $Here "MintSync.log"
$Site = "https://0xgle.github.io/mint-market"
$TaskName = "0xgle Mint Sync"
$Version = "1.0.0"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# ------------------------------------------------------------------ words
$Lang = (Get-Culture).TwoLetterISOLanguageName
$Words = @{
  en = @{ title = "Mint Sync {0}: fresh auction prices for 0xgle Mint, every hour";
          folder = "Game folder (the one with Interface\AddOns): {0}"; nofolder = "Could not find World of Warcraft Forever.";
          ask = "Paste the path of your _forever_ folder"; region = "Your region: 1 Europe, 2 Americas"; houses = "Auction houses on the site:";
          pick = "Numbers of your auction houses, comma separated (one per faction and ruleset you play)";
          done = "Done. Prices are fetched every hour while you are logged into Windows. /reload in the game reads them.";
          synced = "{0}: {1} items, prices from {2}"; same = "{0}: no newer prices"; fail = "{0}: could not fetch ({1})";
          wrote = "Wrote {0}"; removed = "The hourly sync is stopped. The prices already fetched stay."; nosetup = "Run SETUP.bat first." }
  pl = @{ title = "Mint Sync {0}: świeże ceny z aukcji dla 0xgle Mint, co godzinę";
          folder = "Folder gry (ten z Interface\AddOns): {0}"; nofolder = "Nie znalazłem World of Warcraft Forever.";
          ask = "Wklej ścieżkę do folderu _forever_"; region = "Twój region: 1 Europa, 2 Ameryki"; houses = "Domy aukcyjne na stronie:";
          pick = "Numery twoich domów aukcyjnych, po przecinku (po jednym na frakcję i rodzaj realmu, na którym grasz)";
          done = "Gotowe. Ceny są pobierane co godzinę, gdy jesteś zalogowany w Windows. /reload w grze je wczytuje.";
          synced = "{0}: {1} przedmiotów, ceny z {2}"; same = "{0}: brak nowszych cen"; fail = "{0}: nie udało się pobrać ({1})";
          wrote = "Zapisano {0}"; removed = "Synchronizacja co godzinę zatrzymana. Pobrane ceny zostają."; nosetup = "Najpierw uruchom SETUP.bat." }
  de = @{ title = "Mint Sync {0}: frische Auktionspreise für 0xgle Mint, jede Stunde";
          folder = "Spielordner (der mit Interface\AddOns): {0}"; nofolder = "World of Warcraft Forever nicht gefunden.";
          ask = "Füge den Pfad zu deinem _forever_-Ordner ein"; region = "Deine Region: 1 Europa, 2 Amerika"; houses = "Auktionshäuser auf der Seite:";
          pick = "Nummern deiner Auktionshäuser, mit Komma getrennt (eins pro Fraktion und Realmart)";
          done = "Fertig. Die Preise werden stündlich geholt, solange du in Windows angemeldet bist. /reload im Spiel liest sie.";
          synced = "{0}: {1} Gegenstände, Preise von {2}"; same = "{0}: keine neueren Preise"; fail = "{0}: konnte nicht holen ({1})";
          wrote = "Geschrieben: {0}"; removed = "Die stündliche Synchronisierung ist gestoppt. Geholte Preise bleiben."; nosetup = "Starte zuerst SETUP.bat." }
  es = @{ title = "Mint Sync {0}: precios de subasta frescos para 0xgle Mint, cada hora";
          folder = "Carpeta del juego (la que tiene Interface\AddOns): {0}"; nofolder = "No se encontró World of Warcraft Forever.";
          ask = "Pega la ruta de tu carpeta _forever_"; region = "Tu región: 1 Europa, 2 Américas"; houses = "Casas de subastas en la web:";
          pick = "Números de tus casas de subastas, separados por comas (una por facción y tipo de reino)";
          done = "Listo. Los precios se traen cada hora mientras tengas la sesión de Windows abierta. /reload en el juego los lee.";
          synced = "{0}: {1} objetos, precios de {2}"; same = "{0}: sin precios nuevos"; fail = "{0}: no se pudo traer ({1})";
          wrote = "Escrito {0}"; removed = "La sincronización horaria se detuvo. Los precios traídos se quedan."; nosetup = "Ejecuta primero SETUP.bat." }
}
$W = $Words[$Lang]; if (-not $W) { $W = $Words["en"] }

function Say($text) { if (-not $Quiet) { Write-Host $text } ; Log $text }
function Log($text) {
  $line = "{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm"), $text
  try {
    $old = @(); if (Test-Path $LogPath) { $old = @(Get-Content $LogPath -Encoding UTF8 | Select-Object -Last 300) }
    ($old + $line) | Set-Content $LogPath -Encoding UTF8
  } catch {}
}

# one HttpClient: gzip on the wire (a fifth of the size), works the same in
# Windows PowerShell 5.1 and PowerShell 7
Add-Type -AssemblyName System.Net.Http
$Handler = New-Object System.Net.Http.HttpClientHandler
$Handler.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
$Http = New-Object System.Net.Http.HttpClient($Handler)
$Http.Timeout = New-TimeSpan -Seconds 120
$Http.DefaultRequestHeaders.UserAgent.ParseAdd("0xgle-Mint-Sync/$Version")

function Get-Url($url, $since) {
  $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, $url)
  if ($since) { try { $req.Headers.IfModifiedSince = [DateTimeOffset]::Parse($since) } catch {} }
  $res = $Http.SendAsync($req).GetAwaiter().GetResult()
  $code = [int]$res.StatusCode
  if ($code -eq 304) { return @{ status = 304 } }
  if (-not $res.IsSuccessStatusCode) { return @{ status = 0; error = "HTTP $code" } }
  $bytes = $res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
  $mod = $null
  if ($res.Content.Headers.LastModified) { $mod = $res.Content.Headers.LastModified.Value.ToString("R") }
  return @{ status = 200; text = [Text.Encoding]::UTF8.GetString($bytes); modified = $mod }
}

function Get-Json($url) {
  $got = Get-Url $url $null
  if ($got.status -ne 200) { throw "$url : $($got.error)" }
  return $got.text | ConvertFrom-Json
}

# ----------------------------------------------------------- the game folder
function Find-Game {
  $candidates = @()
  foreach ($key in @("HKLM:\SOFTWARE\WOW6432Node\Blizzard Entertainment\World of Warcraft",
                     "HKLM:\SOFTWARE\Blizzard Entertainment\World of Warcraft")) {
    try { $p = (Get-ItemProperty -Path $key -ErrorAction Stop).InstallPath; if ($p) { $candidates += (Join-Path (Split-Path $p -Parent) "_forever_") } } catch {}
  }
  foreach ($drive in (Get-PSDrive -PSProvider FileSystem | ForEach-Object { $_.Root })) {
    $candidates += (Join-Path $drive "Program Files (x86)\World of Warcraft\_forever_")
    $candidates += (Join-Path $drive "Program Files\World of Warcraft\_forever_")
    $candidates += (Join-Path $drive "World of Warcraft\_forever_")
    $candidates += (Join-Path $drive "Games\World of Warcraft\_forever_")
  }
  foreach ($c in $candidates) { if (Test-Path (Join-Path $c "Interface")) { return $c } }
  return $null
}

# ------------------------------------------------------- one house, one file
function Get-House($region, $id, $since) {
  try {
    return Get-Url "$Site/data/$region/$id/mint/Data.lua" $since
  } catch {
    return @{ status = 0; error = $_.Exception.Message }
  }
}

# the lines of the house block inside a site file
function House-Block($text) {
  $lines = $text -split "`n"
  $start = [Array]::IndexOf($lines, "  houses = {")
  if ($start -lt 0) { return $null }
  $end = $lines.Length - 1
  while ($end -gt $start -and $lines[$end].TrimEnd() -ne "  },") { $end-- }
  if ($end -le $start) { return $null }
  return ($lines[($start + 1)..($end - 1)] -join "`n")
}

function Sync {
  if (-not (Test-Path $ConfigPath)) { Say $W.nosetup; exit 1 }
  $cfg = Get-Content $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $dataDir = Join-Path $cfg.game "Interface\AddOns\0xgleMintData"
  # the small data addon goes in once; it never replaces Mint's own files
  if (-not (Test-Path (Join-Path $dataDir "Import.lua"))) {
    New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
    Copy-Item -Path (Join-Path $Here "addon\0xgleMintData\*") -Destination $dataDir -Force
  }
  $cache = Join-Path $Here "cache"
  New-Item -ItemType Directory -Force -Path $cache | Out-Null
  $blocks = @(); $changed = $false
  $state = @{}
  $statePath = Join-Path $cache "state.json"
  if (Test-Path $statePath) { (Get-Content $statePath -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $state[$_.Name] = $_.Value } }
  foreach ($id in $cfg.houses) {
    $file = Join-Path $cache "$($cfg.region)-$id.lua"
    $since = $null; if ((Test-Path $file) -and $state["$id"]) { $since = $state["$id"] }
    $got = Get-House $cfg.region $id $since
    if ($got.status -eq 200) {
      [IO.File]::WriteAllText($file, $got.text, (New-Object Text.UTF8Encoding($false)))
      $state["$id"] = $got.modified
      $changed = $true
      $n = ([regex]::Match($got.text, "n = (\d+)")).Groups[1].Value
      $ts = [int]([regex]::Match($got.text, "ts = (\d+)")).Groups[1].Value
      $when = ([DateTimeOffset]::FromUnixTimeSeconds($ts)).LocalDateTime.ToString("HH:mm")
      Say ($W.synced -f $id, $n, $when)
    } elseif ($got.status -eq 304) {
      Say ($W.same -f $id)
    } else {
      Say ($W.fail -f $id, $got.error)
    }
    if (Test-Path $file) {
      $block = House-Block ([IO.File]::ReadAllText($file))
      if ($block) { $blocks += $block }
    }
  }
  ($state | ConvertTo-Json) | Set-Content $statePath -Encoding UTF8
  $target = Join-Path $dataDir "Data.lua"
  if ($blocks.Count -gt 0 -and ($changed -or -not (Test-Path $target) -or (Get-Item $target).Length -lt 200)) {
    $made = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $text = "-- Written by 0xgle Mint Sync $Version from $Site. Do not edit: the next sync replaces it.`n" +
            "OxgleMintFeed = {`n  v = 1, made = $made, region = `"$($cfg.region)`",`n  houses = {`n" +
            ($blocks -join "`n") + "`n  },`n}`n"
    $tmp = "$target.tmp"
    [IO.File]::WriteAllText($tmp, $text, (New-Object Text.UTF8Encoding($false)))
    Move-Item -Force $tmp $target
    Say ($W.wrote -f $target)
  }
}

# ------------------------------------------------------------------- setup
function Setup {
  Write-Host ""
  Write-Host ($W.title -f $Version) -ForegroundColor Green
  Write-Host ""
  $game = Find-Game
  if (-not $game) {
    Write-Host $W.nofolder -ForegroundColor Yellow
    $game = (Read-Host $W.ask).Trim('"', ' ')
  }
  if (-not (Test-Path (Join-Path $game "Interface"))) { New-Item -ItemType Directory -Force -Path (Join-Path $game "Interface\AddOns") | Out-Null }
  Write-Host ($W.folder -f $game)
  $r = Read-Host $W.region
  $region = if ($r -eq "2") { "us" } else { "eu" }
  $meta = Get-Json "$Site/data/meta.json"
  $list = @()
  foreach ($p in $meta.regions.$region.houses.PSObject.Properties) {
    $h = $p.Value
    if (-not $h.empty) { $list += [pscustomobject]@{ id = [int]$p.Name; name = $h.name; items = $h.items } }
  }
  $list = $list | Sort-Object id
  Write-Host ""
  Write-Host $W.houses
  $i = 0
  foreach ($h in $list) { $i++; Write-Host ("  {0,2}. {1}  ({2})" -f $i, $h.name, $h.items) }
  $picked = @()
  foreach ($n in ((Read-Host $W.pick) -split "[,; ]+")) {
    if ($n -match "^\d+$" -and [int]$n -ge 1 -and [int]$n -le $list.Count) { $picked += $list[[int]$n - 1].id }
  }
  if ($picked.Count -eq 0) { $picked = @($list[0].id) }
  @{ game = $game; region = $region; houses = $picked; version = $Version } | ConvertTo-Json | Set-Content $ConfigPath -Encoding UTF8

  # every hour while you are logged in, and once at logon
  $ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $argLine = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$Self`" -Quiet"
  $action = New-ScheduledTaskAction -Execute $ps -Argument $argLine -WorkingDirectory $Here
  $hourly = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(2)) -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 3650)
  $logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
  try {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger @($hourly, $logon) -Settings $settings -Description "Fresh auction prices for 0xgle Mint, every hour." -Force -ErrorAction Stop | Out-Null
  } catch {
    # older Windows or a locked-down account: the plain task scheduler command
    & schtasks.exe /Create /F /TN $TaskName /SC HOURLY /TR "`"$ps`" $argLine" | Out-Null
  }
  Sync
  Write-Host ""
  Write-Host $W.done -ForegroundColor Green
}

if ($Remove) {
  try { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction Stop } catch {}
  Say $W.removed
} elseif ($Setup) {
  Setup
} else {
  Sync
}
