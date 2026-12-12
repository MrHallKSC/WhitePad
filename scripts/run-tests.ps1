param(
  # Also run the browser end-to-end tests (needs Chromium: see tests/WhitePad.E2E/README.md).
  [switch]$E2E
)

$ErrorActionPreference = "Stop"

Write-Host "Running backend tests..."
dotnet test tests\WhitePad.Server.Tests\WhitePad.Server.Tests.csproj

Write-Host "Running frontend tests..."
Push-Location src\WhitePad.Web
try {
  npm install
  npm run test
} finally {
  Pop-Location
}

if ($E2E) {
  Write-Host "Running browser end-to-end tests..."
  Push-Location tests\WhitePad.E2E
  try {
    npm install
    npm test
    if ($LASTEXITCODE -ne 0) { throw "E2E tests failed" }
  } finally {
    Pop-Location
  }
}
