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
  // 交互方案：3 顶部大类多行 + 下方小类（默认，2026-12-04 定稿）；1 换页 / 2 抽屉 / 4 向导 保留可试
  const uiVariant = ['1', '2', '3', '4'].indexOf(String(req.query.ui)) >= 0 ? String(req.query.ui) : '3';
  const form = fd.txFormData(ledgerId, req.session.userId);
  res.render('quick', {
    title: '快记',
    activeNav: 'new',
    bodyClass: 'is-quick',
    type,
    uiVariant,
    today: todayStr(),
    form,
    tree: type === 'income' ? form.incomeTree : form.expenseTree,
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
