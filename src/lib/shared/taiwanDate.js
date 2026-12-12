const TAIWAN_TIME_ZONE = 'Asia/Taipei';

function getTaiwanDateParts(date) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: TAIWAN_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  const parts = formatter.formatToParts(date);
  const partMap = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return {
    year: Number(partMap.year),
    month: Number(partMap.month),
    day: Number(partMap.day),
  };
}

export function getTaiwanDateString(date = new Date()) {
  const { year, month, day } = getTaiwanDateParts(date);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function addTaiwanDays(date, days) {
  const baseDate = typeof date === 'string' ? new Date(`${date}T00:00:00Z`) : date;
  const { year, month, day } = getTaiwanDateParts(baseDate);
  const shiftedDate = new Date(Date.UTC(year, month - 1, day));
  shiftedDate.setUTCDate(shiftedDate.getUTCDate() + days);
  return getTaiwanDateString(shiftedDate);
}

// ── 台灣時間的共用工具（全站只用這裡，不要自己加 8 小時）──
// 台灣沒有日光節約時間，固定 UTC+8。

const TAIWAN_OFFSET_MS = 8 * 60 * 60 * 1000;

/** 台灣「今天」的日期字串 YYYY-MM-DD（和 getTaiwanDateString() 相同，語意更清楚的別名） */
export function taiwanToday() {
  return getTaiwanDateString();
}

/**
 * 把一個時間點「平移 +8 小時」：回傳的 Date 用 getUTC*() 讀出來就是台灣的牆上時間。
 * 用來做「台灣時間的日期／週別比較」（例如判斷現在落在第幾週）。
 */
export function shiftToTaiwan(date) {
  return new Date(new Date(date).getTime() + TAIWAN_OFFSET_MS);
}

/** 現在的台灣牆上時間（見 shiftToTaiwan） */
export function taiwanNow() {
  return shiftToTaiwan(new Date());
}

/** 日期字串（YYYY-MM-DD）加減天數，回傳 YYYY-MM-DD（addTaiwanDays 的別名） */
export function addDays(date, days) {
  return addTaiwanDays(date, days);
}
