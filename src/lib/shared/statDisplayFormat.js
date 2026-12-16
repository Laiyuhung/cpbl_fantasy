import { abbrsWithDecimals } from './statCategories.js';

export const extractStatAbbr = (statKey) => {
  const raw = String(statKey || '').trim();
  if (!raw) return '';

  const matches = raw.match(/\(([^)]+)\)/g);
  if (matches && matches.length > 0) {
    return matches[matches.length - 1].replace(/[()]/g, '').trim().toUpperCase();
  }

  const prefixed = raw.match(/^[bp]_([\w/%+.-]+)$/i);
  if (prefixed && prefixed[1]) {
    return prefixed[1].trim().toUpperCase();
  }

  return raw.toUpperCase();
};

const withLeadingDot = (fixedText) => fixedText.replace(/^(-?)0\./, '$1.');

// ── 全站「計算型數據」統一格式（棒球慣例）──────────────────────────────
//   AVG、OBP、SLG、OPS、OBPA、WIN%：3 位小數、省略開頭的 0（.333、.667；超過 1 就是 1.012）
//   ERA、WHIP、K/9、BB/9、H/9、K/BB：2 位小數（3.45、0.95）
//   IP：局數 + 出局數（9.1 = 9 又 1/3 局、23.0）
//   FP：2 位小數
//   INF 原樣顯示；沒有值顯示 -；計次型數據（H、HR、RBI…）不處理，原值顯示
//   小數位數取自 statCategories.js 每個項目的 decimals（FP 不是數據項目，固定 2 位）。
export const STAT_FORMAT_GUIDE = {
  threeDecimalsNoLeadingZero: abbrsWithDecimals(3),
  twoDecimals: [...abbrsWithDecimals(2), 'FP'],
  inningsNotation: abbrsWithDecimals(1),
};

// 資料庫的 IP 是 9.1、17.2 這種「局.出局數」寫法（出局數只會是 0、1、2）；
// 如果拿到的是真正的小數（9.333），就換算成出局數再顯示。
export const formatInningsPitched = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  const whole = Math.floor(num + 1e-9);
  const tenth = Math.round((num - whole) * 10);
  if (Math.abs((num - whole) * 10 - tenth) < 0.05 && tenth >= 0 && tenth <= 2) return `${whole}.${tenth}`;
  const outs = Math.round(num * 3);
  return `${Math.floor(outs / 3)}.${outs % 3}`;
};

// 資料庫用 999999 代表「無限大」（K/BB 的 BB=0、0 局有失分的 ERA／WHIP…），顯示時一律換成 INF
export const INF_SENTINEL = 999999;

const pick = (row, names) => {
  for (const n of names) {
    const v = row?.[n];
    if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
};

/**
 * 這個比率是不是「無限大」？依原始數字判斷（row 是那一列的計次數據，欄位名稱 k／bb／h／er／out／ip 或 p_ 開頭都可以）：
 *   K/BB   ：BB 是 0 而且 K 大於 0
 *   ERA    ：0 局而且有失責分     WHIP、BB/9、H/9、K/9：0 局而且分子大於 0
 * 0 局什麼都沒發生（0／0）不是無限大，維持各處原本的顯示。
 */
export const isInfiniteRate = (statKey, row) => {
  if (!row) return false;
  const abbr = extractStatAbbr(statKey);
  const k = pick(row, ['k', 'p_k', 'strikeouts']);
  const bb = pick(row, ['bb', 'p_bb', 'walks']);
  if (abbr === 'K/BB') return bb === 0 && k !== null && k > 0;
  if (!['ERA', 'WHIP', 'BB/9', 'H/9', 'K/9'].includes(abbr)) return false;
  let outs = pick(row, ['out', 'outs', 'p_outs', 'total_outs']);
  if (outs === null) {
    const ip = pick(row, ['ip', 'p_ip', 'innings_pitched', 'ip_display']);
    if (ip === null) return false;
    outs = Math.round(Math.floor(ip + 1e-9) * 3 + (ip - Math.floor(ip + 1e-9)) * 10);
  }
  if (outs !== 0) return false;
  const h = pick(row, ['h', 'p_h', 'hits_allowed']);
  const er = pick(row, ['er', 'p_er', 'earned_runs']);
  if (abbr === 'ERA') return er !== null && er > 0;
  if (abbr === 'WHIP') return (bb ?? 0) + (h ?? 0) > 0;
  if (abbr === 'BB/9') return bb !== null && bb > 0;
  if (abbr === 'H/9') return h !== null && h > 0;
  return k !== null && k > 0; // K/9
};

export const formatStatDisplayValue = (value, statKey, row = null) => {
  if (row && isInfiniteRate(statKey, row)) return 'INF';
  if (value === null || value === undefined || value === '' || value === '-') return '-';

  if (typeof value === 'string' && value.trim().toUpperCase() === 'INF') return 'INF';

  const num = Number(value);
  if (!Number.isFinite(num)) return value;
  if (num >= INF_SENTINEL) return 'INF';

  const abbr = extractStatAbbr(statKey);

  if (abbr === 'IP') return formatInningsPitched(num);
  if (STAT_FORMAT_GUIDE.threeDecimalsNoLeadingZero.includes(abbr)) return withLeadingDot(num.toFixed(3));
  if (STAT_FORMAT_GUIDE.twoDecimals.includes(abbr)) return num.toFixed(2);

  return value;
};
