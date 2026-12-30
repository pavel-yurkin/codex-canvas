[CmdletBinding()]
param(
    [string]$InstallDirectory = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Orbiwise'),
    [switch]$NoDesktopShortcut
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
$install = [IO.Path]::GetFullPath($InstallDirectory)
$desktopApp = Join-Path $install 'Desktop'
$executable = Join-Path $desktopApp 'Orbiwise.exe'

if (Get-Process -Name Orbiwise -ErrorAction SilentlyContinue | Where-Object Path -EQ $executable) {
    throw 'Close Orbiwise before running the installer.'
}

$node = if ($env:CANVAS_NODE_BIN) { $env:CANVAS_NODE_BIN } else {
    (Get-Command node.exe -CommandType Application).Source
}
$node = (Resolve-Path -LiteralPath $node).ProviderPath
$nodeVersion = & $node --version
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 24) {
    throw 'Orbiwise requires Node.js 24 or newer.'
}
$pnpm = (Get-Command pnpm).Source
$dotnet = (Get-Command dotnet.exe -CommandType Application).Source

$temp = (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).ProviderPath.TrimEnd('\')
$stage = Join-Path $temp ('orbiwise-install-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$stage = (Resolve-Path -LiteralPath $stage).ProviderPath
try {
    Push-Location -LiteralPath $project
    try {
        & $pnpm install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw 'pnpm install failed.' }
        & $pnpm build
        if ($LASTEXITCODE -ne 0) { throw 'pnpm build failed.' }
    } finally { Pop-Location }

    $publish = Join-Path $stage 'publish'
    & $dotnet publish (Join-Path $PSScriptRoot 'Orbiwise.csproj') --configuration Release `
        --no-self-contained --artifacts-path (Join-Path $stage 'artifacts') --output $publish
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $publish 'Orbiwise.exe'))) {
        throw '.NET could not build the Orbiwise desktop app.'
    }

    New-Item -ItemType Directory -Path $desktopApp -Force | Out-Null
    foreach ($item in Get-ChildItem -LiteralPath $publish) {
        Copy-Item -LiteralPath $item.FullName -Destination $desktopApp -Recurse -Force
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Start-Orbiwise.ps1') -Destination $install -Force
    $settings = [ordered]@{
        project = $project
        node = $node
        codex = $env:CANVAS_CODEX_BIN
        codexHome = $env:CODEX_HOME
        vault = $env:CANVAS_VAULT_DIR
        workspaces = $env:CANVAS_WORKSPACES_DIR
    }
    $settings | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $install 'launcher-settings.json') -Encoding UTF8

    if (-not $NoDesktopShortcut) {
        $desktop = [Environment]::GetFolderPath('DesktopDirectory')
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut((Join-Path $desktop 'Orbiwise.lnk'))
        $shortcut.TargetPath = $executable
        $shortcut.WorkingDirectory = $desktopApp
        $shortcut.IconLocation = "$executable,0"
        $shortcut.Description = 'Orbiwise'
        $shortcut.Save()
    }
    Write-Output $executable
} finally {
    if ([IO.Path]::GetDirectoryName($stage) -eq $temp) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
