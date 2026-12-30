; Phần thêm vào bộ cài. electron-builder tự nhận file này.
;
; Vì sao cần: bản kiểm tra "app còn chạy không" có sẵn của electron-builder 26.18 bỏ sót khi chỉ còn đúng một tiến trình
; (issue 10454). Bộ gỡ bản cũ khi đó không dời được file và bộ cài dừng với "Failed to uninstall old application files: 2".

!macro phudeFind OUT
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -C "$$n='${APP_EXECUTABLE_FILENAME}','ffmpeg.exe','ffprobe.exe'; $$p=@(Get-CimInstance Win32_Process | ? {$$n -contains $$_.Name -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:PHUDE_DIR,'CurrentCultureIgnoreCase')}); if ($$p.Count -gt 0) { exit 10 } else { exit 11 }"`
  Pop ${OUT}
!macroend
!macro phudeKill
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -C "$$n='${APP_EXECUTABLE_FILENAME}','ffmpeg.exe','ffprobe.exe'; Get-CimInstance Win32_Process | ? {$$n -contains $$_.Name -and $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:PHUDE_DIR,'CurrentCultureIgnoreCase')} | % { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Pop $1
!macroend

; Tắt mọi tiến trình của app nằm trong thư mục cài đặt (và chỉ ở đó).
!macro customCheckAppRunning
  Push $0
  Push $1
  Push $2
  ${if} "$INSTDIR" != ""
    ; Truyền qua biến môi trường để đường dẫn có dấu nháy hay chữ có dấu không làm hỏng câu lệnh
    System::Call 'kernel32::SetEnvironmentVariable(t "PHUDE_DIR", t "$INSTDIR\") i'
    ${if} ${isUpdated}
      Sleep 1500 ; app vừa tự đóng, chờ nó thoát hẳn
    ${endIf}
    !insertmacro phudeFind $0
    ${if} $0 == 10
      ${ifNot} ${isUpdated}
      ${andIfNot} ${Silent}
        ${if} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDCANCEL`
          Quit
        ${endIf}
      ${endIf}
      DetailPrint "$(appClosing)"
      ${for} $2 1 8
        !insertmacro phudeKill
        Sleep 700
        !insertmacro phudeFind $0
        ${if} $0 != 10
          ${exitFor}
        ${endIf}
      ${next}
    ${elseIf} $0 != 11
      ; Không dùng được PowerShell: tắt theo tên file của app
      nsExec::Exec `"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}"`
      Pop $1
      Sleep 700
    ${endIf}
  ${endIf}
  Pop $2
  Pop $1
  Pop $0
!macroend

; Bộ gỡ bản cũ vẫn thất bại (file bị phần mềm khác giữ): chép đè lên bản cũ thay vì bỏ cuộc.
!macro phudeCarryOn
  ${if} $R0 != 0
    DetailPrint "Old uninstaller returned $R0, installing over the old files."
    StrCpy $R0 0
  ${endIf}
  ClearErrors
!macroend
!macro customUnInstallCheck
  !insertmacro phudeCarryOn
!macroend
!macro customUnInstallCheckCurrentUser
  !insertmacro phudeCarryOn
!macroend
