; Скачанные установщики лежат рядом с профилем, а не в нём, и сами при удалении не стираются. При обновлении поверх их не трогаем.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endif}
    RMDir /r "$LOCALAPPDATA\runa-updater"
    RMDir /r "$LOCALAPPDATA\runa-desktop-updater"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "net.lowvisibility.runa"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.runa"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "net.lowvisibility.runa"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "electron.app.runa"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
  ${endif}
!macroend
