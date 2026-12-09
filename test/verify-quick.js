'use strict';
/**
 * 回归：简洁版 / 快记
 *
 * A. 进程内：simple_mode 字段存在且默认关闭；只给大类 id 也能记账（category_id 落父分类）
 * B. HTTP 端到端（8099）：设置页开关 → 底部加号指向 /quick → 快记页渲染 20 个大类 →
 *    只选大类保存成功且列表显示大类名 → 金额为空被拒 → 关闭后入口恢复 /transactions/new
 *
 * 运行：node test/verify-quick.js
 */
const fs = require('node:fs');
const path = require('node:path');

const QUICK_DATA_DIR = path.join(__dirname, '..', 'data-verify-quick');
process.env.DATA_DIR = QUICK_DATA_DIR;
fs.rmSync(QUICK_DATA_DIR, { recursive: true, force: true });

const db = require('../src/db');
const auth = require('../src/lib/auth');
const txn = require('../src/lib/txn');

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? '  — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}  — ${detail}`); }
}

/* ============================ A. 进程内 ============================ */

console.log('\n=== A. 简洁版字段与「只选大类」记账 ===\n');

db.init();
const uid = Number(db.run(
  'INSERT INTO users (username, password_hash, display_name, avatar_color, is_admin, created_at) VALUES (?,?,?,?,1,?)',
  'quickadmin', auth.hashPassword('quick-pass-123'), '快记测试', '#4f7cff', db.nowStr()
).lastInsertRowid);
const ledgerId = Number(db.createDefaultLedger(uid, '快记测试'));
const accountId = Number(db.get('SELECT id FROM accounts WHERE ledger_id = ? LIMIT 1', ledgerId).id);

const cols = db.tableColumns('users');
check('users 表已有 simple_mode 字段', cols.includes('simple_mode'), cols.includes('simple_mode') ? '' : '迁移未生效');
check('新用户默认关闭简洁版', Number(db.get('SELECT simple_mode FROM users WHERE id = ?', uid).simple_mode) === 0);

const root = db.get(
  "SELECT * FROM categories WHERE is_system = 1 AND parent_id IS NULL AND kind = 'expense' LIMIT 1"
);
check('取到支出大类', !!root, root ? `#${root.id} ${root.name}` : '未找到');

const id1 = txn.createTransaction(ledgerId, uid, {
  type: 'expense', amount_cents: 1234, account_id: accountId, category_id: root.id,
  txn_date: db.todayStr(), note: '只选大类', source: 'quick',
});
const t1 = db.get('SELECT * FROM transactions WHERE id = ?', id1);
check('只给大类 id 也能记账', Number(t1.category_id) === Number(root.id), `category_id=${t1.category_id}`);
check('快记来源标记正确', t1.source === 'quick', t1.source);

/* ============================ B. HTTP 端到端 ============================ */

const BASE = 'http://127.0.0.1:8099';
let cookie = '';
async function req(method, p, { form, headers = {} } = {}) {
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  if (form) h['content-type'] = 'application/x-www-form-urlencoded';
  const res = await fetch(BASE + p, {
    method, headers: h,
    body: form ? new URLSearchParams(form).toString() : undefined,
    redirect: 'manual',
  });
  const sc = res.headers.getSetCookie?.() || [];
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, text: buf.toString('utf8') };
}
const csrfOf = (html) => (html.match(/name="_csrf"\s+value="([^"]+)"/) || [])[1];
/** 取底部导航中间大加号的 href（模板固定输出 <a href="..." class="fab" ...>） */
const fabHref = (html) => {
  const m = html.match(/<a href="([^"]+)" class="fab"[\s>]/);
  return m ? m[1] : '';
};

(async () => {
  console.log('\n=== B. 设置开关与快记流程（HTTP 端到端 8099）===\n');
  let up = true;
  try { await fetch(BASE + '/login'); } catch { up = false; }
  if (!up) {
    console.log('  SKIP  8099 未启动，跳过 HTTP 段。请先：PORT=8099 HOST=127.0.0.1 DATA_DIR=<repo>/data-verify node server.js');
    console.log(`\n结果：${pass} 通过 / ${fail} 失败（未含 HTTP 段）\n`);
    process.exit(fail ? 1 : 0);
  }

  let r = await req('GET', '/login');
  const login = await req('POST', '/login', { form: { _csrf: csrfOf(r.text), username: 'admin', password: process.env.ADMIN_PASSWORD || 'testadmin123' } });
  check('管理员登录', login.status === 302, `HTTP ${login.status}`);

  /* 默认：底部加号走完整表单 */
  r = await req('GET', '/');
  check('默认底部加号指向完整表单', fabHref(r.text) === '/transactions/new', fabHref(r.text));

  /* 设置页有开关，开启后入口切到 /quick */
  r = await req('GET', '/settings');
  check('设置页有「简洁版」开关', r.text.includes('简洁版') && r.text.includes('/settings/simple-mode'));
  const on = await req('POST', '/settings/simple-mode', { form: { _csrf: csrfOf(r.text), enabled: '1', back: '/settings' } });
  check('开启简洁版返回跳转', on.status === 302, `HTTP ${on.status}`);

  r = await req('GET', '/');
  check('开启后底部加号指向 /quick', fabHref(r.text) === '/quick', fabHref(r.text));
  check('侧边栏入口文案变成「快记」', r.text.includes('快记'));

  /* 快记页 */
  r = await req('GET', '/quick');
  check('快记页渲染成功', r.status === 200, `HTTP ${r.status}`);
  const cats = r.text.match(/class="q-cat" data-id="(\d+)"/g) || [];
  check('简洁版下大类精简为 12 个', cats.length === 12, `实际 ${cats.length} 个`);
  check('被裁掉的低频类不出现（保险）', !/class="cn">保险</.test(r.text));
  check('保留高频类（交通/医疗健康/育儿）', /class="cn">交通</.test(r.text) && /class="cn">医疗健康</.test(r.text) && /class="cn">育儿</.test(r.text));
  check('记账区常驻（金额与保存不依赖先选分类）', r.text.includes('id="q-bottom"') && !/id="q-bottom"[^>]*is-hidden/.test(r.text));
  const r2 = await req('GET', '/quick?ui=2');
  check('交互方案可切换（ui=2 抽屉）', r2.status === 200 && r2.text.includes('data-ui="2"'), `HTTP ${r2.status}`);
  const jt = r.text.match(/class="q-cat" data-id="(\d+)"[\s\S]{0,120}?交通/);
  check('分类里能找到「交通」', !!jt, jt ? `id=${jt[1]}` : '未找到');

  /* 只选大类 + 金额 → 保存 */
  const csrf = csrfOf(r.text);
  const bad = await req('POST', '/quick', { form: { _csrf: csrf, type: 'expense', category_id: jt[1], amount: '' } });
  check('金额为空被拒（跳回快记页）', bad.status === 302, `HTTP ${bad.status}`);

  // 分类必填：不选分类不能让流水落库（否则明细分类列空白、报表归「未分类」）
  const noCat = await req('POST', '/quick', { form: { _csrf: csrf, type: 'expense', category_id: '', amount: '6.60', note: '无分类应被拒' } });
  check('不选分类被拒', noCat.status === 302, `HTTP ${noCat.status}`);
  const listAfter = await req('GET', '/transactions');
  check('无分类那笔没有落库', !listAfter.text.includes('无分类应被拒'));

  const ok = await req('POST', '/quick', {
    form: { _csrf: csrf, type: 'expense', category_id: jt[1], amount: '8.80', txn_date: '', note: '快记E2E' },
  });
  check('只选大类保存成功', ok.status === 302, `HTTP ${ok.status}`);

  r = await req('GET', '/transactions');
  check('流水里出现这笔快记', r.text.includes('快记E2E'));
  check('流水显示大类名（未细分也归到大类）', /交通/.test(r.text), '');
  check('金额正确（8.80）', /8\.80/.test(r.text), '');

  /* 收入模式 */
  r = await req('GET', '/quick?type=income');
  check('收入模式渲染收入大类', r.status === 200 && r.text.includes('职业收入'), `HTTP ${r.status}`);

  /* 关闭后入口恢复 */
  r = await req('GET', '/settings');
  const off = await req('POST', '/settings/simple-mode', { form: { _csrf: csrfOf(r.text), enabled: '0', back: '/settings' } });
  check('关闭简洁版返回跳转', off.status === 302, `HTTP ${off.status}`);
  r = await req('GET', '/');
  check('关闭后加号恢复完整表单', fabHref(r.text) === '/transactions/new', fabHref(r.text));
  r = await req('GET', '/quick');
  const fullCats = r.text.match(/class="q-cat" data-id="(\d+)"/g) || [];
  check('关闭简洁版后快记页恢复 20 类（只影响入口，不动数据）', fullCats.length === 20, `实际 ${fullCats.length} 个`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
  try { fs.rmSync(QUICK_DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(fail ? 1 : 0);
})();
