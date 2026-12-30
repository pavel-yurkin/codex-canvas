$ErrorActionPreference = 'Stop'
$origin = 'http://127.0.0.1:4322'
$errorLog = Join-Path $PSScriptRoot 'server-error.log'

function Test-Orbiwise {
    try {
        $health = Invoke-RestMethod -Uri "$origin/api/health" -UseBasicParsing -TimeoutSec 2
        return ($health.app -eq 'orbiwise' -and $health.root.TrimEnd('\', '/') -eq $env:CANVAS_VAULT_DIR.TrimEnd('\', '/'))
    } catch { return $false }
}

function Resolve-SettingPath($value, $fallback) {
    if ($value) {
        if ([IO.Path]::IsPathRooted($value)) { return [IO.Path]::GetFullPath($value) }
        return [IO.Path]::GetFullPath((Join-Path $project $value))
    }
    return $fallback
}

function Get-AppPackagePath($name) {
    if (-not (Get-Command Get-AppxPackage -ErrorAction SilentlyContinue)) { return }
    $package = Get-AppxPackage -Name $name -ErrorAction SilentlyContinue |
        Sort-Object Version -Descending | Select-Object -First 1
    if ($package) { return $package.InstallLocation }
}

function Find-Codex {
    $native = Get-Command codex.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($native) { return $native.Source }
    $npm = Get-Command codex.cmd -CommandType Application -ErrorAction SilentlyContinue
    if ($npm) {
        $script = Join-Path (Split-Path -Parent $npm.Source) 'node_modules\@openai\codex\bin\codex.js'
        if (Test-Path -LiteralPath $script -PathType Leaf) { return $script }
    }
    $app = Get-AppPackagePath 'OpenAI.Codex'
    if ($app) {
        $binary = Join-Path $app 'app\resources\codex.exe'
        if (Test-Path -LiteralPath $binary -PathType Leaf) { return $binary }
    }
}

$mutex = [Threading.Mutex]::new($false, 'Local\OrbiwiseLauncher4322')
$acquired = $false
try {
    $settingsPath = Join-Path $PSScriptRoot 'launcher-settings.json'
    $settings = Get-Content -LiteralPath $settingsPath -Raw | ConvertFrom-Json
    $project = $settings.project
    if (-not (Test-Path -LiteralPath (Join-Path $project 'dist\index.html') -PathType Leaf)) {
        throw 'The Orbiwise checkout or its build is missing. Run the installer again from the checkout.'
    }
    $env:PORT = '4322'
    $env:CANVAS_VAULT_DIR = Resolve-SettingPath $settings.vault (Join-Path $project 'canvas-workspace')
    $env:CANVAS_WORKSPACES_DIR = Resolve-SettingPath $settings.workspaces ($env:CANVAS_VAULT_DIR + '-boards')

    try {
        $acquired = $mutex.WaitOne([TimeSpan]::FromSeconds(30))
    } catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (-not $acquired) { throw 'Timed out waiting for Orbiwise to start.' }
    if (Test-Orbiwise) { return }

    $node = $settings.node
    if (-not $node -or -not (Test-Path -LiteralPath $node -PathType Leaf)) {
        $node = (Get-Command node.exe -CommandType Application).Source
    }
    if ($settings.codexHome) { $env:CODEX_HOME = Resolve-SettingPath $settings.codexHome }
    if ($settings.codex) { $env:CANVAS_CODEX_BIN = $settings.codex }
    if (-not $env:CANVAS_CODEX_BIN) { $env:CANVAS_CODEX_BIN = Find-Codex }

    $runtime = Get-AppPackagePath 'OpenAI.CodexPrimaryRuntime*'
    if ($runtime) {
        foreach ($asset in 'dependencies\python', 'dependencies\native\poppler\Library\bin') {
            $directory = Join-Path $runtime $asset
            if (Test-Path -LiteralPath $directory -PathType Container) { $env:Path = "$env:Path;$directory" }
        }
    }
    $server = Start-Process -FilePath $node -ArgumentList 'server/index.js' -WorkingDirectory $project `
        -RedirectStandardOutput (Join-Path $PSScriptRoot 'server.log') -RedirectStandardError $errorLog `
        -WindowStyle Hidden -PassThru
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        if (Test-Orbiwise) { return }
        if ($server.HasExited) { break }
        Start-Sleep -Milliseconds 250
    }
    throw "Orbiwise did not start on port 4322. See $errorLog"
} catch {
    Add-Content -LiteralPath (Join-Path $PSScriptRoot 'launcher.log') -Value "$(Get-Date -Format o) $_"
    throw
} finally {
    if ($acquired) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
