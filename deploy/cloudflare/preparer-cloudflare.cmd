@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0\..\.."

echo.
echo ==^> 1/4 Verification
where node >nul 2>&1
if errorlevel 1 (
  echo   ERREUR : Node.js introuvable. Installe-le depuis https://nodejs.org
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node -v') do set NODEVER=%%v
echo   Node !NODEVER!
echo   Verifie que ce dossier contient bien le projet :
if not exist "wrangler.toml" (
  echo   ERREUR : wrangler.toml introuvable. Ce dossier n'est pas le bon.
  echo   Ouvre le dossier qui contient wrangler.toml, worker\ et package.json.
  pause
  exit /b 1
)
if not exist "worker\schema.sql" (
  echo   ERREUR : worker\schema.sql introuvable.
  pause
  exit /b 1
)
echo   wrangler.toml et worker\schema.sql : OK

echo.
echo ==^> 2/4 Base D1
findstr /c:"REMPLACER_PAR_L_ID_RENVOYE_PAR_D1_CREATE" wrangler.toml >nul 2>&1
if errorlevel 1 (
  echo   database_id deja renseigne
) else (
  echo   Creation de la base "cmcb"...
  call npx wrangler d1 create cmcb > wd1.tmp 2>&1
  type wd1.tmp
  set "DBID="
  for /f "tokens=2 delims=:" %%a in ('findstr /c:"database_id" wd1.tmp') do (
    set "RAW=%%a"
    set "RAW=!RAW: =!"
    set "RAW=!RAW:"=!"
    set "RAW=!RAW:,=!"
    if not defined DBID set "DBID=!RAW!"
  )
  del wd1.tmp >nul 2>&1
  if "!DBID!"=="" (
    echo.
    echo   ERREUR : database_id introuvable dans la sortie.
    echo   Cree la base a la main :  npx wrangler d1 create cmcb
    echo   puis colle l'ID dans wrangler.toml a la ligne database_id.
    pause
    exit /b 1
  )
  powershell -NoProfile -Command "(Get-Content wrangler.toml -Raw) -replace 'REMPLACER_PAR_L_ID_RENVOYE_PAR_D1_CREATE','!DBID!' | Set-Content wrangler.toml -NoNewline"
  echo   database_id ecrit : !DBID!
)

echo.
echo ==^> 3/4 Stockage R2
call npx wrangler r2 bucket create cmcb-media > r2.tmp 2>&1
type r2.tmp
del r2.tmp >nul 2>&1

echo.
echo ==^> 4/4 Tables et articles
call npx wrangler d1 execute cmcb --remote --file=worker/schema.sql --yes
if errorlevel 1 (
  echo   ERREUR pendant la creation des tables.
  pause
  exit /b 1
)
call npm run seed:d1
if errorlevel 1 (
  echo   ERREUR pendant l'import des articles.
  pause
  exit /b 1
)

echo.
echo   Verification finale :
call npx wrangler d1 execute cmcb --remote --command="SELECT COUNT(*) AS n FROM articles"

echo.
echo ============================================================
echo  ETAPE SUIVANTE : deployer l'API
echo.
echo     npx wrangler deploy
echo.
echo  Puis ouvre le guide :
echo     deploy\cloudflare\ORDRE-DOMAINE-VERS-SITE.md
echo ============================================================
pause
