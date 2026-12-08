'use strict';
/**
 * 简洁版（精简记账）下的分类裁剪表。
 *
 * 原则：只裁「选择入口」，不动数据库里的分类，也不动历史数据。
 *   - 快记页（日常随手记）→ 只列高频大类
 *   - 完整表单 / 明细 / 报表 / 预算 → 仍是完整 20 类，保证历史记录都能查、能统计
 *
 * 砍掉的 8 个都是低频或年度性开支：保险、宠物、运动健身、旅行、
 * 美容护理、数码科技、办公经营、金融支出。
 * 需要记这些时走「完整表单」即可。
 */
const KEEP = {
  expense: [
    '餐饮', '交通', '购物', '居住', '通讯',
    '医疗健康', '教育', '育儿', '服饰', '人情往来', '娱乐', '其他支出',
  ],
  income: ['职业收入', '经营收入', '投资理财', '其他收入'],
};

/**
 * 按白名单裁剪大类树，保持原顺序。
 * 自定义账本里若白名单命中太少，用其余大类补齐到同样数量，避免出现空页。
 */
function trim(tree, kind) {
  const list = tree || [];
  const keep = KEEP[kind] || [];
  const picked = [];
  const rest = [];
  const seen = {};
  list.forEach(function (r) {
    // 同名分类只留第一个：系统分类和用户自建分类可能重名（如两个「餐饮」），
    // 直接按名字匹配会让快记页出现两个一模一样的按钮
    if (seen[r.name]) return;
    seen[r.name] = true;
    (keep.indexOf(r.name) >= 0 ? picked : rest).push(r);
  });
  const target = Math.min(keep.length || list.length, picked.length + rest.length);
  while (picked.length < target && rest.length) picked.push(rest.shift());
  // 按原树顺序输出，避免白名单顺序覆盖用户自定义排序
  return picked.sort(function (a, b) {
    return list.indexOf(a) - list.indexOf(b);
  });
}

module.exports = { KEEP, trim };
