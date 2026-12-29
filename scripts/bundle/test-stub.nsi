Unicode true
RequestExecutionLevel user
Name "Bundle test stub"
OutFile "${DUMMY_OUTPUT}"
SilentInstall silent
!include "FileFunc.nsh"
!include "LogicLib.nsh"

Section
  !ifdef HOLD_PROCESS
    Sleep 20000
  !else
    ${GetParameters} $0
    ${GetOptions} $0 "/currentuser" $1
    ${If} ${Errors}
      SetErrorLevel 99
      Quit
    ${EndIf}
    ${GetOptions} $0 "/S" $1
    ${If} ${Errors}
      SetErrorLevel 98
      Quit
    ${EndIf}
    FileOpen $0 "${DUMMY_MARKER}" a
    FileSeek $0 0 END
    FileWrite $0 "${APP_MARKER}$\r$\n"
    FileClose $0
    SetErrorLevel ${DUMMY_EXIT}
  !endif
SectionEnd
