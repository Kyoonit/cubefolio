; Extra NSIS script of the installer (wave 10, lot D). Included by electron-builder (nsis.include).
; Installer: an OPTIONAL desktop shortcut (a checkbox page after the folder page, never shown in
; silent mode nor during an update). Uninstaller: removes the application and its shortcuts and
; keeps settings, data and library; in an interactive uninstall (never silent, never during an
; update) it asks, with No as the default, whether to delete the settings and data folders of the
; application. The asset library (Documents\Cubefolio Library, or the folder chosen in the
; settings) is never touched. Folder names follow packages/core/src/platform/paths.ts.
;
; Installer log (wave U2). The installer appends one line per event to
; %LOCALAPPDATA%\<PRODUCT_FILENAME>\logs\installer.log, the logs folder of the application's default
; data folder, so that the application can tell, at its next start, how far an update went when its
; version did not change ("the update did not finish": it shows these lines and the release page).
; Format, read by apps/desktop/src/main/updater: UTF-16LE with a byte order mark, one line per event,
;   YYYY-MM-DD HH:MM:SS <event> key=value ...      (local time)
;   start version=<v> updated=<0|1> silent=<0|1>    customInit: the installer started
;   installed version=<v>                           end of customInstall: the files are in place
; The file starts again (empty, with its byte order mark) when it is larger than 256 KiB. Writing it
; never stops the installation: any error is ignored. Only the logs folder and this file are created
; or written; nothing else is touched. Always the user's own LocalAppData, whatever the shell
; context of the installer at that moment.

!macro customHeader
  !ifdef BUILD_UNINSTALLER
    LangString MasUnDeleteData 1033 "Also delete the settings and the downloaded data of Cubefolio (cache, game versions, thumbnails)?$\r$\n$\r$\nYour asset library is NOT deleted. If you chose a library folder inside the application's folders, move it first."
  !else
    ; Appends "<local time> <event>" to installer.log. In: the event text on the stack. Registers
    ; are saved and restored; the error flag is cleared.
    Function MasInstallerLog
      Exch $R0
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      Push $R5
      Push $R6
      Push $R7
      Push $R8
      Push $R9
      ; The user's LocalAppData, then the installer's own context again ($installMode, multiUser.nsh).
      SetShellVarContext current
      ; MAS_INSTALLER_LOG_DIR: only for a compile-and-run check of this function outside
      ; electron-builder, which never defines it.
      !ifdef MAS_INSTALLER_LOG_DIR
        StrCpy $R1 "${MAS_INSTALLER_LOG_DIR}"
      !else
        StrCpy $R1 "$LOCALAPPDATA\${PRODUCT_FILENAME}\logs"
      !endif
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endIf}
      CreateDirectory "$R1"
      ClearErrors
      FileOpen $R2 "$R1\installer.log" a
      ${ifNot} ${Errors}
        FileSeek $R2 0 END $R3
        ${if} $R3 > 262144
          FileClose $R2
          FileOpen $R2 "$R1\installer.log" w
          StrCpy $R3 0
        ${endIf}
        ${ifNot} ${Errors}
          ${if} $R3 = 0
            ; FF FE: the byte order mark of UTF-16LE.
            FileWriteWord $R2 0xFEFF
          ${endIf}
          ; day, month, year, day name, hour, minute, second. FileFunc pads all but the hour.
          ${GetTime} "" "L" $R4 $R5 $R6 $R7 $R8 $R9 $R3
          StrLen $R7 $R8
          ${if} $R7 = 1
            StrCpy $R8 "0$R8"
          ${endIf}
          FileWriteUTF16LE $R2 "$R6-$R5-$R4 $R8:$R9:$R3 $R0$\r$\n"
          FileClose $R2
        ${endIf}
      ${endIf}
      ClearErrors
      Pop $R9
      Pop $R8
      Pop $R7
      Pop $R6
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Pop $R0
    FunctionEnd
  !endif
!macroend

; Runs in .onInit, after initMultiUser (installer only). ${isUpdated} overwrites $R9: saved.
!macro customInit
  Push $R0
  Push $R1
  Push $R9
  StrCpy $R0 0
  ${if} ${isUpdated}
    StrCpy $R0 1
  ${endIf}
  StrCpy $R1 0
  ${if} ${Silent}
    StrCpy $R1 1
  ${endIf}
  Push "start version=${VERSION} updated=$R0 silent=$R1"
  Call MasInstallerLog
  Pop $R9
  Pop $R1
  Pop $R0
!macroend

!macro customPageAfterChangeDir
  !ifndef BUILD_UNINSTALLER
    !include nsDialogs.nsh
    LangString MasShortcutTitle 1033 "Shortcuts"
    LangString MasShortcutSubtitle 1033 "A Start menu shortcut is always created."
    LangString MasShortcutLabel 1033 "Create a shortcut on the desktop"

    Var MasDesktopCheckbox
    Var MasDesktopShortcut

    Function MasShortcutPageCreate
      ${if} ${Silent}
      ${orIf} ${isUpdated}
        Abort
      ${endIf}
      !insertmacro MUI_HEADER_TEXT "$(MasShortcutTitle)" "$(MasShortcutSubtitle)"
      nsDialogs::Create 1018
      Pop $0
      ${if} $0 == error
        Abort
      ${endIf}
      ${NSD_CreateCheckbox} 0 0 100% 12u "$(MasShortcutLabel)"
      Pop $MasDesktopCheckbox
      ${NSD_SetState} $MasDesktopCheckbox ${BST_UNCHECKED}
      nsDialogs::Show
    FunctionEnd

    Function MasShortcutPageLeave
      ${NSD_GetState} $MasDesktopCheckbox $MasDesktopShortcut
    FunctionEnd

    Page custom MasShortcutPageCreate MasShortcutPageLeave
  !endif
!macroend

!macro customInstall
  ${if} $MasDesktopShortcut == ${BST_CHECKED}
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${endIf}
  ; Last: the files, the registry entries and the shortcuts are in place.
  Push "installed version=${VERSION}"
  Call MasInstallerLog
!macroend

!macro customUnInstall
  ; electron-builder removes the desktop shortcut only when it created it itself.
  ${ifNot} ${isKeepShortcuts}
    Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  ${endIf}
  ${ifNot} ${Silent}
  ${andIfNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(MasUnDeleteData)" IDNO masKeepData
    RMDir /r "$APPDATA\Cubefolio"
    RMDir /r "$LOCALAPPDATA\Cubefolio"
    masKeepData:
  ${endIf}
!macroend
