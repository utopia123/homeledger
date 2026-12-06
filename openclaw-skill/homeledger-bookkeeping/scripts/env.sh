#!/bin/sh
# 加载家账簿配置到当前 shell。
# 用法：
#   cd "<技能目录>" && . ./scripts/env.sh
# （source 时 $0 是外层 shell，不能用它算路径，所以这里按当前目录向上找配置）
#
# 配置优先级：已有环境变量 > config.env > config.json
# 本脚本只 export HOMELEDGER_URL / HOMELEDGER_TOKEN，不产生其他输出。

_hl_find() {
  # 从当前目录向上最多找 3 层，定位技能根目录（含 config.env 或 config.json）
  for _d in . .. ../.. ../../..; do
    if [ -f "$_d/config.env" ] || [ -f "$_d/config.json" ]; then
      (CDPATH= cd -- "$_d" && pwd)
      return 0
    fi
  done
  return 1
}

_hl_root=""
if [ -n "${HOMELEDGER_CONFIG:-}" ] && [ -f "$HOMELEDGER_CONFIG" ]; then
  _hl_root=$(dirname "$HOMELEDGER_CONFIG")
else
  _hl_root=$(_hl_find || true)
fi

if [ -z "$_hl_root" ]; then
  echo "配置缺失：在技能目录下建 config.env（复制 config.env.example），或先 cd 到技能目录再 source 本脚本" >&2
  return 2 2>/dev/null || exit 2
fi

if [ -f "$HOMELEDGER_CONFIG" ] 2>/dev/null; then
  # shellcheck disable=SC1090
  . "$HOMELEDGER_CONFIG"
elif [ -z "${HOMELEDGER_URL:-}" ] || [ -z "${HOMELEDGER_TOKEN:-}" ]; then
  [ -f "$_hl_root/config.env" ] && . "$_hl_root/config.env"
fi

if [ -z "${HOMELEDGER_TOKEN:-}" ] && [ -f "$_hl_root/config.json" ]; then
  [ -z "${HOMELEDGER_URL:-}" ] && HOMELEDGER_URL=$(sed -n 's/.*"url"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$_hl_root/config.json" | head -1)
  HOMELEDGER_TOKEN=$(sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$_hl_root/config.json" | head -1)
fi

if [ -z "${HOMELEDGER_URL:-}" ] || [ -z "${HOMELEDGER_TOKEN:-}" ]; then
  echo "配置缺失：$_hl_root 下的 config.env 没填 url/token" >&2
  return 2 2>/dev/null || exit 2
fi

HOMELEDGER_URL=${HOMELEDGER_URL%/}
export HOMELEDGER_URL HOMELEDGER_TOKEN
