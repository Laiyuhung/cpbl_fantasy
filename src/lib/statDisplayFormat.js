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
export const STAT_FORMAT_GUIDE = {
  threeDecimalsNoLeadingZero: ['AVG', 'OBP', 'SLG', 'OPS', 'OBPA', 'WIN%'],
  twoDecimals: ['ERA', 'WHIP', 'K/9', 'BB/9', 'H/9', 'K/BB', 'FP'],
  inningsNotation: ['IP'],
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

export const formatStatDisplayValue = (value, statKey) => {
  if (value === null || value === undefined || value === '' || value === '-') return '-';

  if (typeof value === 'string' && value.trim().toUpperCase() === 'INF') return 'INF';

  const num = Number(value);
  if (!Number.isFinite(num)) return value;

  const abbr = extractStatAbbr(statKey);

  if (abbr === 'IP') return formatInningsPitched(num);
  if (STAT_FORMAT_GUIDE.threeDecimalsNoLeadingZero.includes(abbr)) return withLeadingDot(num.toFixed(3));
  if (STAT_FORMAT_GUIDE.twoDecimals.includes(abbr)) return num.toFixed(2);

  return value;
};
