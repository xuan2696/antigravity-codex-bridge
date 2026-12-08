#Requires -Version 5.1
[CmdletBinding(PositionalBinding = $false)]
param(
    [switch]$Apply,
    [switch]$WithCodexRules
)

$ErrorActionPreference = 'Stop'
$node = Get-Command -Name node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node) {
    throw 'Node.js is required. Install it and make sure node is on PATH.'
}

$nodeArgs = @((Join-Path $PSScriptRoot 'install.mjs'))
if ($Apply) { $nodeArgs += '--apply' }
if ($WithCodexRules) { $nodeArgs += '--with-codex-rules' }

& $node.Source @nodeArgs
exit $LASTEXITCODE
