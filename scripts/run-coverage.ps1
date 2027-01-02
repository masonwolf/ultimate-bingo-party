<#
.SYNOPSIS
    Runs all 3 unit test + coverage suites (PHPUnit+PCOV, Vitest+V8, Gradle+JaCoCo)
    and optionally uploads results to local SonarQube via Docker.
#>
param(
    [switch]$SkipPhp,
    [switch]$SkipJs,
    [switch]$SkipAndroid,
    [switch]$ScanSonar
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force -Path (Join-Path $repo 'coverage') | Out-Null

if (-not $SkipPhp) {
    Write-Output "=== [1/3] PHPUnit + PCOV (Docker + MySQL 8) ==="
    docker build -q -t bingo-phpunit:8.2 -f (Join-Path $repo 'tests\php\Dockerfile') (Join-Path $repo 'tests\php')
    if ($LASTEXITCODE -ne 0) { throw "PHPUnit image build failed" }

    $netName = 'bingo-test-net'
    docker network inspect $netName 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) { docker network create $netName | Out-Null }

    docker rm -f bingo-test-mysql 2>$null | Out-Null
    docker run -d --name bingo-test-mysql --network $netName `
        -e MYSQL_ROOT_PASSWORD=root `
        -e MYSQL_DATABASE=bingo_test `
        mysql:8.0 --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci | Out-Null
    try {
        $ready = $false
        for ($i = 1; $i -le 30; $i++) {
            $prevEap = $ErrorActionPreference
            $ErrorActionPreference = 'Continue'
            docker exec -e MYSQL_PWD=root bingo-test-mysql mysqladmin ping -h 127.0.0.1 -uroot --silent 2>$null | Out-Null
            $pingCode = $LASTEXITCODE
            $ErrorActionPreference = $prevEap
            if ($pingCode -eq 0) { $ready = $true; break }
            Start-Sleep -Seconds 2
        }
        if (-not $ready) { throw "MySQL test container did not become ready" }

        $routerPcov = Join-Path $repo 'coverage\router-pcov.json'
        if (Test-Path -LiteralPath $routerPcov) { Remove-Item -Force -LiteralPath $routerPcov }

        docker run --rm --network $netName `
            -e TEST_DB_HOST=bingo-test-mysql `
            -e TEST_DB_PORT=3306 `
            -e TEST_DB_NAME=bingo_test `
            -e TEST_DB_USER=root `
            -e TEST_DB_PASS=root `
            -e BINGO_CAPTURE_ROUTER_PCOV=1 `
            -v "${repo}:/workspace" `
            bingo-phpunit:8.2 -c /workspace/tests/php/phpunit.xml --coverage-clover /workspace/coverage/php-clover.xml
        if ($LASTEXITCODE -ne 0) { throw "PHPUnit failed with exit code $LASTEXITCODE" }

        # Merge subprocess PCOV hits from RouterAndMediaTest into php-clover.xml
        $cloverPath = Join-Path $repo 'coverage\php-clover.xml'
        if ((Test-Path -LiteralPath $cloverPath) -and (Test-Path -LiteralPath $routerPcov)) {
            $mergeScript = @'
$cloverPath = $argv[1];
$pcovPath = $argv[2];
$pcov = json_decode((string)file_get_contents($pcovPath), true);
if (!is_array($pcov) || empty($pcov)) { exit(0); }
$dom = new DOMDocument();
$dom->preserveWhiteSpace = true;
$dom->formatOutput = false;
$dom->load($cloverPath);
$xp = new DOMXPath($dom);
$totalStmts = 0; $totalCovered = 0;
foreach ($xp->query('//file') as $fileEl) {
    $fname = str_replace('\\', '/', $fileEl->getAttribute('name'));
    $matchHits = $pcov[$fname] ?? null;
    if (is_array($matchHits)) {
        $fStmts = 0; $fCov = 0;
        foreach ($fileEl->getElementsByTagName('line') as $lineEl) {
            if ($lineEl->getAttribute('type') !== 'stmt') continue;
            $fStmts++;
            $num = $lineEl->getAttribute('num');
            $cnt = (int)$lineEl->getAttribute('count') + (int)($matchHits[$num] ?? 0);
            $lineEl->setAttribute('count', (string)$cnt);
            if ($cnt > 0) $fCov++;
        }
        foreach ($fileEl->getElementsByTagName('metrics') as $mEl) {
            if ($mEl->parentNode === $fileEl) {
                $mEl->setAttribute('statements', (string)$fStmts);
                $mEl->setAttribute('coveredstatements', (string)$fCov);
            }
        }
    }
    foreach ($fileEl->getElementsByTagName('metrics') as $mEl) {
        if ($mEl->parentNode === $fileEl) {
            $totalStmts += (int)$mEl->getAttribute('statements');
            $totalCovered += (int)$mEl->getAttribute('coveredstatements');
        }
    }
}
foreach ($xp->query('/coverage/project/metrics') as $pm) {
    $pm->setAttribute('statements', (string)$totalStmts);
    $pm->setAttribute('coveredstatements', (string)$totalCovered);
}
$dom->save($cloverPath);
'@
            docker run --rm --entrypoint php -v "${repo}:/workspace" bingo-phpunit:8.2 -r $mergeScript /workspace/coverage/php-clover.xml /workspace/coverage/router-pcov.json
            Remove-Item -Force -LiteralPath $routerPcov -ErrorAction SilentlyContinue
        }

        # Rewrite container /workspace/ paths in php-clover.xml to repo-relative paths for SonarQube
        if (Test-Path -LiteralPath $cloverPath) {
            (Get-Content -Raw -LiteralPath $cloverPath) -replace '/workspace/', '' | Set-Content -LiteralPath $cloverPath -Encoding UTF8
        }
    } finally {
        docker rm -f bingo-test-mysql 2>$null | Out-Null
    }
}

if (-not $SkipJs) {
    Write-Output "=== [2/3] Vitest + V8 Coverage (JS) ==="
    Push-Location $repo
    try {
        & npm.cmd run test:js:coverage
        if ($LASTEXITCODE -ne 0) { throw "Vitest failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
}

if (-not $SkipAndroid) {
    Write-Output "=== [3/3] Gradle Unit Tests + JaCoCo (Kotlin) ==="
    Push-Location (Join-Path $repo 'android')
    try {
        & .\gradlew.bat :app:jacocoStageUnitTestReport --console=plain
        if ($LASTEXITCODE -ne 0) { throw "Gradle JaCoCo failed with exit code $LASTEXITCODE" }
    } finally {
        Pop-Location
    }
}

if ($ScanSonar) {
    Write-Output "=== [4/4] SonarQube Scan ==="
    $envObj = (Get-Content -Raw -LiteralPath 'c:\Users\mason\CodingProjects\env.json') | ConvertFrom-Json
    $tok = [string]$envObj.sonar_token
    if (-not $tok) { throw "Missing sonar_token in env.json" }
    docker run --rm --add-host=host.docker.internal:host-gateway `
        -e SONAR_HOST_URL="http://host.docker.internal:9000" `
        -e SONAR_TOKEN="$tok" `
        -v "${repo}:/usr/src" `
        sonarsource/sonar-scanner-cli:latest
    if ($LASTEXITCODE -ne 0) { throw "SonarQube scan failed with exit code $LASTEXITCODE" }
}

Write-Output "COVERAGE_RUN_COMPLETE"
