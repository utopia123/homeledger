'use strict';
/**
 * 主题注册表：4 套配色，全部由 CSS 变量驱动（见 public/css/app.css）。
 * key 与 <html data-theme> 一致；dark 用于需要区分的少量逻辑（如顶栏图标）。
 */
const THEMES = [
  { key: 'light', name: '清爽蓝', desc: '默认 · 冷灰底 + 品牌蓝', dot: '#3d6df5', dark: false },
  { key: 'mint',  name: '青竹绿', desc: '护眼 · 灰绿底 + 竹青主色', dot: '#14805c', dark: false },
  { key: 'warm',  name: '暖陶橙', desc: '纸感 · 米色底 + 陶土主色', dot: '#b25f2b', dark: false },
  { key: 'dark',  name: '夜幕黑', desc: '深色 · 低亮度，夜间不刺眼', dot: '#151b26', dark: true },
];

const KEYS = THEMES.map((t) => t.key);

/** 取主题信息；非法值回落到默认 */
function byKey(key) {
  return THEMES.find((t) => t.key === key) || THEMES[0];
}

/** 顶栏一键切换：按 清爽蓝 → 青竹绿 → 暖陶橙 → 夜幕黑 → 清爽蓝 循环 */
function nextKey(key) {
  const i = KEYS.indexOf(byKey(key).key);
  return KEYS[(i + 1) % KEYS.length];
}

/** 是否深色（图表、图标等少数地方要判断） */
function isDark(key) {
  return byKey(key).dark;
}

module.exports = { THEMES, KEYS, byKey, nextKey, isDark };
