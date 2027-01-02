<#
.SYNOPSIS
    Builds a self-hosted / no-Pro Android APK configured for any Spotlight Bingo server domain.
.PARAMETER Domain
    Target server hostname (e.g. bingo.example.com). Required.
.PARAMETER AppName
    Display name for the launcher icon (default: "Spotlight Self-Hosted").
.PARAMETER AppIdSuffix
    Application ID suffix appended to com.spotlightbingo.caller (default: ".selfhosted").
.PARAMETER CastAppId
    Optional Google Cast Custom Web Receiver App ID.
.PARAMETER Install
    Optionally install the built APK directly onto a connected adb device.
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$Domain,
    [string]$AppName = 'Spotlight Self-Hosted',
    [string]$AppIdSuffix = '.selfhosted',
    [string]$CastAppId = '',
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
$cleanDomain = ($Domain.Trim() -replace '^https?://', '').TrimEnd('/')
if (-not $cleanDomain) { throw 'Domain cannot be empty.' }

$androidDir = Join-Path $PSScriptRoot 'android'
if (-not (Test-Path -LiteralPath (Join-Path $androidDir 'gradlew.bat'))) {
    throw "Missing gradlew.bat in $androidDir"
}

Push-Location $androidDir
try {
    $gradleArgs = @(
        'assembleSelfHosted',
        "-PsbHost=$cleanDomain",
        "-PsbAppName=$AppName",
        "-PsbAppIdSuffix=$AppIdSuffix",
        "-PsbCastAppId=$CastAppId"
    )
    & .\gradlew.bat @gradleArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Gradle assembleSelfHosted failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

$apkDir = Join-Path $androidDir 'app\build\outputs\apk\selfHosted'
$apkPath = Join-Path $apkDir 'app-selfHosted.apk'
if (-not (Test-Path -LiteralPath $apkPath)) {
    $fallback = Join-Path $apkDir 'app-selfHosted-unsigned.apk'
    if (Test-Path -LiteralPath $fallback) { $apkPath = $fallback }
}
if (-not (Test-Path -LiteralPath $apkPath)) {
    throw "Build completed, but expected APK not found in $apkDir"
}

$info = Get-Item -LiteralPath $apkPath
$sizeMb = [Math]::Round($info.Length / 1MB, 2)
Write-Output ("SELFHOSTED_APK_READY PATH=$apkPath DOMAIN=$cleanDomain SIZE=${sizeMb}MB")

if ($Install) {
    & adb install -r $apkPath
    if ($LASTEXITCODE -ne 0) {
        throw "adb install failed with exit code $LASTEXITCODE"
    }
    Write-Output "SELFHOSTED_APK_INSTALLED"
}
