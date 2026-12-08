#!/usr/bin/env bash
# 企業洽案後台的走查截圖（批次 225、226）：先在另一個終端機跑 node tools/b2b-ui-check/serve.mjs，
# 再跑這支。用無頭 Chrome 截圖，不需要 playwright。
#   OUT=輸出資料夾 PREFIX=檔名前綴 bash tools/b2b-ui-check/shots.sh inbox clients
# 預設用「業務窗口」的個人連結；ADMIN=1 改用管理員（也是假資料裡的成員）。
# 手機寬度：無頭 Chrome 視窗最窄約 500px，所以手機那張是把頁面放進 390px 寬的 iframe（serve.mjs 的 /__phone）。
# 批次 226：新版 Chrome 的 iframe 會掉登入，手機那張改用 node tools/b2b-ui-check/phone-shot.mjs（DevTools 協定設 390px）。
set -uo pipefail
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
OUT="${OUT:-shots}"; PREFIX="${PREFIX:-b2b}"; PORT="${PORT:-5225}"
KEY="bd-demo-key-0000000000"; [ "${ADMIN:-}" = 1 ] && KEY="admin-demo-key-000000000"
mkdir -p "$OUT"
shot() { # 檔名 寬,高 網址
  timeout 40 "$CHROME" --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=6000 --window-size="$2" \
    --user-data-dir="$(mktemp -d)" --screenshot="$1" "$3" >/dev/null 2>&1
  echo "$1"
}
for tab in "$@"; do
  page="/b2b#k=$KEY&t=$tab"
  shot "$OUT/${PREFIX}-${tab}-1440.png" "1440,1800" "http://localhost:$PORT$page"
  shot "$OUT/${PREFIX}-${tab}-390.png" "390,1600" "http://localhost:$PORT/__phone?u=$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$page")"
done
