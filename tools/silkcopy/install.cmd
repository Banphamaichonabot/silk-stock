@echo off
chcp 65001 >nul
rem ติดตั้ง SilkCopy ให้แอปคลังคัดลอกรูปหลายไฟล์ลงคลิปบอร์ดได้ (ติดตั้งเฉพาะผู้ใช้นี้ ไม่ต้องใช้สิทธิ์แอดมิน)
set "D=%LOCALAPPDATA%\SilkCopy"
if not exist "%D%" mkdir "%D%"
copy /y "%~dp0silkcopy.ps1" "%D%\silkcopy.ps1" >nul
copy /y "%~dp0silkcopy.vbs" "%D%\silkcopy.vbs" >nul
reg add "HKCU\Software\Classes\silkcopy" /ve /d "URL:SilkCopy" /f >nul
reg add "HKCU\Software\Classes\silkcopy" /v "URL Protocol" /d "" /f >nul
reg add "HKCU\Software\Classes\silkcopy\shell\open\command" /ve /d "wscript.exe \"%D%\silkcopy.vbs\" \"%%1\"" /f >nul
echo.
echo   ติดตั้ง SilkCopy เรียบร้อยแล้ว
echo   กลับไปที่แอปคลัง แล้วกดปุ่ม "คัดลอกรูปทั้งหมด" ได้เลย
echo   ครั้งแรกเบราว์เซอร์จะถาม 2 อย่าง: อนุญาตให้ดาวน์โหลดหลายไฟล์ และเปิด SilkCopy ให้กดอนุญาต/เปิด (ติ๊ก "จำไว้" ด้วย)
echo.
pause
