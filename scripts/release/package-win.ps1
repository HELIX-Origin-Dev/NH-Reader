param(
  [string]$SigningEnv = $env:HELIX_SIGNING_ENV_FILE
)

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Runner = Join-Path $RepoRoot 'scripts\release\_runner.mjs'
$RunnerArgs = @($Runner, '--os=win')
if ($SigningEnv) {
  $RunnerArgs += "--signing-env=$SigningEnv"
}
& node @RunnerArgs
exit $LASTEXITCODE
