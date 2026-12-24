<#
.SYNOPSIS
  Fresh-clone check (package B-1.1): proves a new clone installs, type-checks, lints and passes the unit tests.

.DESCRIPTION
  Runs, in the clone folder, one after the other:
    pnpm install --frozen-lockfile
    pnpm typecheck
    pnpm lint
    pnpm test:unit
    node scripts/check-secrets.mjs   (B-1.11: no secret in any tracked file)
  and prints one result line for each, then a sixth line that says whether core.hooksPath is set to .githooks in
  that clone. The full output of each command goes to a log file in a new folder under the temp folder; the path is
  printed. The script never opens, reads or prints .env or any .env.* file, and it changes no git setting.
  Exit code 0 only when all five commands pass and core.hooksPath is .githooks.

.PARAMETER Path
  The clone folder. Default: the current folder.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\fresh-clone-check.ps1 -Path C:\zi-fresh-clone
#>
param(
  [string]$Path = (Get-Location).Path
)

$Path = (Resolve-Path -LiteralPath $Path).Path
$logDir = Join-Path ([System.IO.Path]::GetTempPath()) ('zi-fresh-clone-check-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $logDir | Out-Null

$allPassed = $true

function Invoke-Step {
  param([string]$Label, [string]$LogName, [string[]]$PnpmArguments)
  $out = Join-Path $logDir "$LogName.out.log"
  $err = Join-Path $logDir "$LogName.err.log"
  $arguments = @('/d', '/c', 'pnpm') + $PnpmArguments
  $process = Start-Process -FilePath 'cmd.exe' -ArgumentList $arguments -WorkingDirectory $Path `
    -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -Wait -PassThru
  if ($process.ExitCode -eq 0) {
    Write-Output ("PASS  {0}" -f $Label)
  } else {
    Write-Output ("FAIL  {0} (exit code {1}; log: {2})" -f $Label, $process.ExitCode, $out)
    $script:allPassed = $false
  }
}

Write-Output ("fresh-clone-check: {0} (logs: {1})" -f $Path, $logDir)
Invoke-Step -Label 'pnpm install --frozen-lockfile' -LogName '1-install' -PnpmArguments @('install', '--frozen-lockfile')
Invoke-Step -Label 'pnpm typecheck' -LogName '2-typecheck' -PnpmArguments @('typecheck')
Invoke-Step -Label 'pnpm lint' -LogName '3-lint' -PnpmArguments @('lint')
Invoke-Step -Label 'pnpm test:unit' -LogName '4-test-unit' -PnpmArguments @('test:unit')
Invoke-Step -Label 'check:secrets' -LogName '5-check-secrets' -PnpmArguments @('exec', 'node', 'scripts/check-secrets.mjs')

# Reads the one setting only; never changes it.
$hooksPath = & git -C $Path config --get core.hooksPath
if ($hooksPath -eq '.githooks') {
  Write-Output 'PASS  core.hooksPath is .githooks (the pre-push hook is on)'
} elseif ([string]::IsNullOrEmpty($hooksPath)) {
  Write-Output 'FAIL  core.hooksPath is not set in this clone; turn the hook on with: git config core.hooksPath .githooks'
  $allPassed = $false
} else {
  Write-Output ("FAIL  core.hooksPath is '{0}', not .githooks; set it with: git config core.hooksPath .githooks" -f $hooksPath)
  $allPassed = $false
}

if ($allPassed) { exit 0 } else { exit 1 }
