; ============================================================
; NSIS Custom Hooks for PhotoPrint Local
; ------------------------------------------------------------
; Lỗi cũ "PhotoPrint Local cannot be closed" khi cập nhật có 3 nguồn:
;  1. taskkill /T: bộ cài do chính app mở ra nên là "tiến trình con" của app
;     -> /T giết luôn cả bộ cài. Đã bỏ /T.
;  2. Chỉ Sleep 0.5–1 s rồi chạy tiếp, trong khi app (và các tiến trình con
;     GPU/renderer cùng tên .exe) chưa thoát hẳn -> file còn bị khoá.
;     Nay chờ tới khi không còn tiến trình nào (tối đa ~15 s).
;  3. Bộ cài mới chạy "uninstaller" của bản cũ; uninstaller cũ hỏng/không
;     đổi tên được thư mục -> thử 5 lần rồi hiện hộp thoại trên.
;     Nay bỏ qua uninstaller cũ, ghi đè thẳng file mới lên.
; ============================================================

!macro ppKillApp
  ; Không dùng /T để không giết chính bộ cài (là con của app khi cập nhật)
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM "PhotoPrint Local.exe"'
  Pop $0

  ; Chờ tới khi tiến trình thật sự thoát (file mới hết bị khoá), tối đa ~15 s
  StrCpy $1 0
  ${Do}
    nsExec::Exec '"$SYSDIR\cmd.exe" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""'
    Pop $0
    ${If} $0 != 0
    ${OrIf} $1 >= 30
      ${ExitDo}
    ${EndIf}
    IntOp $1 $1 + 1
    Sleep 500
    nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}"'
    Pop $0
  ${Loop}
  ; Cho Windows nhả hẳn handle file
  Sleep 500
!macroend

; Thay cho kiểm tra mặc định (chạy trước khi ghi file, cả lúc cài lẫn gỡ)
!macro customCheckAppRunning
  !insertmacro ppKillApp
!macroend

!macro customInit
  ; Bỏ qua uninstaller của bản cũ: xoá đường dẫn gỡ cài đặt trong registry
  ; để bộ cài không gọi nó; file mới sẽ ghi đè lên thư mục cũ.
  DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
  !ifdef UNINSTALL_REGISTRY_KEY_2
    DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY_2}" "UninstallString"
    DeleteRegValue HKCU "${UNINSTALL_REGISTRY_KEY_2}" "QuietUninstallString"
  !endif
!macroend

; Nếu vẫn có uninstaller cũ chạy và trả lỗi: bỏ qua, không dừng cài đặt
!macro customUnInstallCheck
  ClearErrors
!macroend

!macro customUnInstallCheckCurrentUser
  ClearErrors
!macroend
