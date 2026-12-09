@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || goto needs_node
node -e "process.exit(+process.versions.node.split('.')[0]>=24?0:1)" || goto needs_node
node lan\server.mjs
if errorlevel 1 pause
exit /b
:needs_node
echo 局域网模式需要 Node.js 24 或以上。也可以直接用浏览器打开离线 HTML 文件。
pause
exit /b 1
