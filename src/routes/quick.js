'use strict';
/**
 * 快记（简洁版）
 *
 * 面向「只想赶紧记一笔」的场景：先点大类 → 填金额 → 日期/备注（都可直接用默认值）→ 存。
 * 与 /transactions/new 的分工：
 *   · 完整表单 → 转账/借贷/投资/分账/标签/报销等全部能力，字段多
 *   · 快记     → 只有支出/收入，大类即可（细分可选），账户自动取第一个，一键保存
 * 是否走快记由「设置 → 简洁版」的开关控制（个人级 users.simple_mode）。
 */
const express = require('express');
const { get, todayStr } = require('../db');
const auth = require('../lib/auth');
const txn = require('../lib/txn');
const fd = require('../lib/formdata');
const u = require('../lib/util');

const router = express.Router();

/**
 * 简洁版的「常用分类」清单。
 * 完整表单里 20 个大类一个不少；快记只默认露出最常用的这几个，
 * 其余收进「更多分类」，避免一屏铺 20 个反而难找。
 * 账本里若没有这些系统分类（用户自建分类），会自动用其余大类补齐到同样数量。
 */
const QUICK_PRIMARY = {
  expense: ['餐饮', '交通', '购物', '居住', '通讯', '娱乐', '医疗健康', '教育', '人情往来', '其他支出'],
  income: ['职业收入', '经营收入', '投资理财', '其他收入'],
};

/** 把大类树拆成「常用」与「更多」两组 */
function splitQuick(tree, kind) {
  const names = QUICK_PRIMARY[kind] || [];
  const primary = [];
  const more = [];
  (tree || []).forEach(function (r) {
    (names.indexOf(r.name) >= 0 ? primary : more).push(r);
  });
  // 自定义账本里可能命中很少，用其余大类补到 10 个（收入本来就 4 个，不用补）
  const target = Math.min(10, (tree || []).length);
  while (primary.length < target && more.length) primary.push(more.shift());
  return { primary, more };
}

/** 账本里第一个可用账户（快记的默认账户，避免为了记一笔还要选账户） */
function defaultAccountId(ledgerId) {
  const row = get(
    'SELECT id FROM accounts WHERE ledger_id = ? AND is_archived = 0 ORDER BY sort_order, id LIMIT 1',
    ledgerId
  );
  return row ? Number(row.id) : null;
}

router.get('/quick', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const type = req.query.type === 'income' ? 'income' : 'expense';
  const form = fd.txFormData(ledgerId, req.session.userId);
  const tree = type === 'income' ? form.incomeTree : form.expenseTree;
  res.render('quick', {
    title: '快记',
    activeNav: 'new',
    bodyClass: 'is-quick',
    type,
    today: todayStr(),
    form,
    cats: splitQuick(tree, type),
    defaultAccountId: defaultAccountId(ledgerId),
  });
});

router.post('/quick', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const type = req.body.type === 'income' ? 'income' : 'expense';
  const amount = u.parseAmountToCents(req.body.amount);
  if (!amount) {
    res.flash('error', '请填写金额');
    return res.redirect(`/quick?type=${type}`);
  }

  const accountId = (req.body.account_id ? Number(req.body.account_id) : 0) || defaultAccountId(ledgerId);
  if (!accountId) {
    res.flash('error', '还没有可用账户，请先到「账户管理」建一个');
    return res.redirect('/accounts');
  }

  try {
    const id = txn.createTransaction(ledgerId, req.session.userId, {
      type,
      amount_cents: amount,
      account_id: accountId,
      // 只选了大类也能记：category_id 直接是父分类，统计时会归到该大类
      category_id: req.body.category_id || null,
      txn_date: /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.txn_date || '')) ? req.body.txn_date : todayStr(),
      note: req.body.note || '',
      status: 'cleared',
      source: 'quick',
    });
    auth.audit(req, 'txn.create', {
      entity: 'transaction', entityId: id, ledgerId,
      detail: `快记 ${type} ${(amount / 100).toFixed(2)}`,
    });
    res.flash('success', `已记账 ${u.money(amount)}${req.body.note ? ' · ' + String(req.body.note).slice(0, 20) : ''}`);
  } catch (e) {
    res.flash('error', e.message);
  }
  // 回到快记页继续记下一笔（家庭记账经常连着记好几笔）
  res.redirect(`/quick?type=${type}`);
});

module.exports = router;
