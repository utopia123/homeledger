#!/bin/sh
# ============================================================
# 家账簿 数据库恢复脚本（在 NAS 宿主机上执行，不是容器里）
#
# 用途：数据库损坏（database disk image is malformed）时，
#      自动挑选一个能通过完整性校验的备份，安全替换回去。
#
# 用法：
#   sh db-restore.sh /path/to/homeledger        # 该目录下有 docker-compose.yml 和 data/
#   sh db-restore.sh /path/to/homeledger/data   # 或直接指向 data 目录
#
# 做的事：
#   1) 停容器（避免边写边拷）
#   2) 把当前 data 整个拷一份到 data.broken-<时间>（留证据，可回退）
#   3) 列出所有候选：backup-*.db / pre-restore-*.db / 手动放进来的 *.db
#   4) 逐个用 SQLite 打开做 integrity_check，挑最新的「ok」
#   5) 替换前先删掉 -wal/-shm（这一步是上次恢复失败的常见原因）
#   6) 修正属主为 1000:1000（容器以 node 用户运行）
#   7) 重启容器并打印日志
# ============================================================
set -eu

IMG="${IMG:-ghcr.milu.moe/utopia123/homeledger:latest}"
CONTAINER="${CONTAINER:-homeledger}"
ARG="${1:-.}"

# ---------- 定位 data 目录 ----------
if [ -d "$ARG/data" ]; then
  DATA="$ARG/data"; APP="$ARG"
elif [ "$(basename "$ARG")" = "data" ] && [ -d "$ARG" ]; then
  DATA="$ARG"; APP="$(dirname "$ARG")"
else
  echo "用法：sh db-restore.sh <项目目录或 data 目录>" >&2
  exit 2
fi
echo "项目目录：$APP"
echo "数据目录：$DATA"

TS="$(date +%Y%m%d-%H%M%S)"
BROKEN="$DATA.broken-$TS"

# ---------- 1. 停容器 ----------
if docker ps --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  echo "→ 停止容器 $CONTAINER"
  docker stop "$CONTAINER" >/dev/null
else
  echo "→ 容器 $CONTAINER 未在运行，跳过停止"
fi

# ---------- 2. 现场备份 ----------
echo "→ 备份当前数据到 $BROKEN"
cp -a "$DATA" "$BROKEN"

# ---------- 3. 找候选 ----------
echo "→ 当前目录内容："
ls -lh "$DATA" | sed 's/^/    /'

CANDIDATES="$(ls -1t "$DATA"/backup-*.db "$DATA"/pre-restore-*.db 2>/dev/null || true)"
if [ -z "$CANDIDATES" ]; then
  echo ""
  echo "!! 没找到 backup-*.db 或 pre-restore-*.db"
  echo "   请把你下载的备份（homeledger-YYYY-MM-DD.db）改名放进 $DATA/ 再跑一次本脚本，"
  echo "   或直接：cp 你的备份.db $DATA/candidate.db && sh $0 $DATA"
  exit 3
fi

# ---------- 4. 逐个校验 ----------
echo "→ 逐个校验完整性（用应用镜像里的 node:sqlite，不额外拉镜像）"
GOOD=""
for f in $CANDIDATES; do
  base="$(basename "$f")"
  out="$(docker run --rm -v "$DATA:/data:ro" --entrypoint node "$IMG" -e "
    try {
      const { DatabaseSync } = require('node:sqlite');
      const d = new DatabaseSync('/data/$base', { readOnly: true });
      const r = d.prepare('PRAGMA integrity_check').all();
      const users = d.prepare(\"SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name='users'\").get();
      const cnt = d.prepare('SELECT COUNT(*) AS c FROM users').get();
      const txn = d.prepare('SELECT COUNT(*) AS c FROM transactions').get();
      console.log((r[0].integrity_check === 'ok' ? 'OK' : 'BAD') + ' users=' + cnt.c + ' txns=' + txn.c + ' hasUsersTable=' + users.c);
      d.close();
    } catch (e) { console.log('ERR ' + e.message); }
  " 2>/dev/null || echo "ERR docker")"
  echo "    $base → $out"
  case "$out" in
    OK*) [ -z "$GOOD" ] && GOOD="$f" ;;
  esac
done

if [ -z "$GOOD" ]; then
  echo ""
  echo "!! 所有候选都没通过校验。下一步是抢救原库（能救回多少算多少）："
  echo "   docker run --rm -v \"$DATA:/data\" keinos/sqlite3 sh -c \\"
  echo "     'sqlite3 /data/homeledger.db \".recover\" | sqlite3 /data/recovered.db'"
  echo "   再执行：sh $0 $DATA   （recovered.db 不在候选里，先 mv 成 backup-$(date +%Y%m%d).db）"
  exit 4
fi

echo "→ 选用：$GOOD"

# ---------- 5. 替换（关键：先删 -wal/-shm）----------
echo "→ 删除残留 -wal/-shm"
rm -f "$DATA/homeledger.db-wal" "$DATA/homeledger.db-shm"
echo "→ 写入新库"
cp "$GOOD" "$DATA/homeledger.db"

# ---------- 6. 属主 ----------
echo "→ 修正属主为 1000:1000"
chown -R 1000:1000 "$DATA" 2>/dev/null || echo "    (chown 失败，若容器起不来请手动 chown -R 1000:1000 $DATA)"

# ---------- 7. 启动 ----------
echo "→ 启动容器"
if [ -f "$APP/docker-compose.yml" ]; then
  (cd "$APP" && docker compose up -d) || docker start "$CONTAINER"
else
  docker start "$CONTAINER"
fi

sleep 5
echo "→ 最近日志："
docker logs --tail 25 "$CONTAINER" 2>&1 | sed 's/^/    /'
echo ""
echo "完成。坏库现场保留在：$BROKEN"
echo "若仍报 malformed，把上面日志发我，改用 .recover 路线。"
