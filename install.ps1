[CmdletBinding()]
param(
  [switch]$All,
  [switch]$Skills,
  [switch]$Runtimes,
  [switch]$Sync,
  [switch]$List,
  [switch]$DryRun,
  [switch]$Latest,
  [switch]$Locked,
  [switch]$NoVerify,
  [string]$Agent = 'omp',
  [string[]]$Only,
  [string[]]$Profiles,
  [switch]$IncludeUnlicensed,
  [switch]$Version,
  [Alias('h')][switch]$Help
)

$ErrorActionPreference = 'Stop'
$bash = Get-Command bash -ErrorAction SilentlyContinue
if (-not $bash) {
  throw 'bash is required. On Windows use Git Bash or WSL.'
}

$bashArgs = @((Join-Path $PSScriptRoot 'install.sh'))
if ($Version) { $bashArgs += '--version' }
elseif ($Help) { $bashArgs += '--help' }
elseif ($List) { $bashArgs += '--list' }
elseif ($Sync) { $bashArgs += '--sync' }
else {
  if ($All) { $bashArgs += '--all' }
  elseif ($Runtimes) { $bashArgs += '--runtimes' }
  elseif ($Skills) { $bashArgs += '--skills' }
  $bashArgs += @('--agent', $Agent)
  if ($Locked) { $bashArgs += '--locked' }
  elseif ($Latest) { $bashArgs += '--latest' }
  if ($Only) { $bashArgs += @('--only', ($Only -join ',')) }
  if ($Profiles) { $bashArgs += @('--profiles', ($Profiles -join ',')) }
  if ($IncludeUnlicensed) { $bashArgs += '--include-unlicensed' }
  if ($DryRun) { $bashArgs += '--dry-run' }
  if ($NoVerify) { $bashArgs += '--no-verify' }
}

& $bash.Source @bashArgs
exit $LASTEXITCODE
