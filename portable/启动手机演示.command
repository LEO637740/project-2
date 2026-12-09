#!/bin/zsh
cd -- "${0:A:h}" || exit 1
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! command -v node >/dev/null || ! node -e "process.exit(+process.versions.node.split('.')[0]>=24?0:1)"; then
  echo "局域网模式需要 Node.js 24 或以上。也可以直接用浏览器打开离线 HTML 文件。"
  read -r "?按回车关闭窗口。"
  exit 1
fi
node lan/server.mjs
status_code=$?
if (( status_code != 0 )); then read -r "?按回车关闭窗口。"; fi
exit $status_code
