<#
.SYNOPSIS
    One-shot deploy (FTPS), commit+push (GitHub without GCM popup), and/or release APK build for bingo-studio.
.EXAMPLE
    .\ship.ps1 -Deploy
    .\ship.ps1 -Deploy -Push -Message "Fix Cast standby layout"
    .\ship.ps1 -Deploy -Push -Build -Message "Ship release"
    .\ship.ps1 -All -Message "Ship everything"
#>
param(
    [switch]$Deploy,
    [switch]$Push,
    [switch]$Build,
    [switch]$All,
    [string]$Message = ''
)

$ErrorActionPreference = 'Stop'
if ($All) { $Deploy = $true; $Push = $true; $Build = $true }
if (-not ($Deploy -or $Push -or $Build)) {
    Write-Output "Usage: .\ship.ps1 [-Deploy] [-Push] [-Build] [-All] [-Message 'commit msg']"
    exit 0
}

$repo = $PSScriptRoot

function Map-LocalToRemote([string]$relPath) {
    $p = $relPath -replace '\\', '/'
    if ($p -like 'backend/src/*')            { return 'src/' + $p.Substring('backend/src/'.Length) }
    if ($p -like 'backend/public/api/v1/*')  { return 'api/v1/' + $p.Substring('backend/public/api/v1/'.Length) }
    if ($p -like 'web/shared/*')             { return 'shared/' + $p.Substring('web/shared/'.Length) }
    if ($p -like 'web/studio/*')             { return 'studio/' + $p.Substring('web/studio/'.Length) }
    if ($p -like 'web/display/*')            { return 'display/' + $p.Substring('web/display/'.Length) }
    if ($p -like 'web/cast-receiver/*')      { return 'cast-receiver/' + $p.Substring('web/cast-receiver/'.Length) }
    if ($p -like 'web/admin/*')              { return 'admin/' + $p.Substring('web/admin/'.Length) }
    if ($p -like 'web/assets/badges/*')      { return 'assets/badges/' + $p.Substring('web/assets/badges/'.Length) }
    if ($p -like 'web/assets/curated/*')     { return 'assets/curated/' + $p.Substring('web/assets/curated/'.Length) }
    if ($p -eq 'web/.htaccess')              { return '.htaccess' }
    if ($p -eq 'web/.well-known/assetlinks.json') { return '.well-known/assetlinks.json' }
    if ($p -eq 'web/favicon.svg')            { return 'favicon.svg' }
    if ($p -eq 'web/play/play.html')         { return 'play/play.html' }
    if ($p -eq 'web/play/play.css')          { return 'play/play.css' }
    if ($p -eq 'web/play/play.js')           { return 'play/play.js' }
    return $null
}

# 1. DEPLOY (FTPS -Only changed files)
if ($Deploy) {
    $statusLines = git -C $repo status --porcelain
    $remoteFiles = New-Object 'System.Collections.Generic.List[string]'
    $hasPhp = $false
    foreach ($line in $statusLines) {
        if ($line.Length -lt 4) { continue }
        $st = $line.Substring(0, 2)
        if ($st -match 'D') { continue }
        $path = $line.Substring(3).Trim().Trim('"')
        $rem = Map-LocalToRemote $path
        if ($rem -and -not $remoteFiles.Contains($rem)) {
            $remoteFiles.Add($rem)
            if ($rem -like '*.php') { $hasPhp = $true }
        }
    }
    if ($remoteFiles.Count -eq 0) {
        Write-Output "DEPLOY_SKIPPED: No modified backend/web files detected in git status."
    } else {
        & (Join-Path $repo 'deploy-ftp.ps1') -Only $remoteFiles.ToArray()
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        if ($hasPhp) {
            Write-Output "--- HEALTH CHECK ---"
            Invoke-RestMethod -Uri "https://spotlightbingo.com/api/v1/health" | ConvertTo-Json -Compress
        }
    }
}

# 2. COMMIT & PUSH (without GCM popup)
if ($Push) {
    git -C $repo add -u
    foreach ($dir in @('backend/migrations', 'android/app/src', 'web')) {
        $fullDir = Join-Path $repo $dir
        if (Test-Path -LiteralPath $fullDir) {
            git -C $repo add $dir
        }
    }
    $staged = git -C $repo diff --cached --name-only
    if ($staged) {
        $commitMsg = if ($Message.Trim()) { $Message.Trim() } else { "Update bingo-studio (" + (Get-Date -Format 'yyyy-MM-dd HH:mm') + ")" }
        git -C $repo commit -m $commitMsg
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } else {
        Write-Output "COMMIT_SKIPPED: Nothing staged to commit."
    }

    $askPassCmd = Join-Path $env:TEMP ("git-askpass-" + [guid]::NewGuid().ToString("N") + ".cmd")
    $askPassPs1 = Join-Path $env:TEMP ("git-askpass-" + [guid]::NewGuid().ToString("N") + ".ps1")
    try {
        $ps1Content = @'
param([string]$prompt)
$envObj = (Get-Content -Raw -LiteralPath 'c:\Users\mason\CodingProjects\env.json') | ConvertFrom-Json
if ($prompt -match 'Username') {
  Write-Output 'masonwolf'
} else {
  Write-Output ([string]$envObj.github_pat)
}
'@
        Set-Content -LiteralPath $askPassPs1 -Value $ps1Content -Encoding ASCII
        Set-Content -LiteralPath $askPassCmd -Value "@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$askPassPs1`" `"%~1`"`r`n" -Encoding ASCII

        $env:GIT_TERMINAL_PROMPT = "0"
        $env:GIT_ASKPASS = $askPassCmd
        git -C $repo -c credential.helper= push origin main
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Remove-Item -LiteralPath $askPassCmd -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $askPassPs1 -Force -ErrorAction SilentlyContinue
        Remove-Item Env:GIT_ASKPASS -ErrorAction SilentlyContinue
    }
}

# 3. BUILD RELEASE APK
if ($Build) {
    Push-Location (Join-Path $repo 'android')
    try {
        & .\gradlew.bat assembleRelease
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        Write-Output ("APK_READY=" + (Join-Path $repo 'android\app\build\outputs\apk\release\app-release.apk'))
    } finally {
        Pop-Location
    }
}
