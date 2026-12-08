$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $projectRoot

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    python -m venv .venv
}

if (-not (Test-Path ".venv\Lib\site-packages\fastapi") -or -not (Test-Path ".venv\Lib\site-packages\mutagen")) {
    .\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
}

if (-not (Test-Path "frontend\node_modules")) {
    Push-Location frontend
    npm install
    Pop-Location
}

Push-Location frontend
npm run build
Pop-Location

Write-Host ""
Write-Host "声流已启动: http://127.0.0.1:8001" -ForegroundColor Green
Write-Host "按 Ctrl+C 停止服务" -ForegroundColor DarkGray
Write-Host ""
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8001
