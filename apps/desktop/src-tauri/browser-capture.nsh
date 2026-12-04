!define GATHER_CHROME_HOST "Software\Google\Chrome\NativeMessagingHosts\dev.gather.browser_capture"
!define GATHER_EDGE_HOST "Software\Microsoft\Edge\NativeMessagingHosts\dev.gather.browser_capture"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "${GATHER_CHROME_HOST}" "" "$INSTDIR\browser-capture-host.json"
  WriteRegStr HKCU "${GATHER_EDGE_HOST}" "" "$INSTDIR\browser-capture-host.json"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Push $0
  ReadRegStr $0 HKCU "${GATHER_CHROME_HOST}" ""
  ${If} $0 == "$INSTDIR\browser-capture-host.json"
    DeleteRegValue HKCU "${GATHER_CHROME_HOST}" ""
    DeleteRegKey /ifempty HKCU "${GATHER_CHROME_HOST}"
  ${EndIf}
  ReadRegStr $0 HKCU "${GATHER_EDGE_HOST}" ""
  ${If} $0 == "$INSTDIR\browser-capture-host.json"
    DeleteRegValue HKCU "${GATHER_EDGE_HOST}" ""
    DeleteRegKey /ifempty HKCU "${GATHER_EDGE_HOST}"
  ${EndIf}
  Pop $0
!macroend
