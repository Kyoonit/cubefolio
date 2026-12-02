; Extra NSIS script of the installer (wave 10, lot D). Included by electron-builder (nsis.include).
; Installer: an OPTIONAL desktop shortcut (a checkbox page after the folder page, never shown in
; silent mode nor during an update). Uninstaller: removes the application and its shortcuts and
; keeps settings, data and library; in an interactive uninstall (never silent, never during an
; update) it asks, with No as the default, whether to delete the settings and data folders of the
; application. The asset library (Documents\Cubefolio Library, or the folder chosen in the
; settings) is never touched. Folder names follow packages/core/src/platform/paths.ts.

!macro customHeader
  !ifdef BUILD_UNINSTALLER
    LangString MasUnDeleteData 1033 "Also delete the settings and the downloaded data of Cubefolio (cache, game versions, thumbnails)?$\r$\n$\r$\nYour asset library is NOT deleted. If you chose a library folder inside the application's folders, move it first."
  !endif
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
