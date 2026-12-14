param(
    [ValidateRange(1024,65535)][int] $Port = 5173,
    [switch] $CheckOnly,
    [switch] $StopAfterCheck
)
$ErrorActionPreference = 'Stop'
$url = "http://127.0.0.1:$Port"
$vite = Join-Path $PSScriptRoot 'node_modules/vite/bin/vite.js'
$runtime = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../06-项目素材/运行资源/桌面启动'))
$stdout = Join-Path $runtime "workbench-$Port.log"
$stderr = Join-Path $runtime "workbench-$Port-error.log"
$started = $null

function Test-Workbench {
    try {
        $page = Invoke-WebRequest -Uri "$url/" -UseBasicParsing -TimeoutSec 2
        if ($page.StatusCode -ne 200 -or $page.Content -notmatch '<title>hxtao7[^<]*</title>' -or $page.Content -notmatch '/src/main\.tsx') { return $false }
        $sync = Invoke-WebRequest -Uri "$url/api/timeline-sync" -UseBasicParsing -TimeoutSec 2
        return $sync.StatusCode -eq 200 -and $sync.Content.TrimStart().StartsWith('[')
    } catch { return $false }
}

try {
    $ready = Test-Workbench
    $reused = $ready
    if (!$ready) {
        if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
            throw "端口 $Port 已被其他程序占用。"
        }
        $node = (Get-Command node.exe -ErrorAction Stop).Source
        if (!(Test-Path -LiteralPath $vite -PathType Leaf)) {
            throw '工作台缺少本机依赖。请检查 04-开发 文件夹。'
        }
        New-Item -ItemType Directory -Path $runtime -Force | Out-Null
        $quotedEntry = '"{0}"' -f $vite
        $started = Start-Process -FilePath $node -ArgumentList @($quotedEntry, '--host','127.0.0.1','--port',$Port,'--strictPort') `
            -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
        foreach ($attempt in 1..15) {
            if (Test-Workbench) { $ready = $true; break }
            if ($started.HasExited) { break }
            Start-Sleep -Milliseconds 400
        }
        if (!$ready) { throw "工作台启动失败。启动日志位于 $runtime" }
    }

    if ($CheckOnly) {
        Write-Output "工作台可用 $url（复用已有服务 $reused）"
        exit 0
    }

    $envFile = Join-Path $PSScriptRoot '.env.local'
    $chrome = if (Test-Path -LiteralPath $envFile -PathType Leaf) {
        $match = Select-String -LiteralPath $envFile -Pattern '^WORKBENCH_CHROME_PATH\s*=\s*(.+)$' | Select-Object -First 1
        if ($match) { $match.Matches[0].Groups[1].Value.Trim().Trim('"').Trim("'") }
    }
    if ($chrome -and (Test-Path -LiteralPath $chrome -PathType Leaf) -and [IO.Path]::GetFileName($chrome) -ieq 'chrome.exe') {
        Start-Process -FilePath $chrome -ArgumentList "$url/"
    } else {
        Start-Process "$url/"
    }
} catch {
    if ($CheckOnly) { Write-Error $_.Exception.Message }
    else {
        Add-Type -AssemblyName System.Windows.Forms
        [void][Windows.Forms.MessageBox]::Show($_.Exception.Message, 'hxtao7剪辑', 'OK', 'Error')
    }
    exit 1
} finally {
    if ($StopAfterCheck -and $started -and !$started.HasExited) {
        & "$env:SystemRoot/System32/taskkill.exe" /PID $started.Id /T /F | Out-Null
    }
}
