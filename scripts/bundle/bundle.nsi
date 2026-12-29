Unicode true
RequestExecutionLevel user
Name "AI Hub and Auto AI Picker Bundle"
Caption "AI Hub and Auto AI Picker Bundle Setup"
BrandingText "Bodhin Industries"
OutFile "${BUNDLE_OUTPUT}"
SetCompressor zlib
SetCompress off
ShowInstDetails show
AutoCloseWindow false

!include "MUI2.nsh"
!include "x64.nsh"

!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install both AI apps"
!define MUI_WELCOMEPAGE_TEXT "This bundle installs AI Hub and Auto AI Picker for your Windows account.$\r$\n$\r$\nClose both apps before continuing. Each app has its own entry in Windows Installed apps.$\r$\n$\r$\nContinue to start installation."
!define MUI_FINISHPAGE_TITLE "Both apps are installed"
!define MUI_FINISHPAGE_TEXT "Open AI Hub or Auto AI Picker from the Start menu when you're ready.$\r$\n$\r$\nYou can remove either app from Windows Installed apps."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "This bundle requires 64-bit Windows." /SD IDOK
    SetErrorLevel 10
    Quit
  ${EndIf}

  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\Bodhin-AI-Bundle-Setup") p .r0 ?e'
  Pop $1
  ${If} $0 == 0
  ${OrIf} $1 == 183
    MessageBox MB_OK|MB_ICONSTOP "Close the other bundle installer before trying again." /SD IDOK
    SetErrorLevel 11
    Quit
  ${EndIf}
FunctionEnd

Var RunningCheckMessage
Var RunningCheckCode
Var PickerFailurePrefix

!ifdef TEST_PROCESS_NAMES
  !define HUB_IMAGE "Bundle Test Hub.exe"
  !define PICKER_IMAGE "Bundle Test Picker.exe"
!else
  !define HUB_IMAGE "AI Hub.exe"
  !define PICKER_IMAGE "Auto AI Picker.exe"
!endif

# tasklist emits each matching process as a quoted CSV row.
# A successful search without matches starts with an informational message.
!macro CheckClosed IMAGE TITLE PREFIX
  nsExec::ExecToStack /TIMEOUT=10000 '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq ${IMAGE}" /FO CSV /NH'
  Pop $0
  Pop $1
  ${If} $0 != 0
  ${OrIf} $1 == ""
    StrCpy $RunningCheckMessage "${PREFIX}Setup could not check whether ${TITLE} is open. Close the app and try again."
    StrCpy $RunningCheckCode 12
    Call StopForRunningCheck
  ${EndIf}

  StrCpy $2 $1 1
  ${If} $2 == '$\"'
    StrCpy $RunningCheckMessage "${PREFIX}Close ${TITLE} and run the bundle again."
    StrCpy $RunningCheckCode 13
    Call StopForRunningCheck
  ${EndIf}
!macroend

Function StopForRunningCheck
  DetailPrint $RunningCheckMessage
  MessageBox MB_OK|MB_ICONSTOP "$RunningCheckMessage" /SD IDOK
  SetErrorLevel $RunningCheckCode
  Quit
FunctionEnd

Section "Install both apps"
  SetShellVarContext current
  !insertmacro CheckClosed "${HUB_IMAGE}" "AI Hub" ""
  !insertmacro CheckClosed "${PICKER_IMAGE}" "Auto AI Picker" ""

  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  DetailPrint "Preparing the two installers..."
  ClearErrors
  File /oname=AI-Hub-Setup.exe "${HUB_INSTALLER}"
  File /oname=Auto-AI-Picker-Setup.exe "${PICKER_INSTALLER}"
  ${If} ${Errors}
    DetailPrint "Setup could not unpack the installers."
    MessageBox MB_OK|MB_ICONSTOP "Setup could not unpack the installers. Check your free disk space and try again." /SD IDOK
    SetErrorLevel 20
    Quit
  ${EndIf}

  !insertmacro CheckClosed "${HUB_IMAGE}" "AI Hub" ""
  !insertmacro CheckClosed "${PICKER_IMAGE}" "Auto AI Picker" ""

  DetailPrint "Installing AI Hub..."
  ClearErrors
  StrCpy $0 "could not start"
  ExecWait '"$PLUGINSDIR\AI-Hub-Setup.exe" /S /currentuser' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    DetailPrint "AI Hub setup failed ($0). Auto AI Picker setup was skipped."
    MessageBox MB_OK|MB_ICONSTOP "AI Hub setup failed ($0). Auto AI Picker setup was skipped. Try running AI Hub Setup separately to see the full error." /SD IDOK
    SetErrorLevel 30
    Quit
  ${EndIf}

  DetailPrint "AI Hub setup completed."
  StrCpy $PickerFailurePrefix "AI Hub setup completed. "
  !insertmacro CheckClosed "${PICKER_IMAGE}" "Auto AI Picker" "$PickerFailurePrefix"

  DetailPrint "Installing Auto AI Picker..."
  ClearErrors
  StrCpy $0 "could not start"
  ExecWait '"$PLUGINSDIR\Auto-AI-Picker-Setup.exe" /S /currentuser' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    DetailPrint "Auto AI Picker setup failed ($0). AI Hub setup completed."
    MessageBox MB_OK|MB_ICONSTOP "AI Hub setup completed. Auto AI Picker setup failed ($0). Try running Auto AI Picker Setup separately to see the full error." /SD IDOK
    SetErrorLevel 31
    Quit
  ${EndIf}
  DetailPrint "Auto AI Picker setup completed."
SectionEnd
