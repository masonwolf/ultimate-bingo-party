<#
.SYNOPSIS
    Deploys Bingo Studio files to HostMonster via encrypted FTPS (TLS),
    reading credentials from ..\env.json without echoing secrets.
#>
param(
    [string]$EnvFile = 'c:\Users\mason\CodingProjects\env.json',
    [string]$FtpHost = 'host2008.hostmonster.com',
    [string[]]$Only = @(),
    [switch]$Full
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $EnvFile)) { throw "Missing credentials file: $EnvFile" }
$envObj = (Get-Content -Raw -LiteralPath $EnvFile) | ConvertFrom-Json
$user = [string]$envObj.ftp_username
$pass = [string]$envObj.ftp_password
if (-not $user -or -not $pass) { throw "env.json must contain ftp_username and ftp_password." }

$repoRoot = $PSScriptRoot
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# Local -> Remote path map (deployed to https://ultimatebingo.party/ -> /home2/harriso9/public_html/website_ac9e75bb/)
$mappings = @(
    @{ Local = 'backend\src'; Remote = 'src' },
    @{ Local = 'backend\public\api\v1'; Remote = 'api/v1' },
    @{ Local = 'web\shared'; Remote = 'shared' },
    @{ Local = 'web\studio'; Remote = 'studio' },
    @{ Local = 'web\display'; Remote = 'display' },
    @{ Local = 'web\cast-receiver'; Remote = 'cast-receiver' },
    @{ Local = 'web\admin'; Remote = 'admin' },
    @{ Local = 'web\assets\badges'; Remote = 'assets/badges' },
    @{ Local = 'web\assets\curated'; Remote = 'assets/curated' }
)
$singleFiles = @(
    @{ Local = 'web\.htaccess'; Remote = '.htaccess' },
    @{ Local = 'web\.well-known\assetlinks.json'; Remote = '.well-known/assetlinks.json' },
    @{ Local = 'web\favicon.svg'; Remote = 'favicon.svg' },
    @{ Local = 'web\delete-account.html'; Remote = 'delete-account.html' },
    @{ Local = 'web\play\play.html'; Remote = 'play.html' },
    @{ Local = 'web\play\play.css'; Remote = 'play/play.css' },
    @{ Local = 'web\play\play.js'; Remote = 'play/play.js' }
)

function New-FtpReq([string]$relUri, [string]$method) {
    $uri = "ftp://$FtpHost/$($relUri.TrimStart('/'))"
    $req = [Net.FtpWebRequest]::Create($uri)
    $req.Credentials = New-Object Net.NetworkCredential($user, $pass)
    $req.EnableSsl = $true
    $req.UseBinary = $true
    $req.UsePassive = $true
    $req.KeepAlive = $true
    $req.Method = $method
    return $req
}

$createdDirs = New-Object 'System.Collections.Generic.HashSet[string]'
function Ensure-RemoteDir([string]$remoteDir) {
    if (-not $remoteDir) { return }
    $parts = $remoteDir.Trim('/').Split('/')
    $cur = ''
    foreach ($p in $parts) {
        if (-not $p) { continue }
        $cur = if ($cur) { "$cur/$p" } else { $p }
        if ($createdDirs.Contains($cur)) { continue }
        try {
            $req = New-FtpReq $cur ([Net.WebRequestMethods+Ftp]::MakeDirectory)
            $resp = $req.GetResponse()
            $resp.Close()
        } catch {
            # Already exists
        }
        [void]$createdDirs.Add($cur)
    }
}

function Upload-One([string]$localPath, [string]$remoteRel) {
    $dir = ($remoteRel -replace '/[^/]+$', '')
    if ($dir -and $dir -ne $remoteRel) { Ensure-RemoteDir $dir }
    $bytes = [IO.File]::ReadAllBytes($localPath)
    for ($attempt = 1; $attempt -le 4; $attempt++) {
        try {
            $req = New-FtpReq $remoteRel ([Net.WebRequestMethods+Ftp]::UploadFile)
            $req.ContentLength = $bytes.Length
            $stream = $req.GetRequestStream()
            $stream.Write($bytes, 0, $bytes.Length)
            $stream.Close()
            $resp = $req.GetResponse()
            $resp.Close()
            return $bytes.Length
        } catch {
            if ($attempt -eq 4) { throw }
            Start-Sleep -Milliseconds (350 * $attempt)
        }
    }
}

$manifestPath = Join-Path $repoRoot '.deploy-ftp-manifest.json'
$manifest = @{}
if (-not $Full -and (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    try {
        $parsed = (Get-Content -Raw -LiteralPath $manifestPath) | ConvertFrom-Json
        if ($parsed) {
            foreach ($prop in $parsed.PSObject.Properties) {
                $manifest[$prop.Name] = [string]$prop.Value
            }
        }
    } catch {
        Write-Warning "Could not parse $manifestPath; performing full upload."
        $manifest = @{}
    }
}

$filesToUpload = @()
$skipped = 0
function Add-IfChanged([string]$localPath, [string]$remoteRel) {
    $hash = (Get-FileHash -LiteralPath $localPath -Algorithm SHA256).Hash
    if (-not $Full -and $Only.Count -eq 0 -and $manifest.ContainsKey($remoteRel) -and $manifest[$remoteRel] -eq $hash) {
        $script:skipped++
        return
    }
    $script:filesToUpload += [pscustomobject]@{ Local = $localPath; Remote = $remoteRel; Hash = $hash }
}

foreach ($m in $mappings) {
    $srcBase = Join-Path $repoRoot $m.Local
    if (-not (Test-Path -LiteralPath $srcBase -PathType Container)) { continue }
    Get-ChildItem -LiteralPath $srcBase -Recurse -File -Force | ForEach-Object {
        $rel = $_.FullName.Substring($srcBase.Length).TrimStart('\') -replace '\\', '/'
        $remoteRel = ($m.Remote.TrimEnd('/') + '/' + $rel)
        if ($Only.Count -gt 0 -and ($Only -notcontains $remoteRel)) { return }
        Add-IfChanged $_.FullName $remoteRel
    }
}

foreach ($sf in $singleFiles) {
    $fullPath = Join-Path $repoRoot $sf.Local
    if (Test-Path -LiteralPath $fullPath -PathType Leaf) {
        if ($Only.Count -eq 0 -or ($Only -contains $sf.Remote)) {
            Add-IfChanged $fullPath $sf.Remote
        }
    }
}

$idx = 0
$totalBytes = 0
foreach ($f in $filesToUpload) {
    $idx++
    $sz = Upload-One $f.Local $f.Remote
    $totalBytes += $sz
    $manifest[$f.Remote] = $f.Hash
    Write-Output ("UPLOADED [$idx/$($filesToUpload.Count)] $($f.Remote) ($sz bytes)")
}
($manifest | ConvertTo-Json -Depth 3) | Set-Content -LiteralPath $manifestPath -Encoding UTF8
Write-Output ("DEPLOY_COMPLETE FILES=$idx SKIPPED=$skipped BYTES=$totalBytes HOST=$FtpHost")
