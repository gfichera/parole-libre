Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor zlib

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ParoleLibreCamemBERT"
!define WEBVIEW_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "Parole libre"
OutFile "${SETUP_PATH}"
InstallDir "$LOCALAPPDATA\ParoleLibreCamemBERT\Application"
VIProductVersion "1.19.11.0"
VIAddVersionKey /LANG=1036 "ProductName" "Parole libre CamemBERT"
VIAddVersionKey /LANG=1036 "FileDescription" "Installation de Parole libre (x64)"
VIAddVersionKey /LANG=1036 "FileVersion" "1.19.11"
VIAddVersionKey /LANG=1036 "LegalCopyright" "Licences des composants incluses"

!define MUI_ABORTWARNING
!define MUI_ICON "parole-libre.ico"
!define MUI_UNICON "parole-libre.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\ParoleLibre.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Ouvrir Parole libre"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "French"

!macro RequireClosed
  System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "Local\ParoleLibreCamemBERTApp-v1") p .r0'
  ${If} $0 != 0
    System::Call 'kernel32::CloseHandle(p r0)'
    MessageBox MB_OK|MB_ICONEXCLAMATION "Ferme Parole libre avant de continuer." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${IsNativeAMD64}
  ${OrIfNot} ${AtLeastBuild} 19045
    MessageBox MB_OK|MB_ICONSTOP "Ce programme nécessite Windows 10 22H2 ou Windows 11 sur un processeur x64." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  !insertmacro RequireClosed
FunctionEnd

Function un.onInit
  !insertmacro RequireClosed
FunctionEnd

Function CheckWebView
  SetRegView 32
  ReadRegStr $0 HKLM "${WEBVIEW_KEY}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${WEBVIEW_KEY}" "pv"
  ${EndIf}
  SetRegView 64
FunctionEnd

Section "Parole libre"
  SetShellVarContext current
  SetRegView 64
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"

  Call CheckWebView
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    DetailPrint "Installation du composant WebView2…"
    SetCompress off
    File "${CACHE_PATH}\MicrosoftEdgeWebView2RuntimeInstallerX64.exe"
    SetCompress auto
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebView2RuntimeInstallerX64.exe" /silent /install' $1
    Call CheckWebView
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      MessageBox MB_OK|MB_ICONSTOP "Impossible d’installer WebView2 (code $1). Le clavier nécessite ce composant." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}

  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\X64" "Version"
  StrCpy $0 $0 "" 1
  ${VersionCompare} "$0" "14.51.36247.0" $1
  ${If} $1 == 2
  ${OrIf} $0 == ""
    DetailPrint "Installation du composant Visual C++…"
    File "${CACHE_PATH}\vc_redist.x64.exe"
    ClearErrors
    ExecWait '"$PLUGINSDIR\vc_redist.x64.exe" /install /quiet /norestart' $1
    ${If} ${Errors}
    ${OrIf} $1 != 0
    ${AndIf} $1 != 1638
    ${AndIf} $1 != 3010
      MessageBox MB_OK|MB_ICONSTOP "Visual C++ est requis pour utiliser les modèles locaux." /SD IDOK
      SetErrorLevel 1
      Abort
    ${ElseIf} $1 == 3010
      SetRebootFlag true
    ${EndIf}
  ${EndIf}

  !include "${INSTALL_LIST}"

  Delete "$INSTDIR\modele\camembertv2.onnx"
  Delete "$INSTDIR\modele\tokenizer.json"
  RMDir "$INSTDIR\modele"
  Delete "$SMPROGRAMS\Parole libre CamemBERT.lnk"

  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Desinstaller.exe"
  CreateShortcut "$SMPROGRAMS\Parole libre.lnk" "$INSTDIR\ParoleLibre.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Parole libre"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "1.19.11"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\ParoleLibre.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Desinstaller.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  Delete "$SMPROGRAMS\Parole libre.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ParoleLibre"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  !include "${UNINSTALL_LIST}"
  Delete "$INSTDIR\Desinstaller.exe"
  RMDir "$INSTDIR"
SectionEnd
