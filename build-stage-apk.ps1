<#
.SYNOPSIS
    Builds the Spotlight Bingo Stage Android APK (applicationId: com.spotlightbingo.caller.stage,
    Cast App ID: 85CFF561, backend: https://stage.spotlightbingo.com/api/v1).
.PARAMETER Install
    Optionally install the built APK directly onto a connected adb device.
#>
param(
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
$androidDir = Join-Path $PSScriptRoot 'android'
if (-not (Test-Path -LiteralPath (Join-Path $androidDir 'gradlew.bat'))) {
    throw "Missing gradlew.bat in $androidDir"
}

Push-Location $androidDir
try {
    & .\gradlew.bat assembleStage
    if ($LASTEXITCODE -ne 0) {
        throw "Gradle assembleStage failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

$apkPath = Join-Path $androidDir 'app\build\outputs\apk\stage\app-stage.apk'
if (-not (Test-Path -LiteralPath $apkPath)) {
    throw "Build completed, but expected APK not found at $apkPath"
}

$info = Get-Item -LiteralPath $apkPath
$sizeMb = [Math]::Round($info.Length / 1MB, 2)
Write-Output ("STAGE_APK_READY PATH=$apkPath SIZE=${sizeMb}MB")

if ($Install) {
    & adb install -r $apkPath
    if ($LASTEXITCODE -ne 0) {
        throw "adb install failed with exit code $LASTEXITCODE"
    }
    Write-Output "STAGE_APK_INSTALLED"
}
