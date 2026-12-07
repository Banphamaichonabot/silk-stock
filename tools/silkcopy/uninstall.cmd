@echo off
chcp 65001 >nul
reg delete "HKCU\Software\Classes\silkcopy" /f >nul 2>&1
rmdir /s /q "%LOCALAPPDATA%\SilkCopy" 2>nul
echo   ลบ SilkCopy แล้ว
pause
