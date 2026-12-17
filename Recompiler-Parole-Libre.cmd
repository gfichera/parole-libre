@echo off
setlocal

set "PAROLE_SOURCES=%~dp0Parole-Libre-1.19.11-Sources"
set "PAROLE_DESTINATION=%~dp0recompilation"
if not "%~2"=="" set "PAROLE_DESTINATION=%~f2"

if not "%~1"=="" (
    set "PAROLE_SOURCES=%~f1"
    goto compiler
)
if exist "%~dp0build-windows.ps1" (
    set "PAROLE_SOURCES=%~dp0."
    goto compiler
)
if exist "%PAROLE_SOURCES%\build-windows.ps1" goto compiler
if exist "%~dp0..\work\windows\build-windows.ps1" (
    set "PAROLE_SOURCES=%~dp0..\work\windows"
    goto compiler
)

set "PAROLE_ARCHIVE=%~dp0Parole-Libre-1.19.11-Sources.zip"
if not exist "%PAROLE_ARCHIVE%" (
    echo Place Parole-Libre-1.19.11-Sources.zip a cote de ce fichier.
    goto echec
)
if exist "%PAROLE_SOURCES%" (
    echo Le dossier "%PAROLE_SOURCES%" existe et ne contient pas le script de compilation.
    goto echec
)
mkdir "%PAROLE_SOURCES%"
if errorlevel 1 goto echec
echo Extraction des sources de Parole libre...
"%SystemRoot%\System32\tar.exe" -xf "%PAROLE_ARCHIVE%" -C "%PAROLE_SOURCES%"
if errorlevel 1 goto echec

:compiler
if not exist "%PAROLE_SOURCES%\ParoleLibre.csproj" (
    echo Projet ParoleLibre.csproj introuvable dans "%PAROLE_SOURCES%".
    goto echec
)
if not exist "%PAROLE_SOURCES%\build-windows.ps1" (
    echo Script build-windows.ps1 introuvable dans "%PAROLE_SOURCES%".
    goto echec
)
echo Recompilation de Parole libre...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%PAROLE_SOURCES%\build-windows.ps1" -Destination "%PAROLE_DESTINATION%"
if errorlevel 1 goto echec
echo Executable disponible dans "%PAROLE_DESTINATION%".
if not defined PAROLE_LIBRE_NO_PAUSE pause
exit /b 0

:echec
echo La recompilation a echoue. Consulte les messages ci-dessus.
if not defined PAROLE_LIBRE_NO_PAUSE pause
exit /b 1
