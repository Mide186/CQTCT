@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Dang khoi dong Web On Thi Cac Qua Trinh Che Tao tai http://localhost:8799 ...
start "" "http://localhost:8799"
python -m http.server 8799
