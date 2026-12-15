// 衍生數據的共用小工具（原本在多支 route 各寫一份）。

// 官網球員名字會帶 # ◎ ＊ * 這類標記，統一在這裡拿掉
export function cleanPlayerName(name) {
  return String(name || '').replace(/[#◎＊*]/g, '').trim()
}

// 出局數 → 局數字串：4 出局 → "1.1"、9 → "3.0"
export function formatIpFromOuts(outs) {
  const o = Math.max(0, Math.floor(Number(outs) || 0))
  return `${Math.floor(o / 3)}.${o % 3}`
}

// 局數（棒球寫法：6.1 = 6 又 1/3 局）→ 出局數：6.1 → 19、6.2 → 20
export function outsFromIp(ip) {
  const n = Number(ip) || 0
  const whole = Math.floor(n)
  return whole * 3 + Math.round((n - whole) * 10)
}

// 出局數 → 小數局數（19 出局 = 6.333… 局）。算 ERA／WHIP 這類「每局」比率時用的分母。
export const inningsFromOuts = (outs) => (Number(outs) || 0) / 3

/**
 * 比率 = 分子 / 分母，四捨五入到 decimals 位。
 *  · 分母 > 0：回傳比率（text: true 回字串 '3.50'，否則回數字 3.5）
 *  · 分母 = 0（沒投到局數）：
 *      noDenominator 'inf'（預設）→ 分子 > 0 回 'INF'，分子 = 0 回 0（或 '0.00'）
 *      noDenominator 'zero'       → 一律回 0（或 '0.00'）
 * ERA = ratio(自責分 * 9, 局數)；WHIP = ratio(保送 + 被安打, 局數)；K/9、BB/9、H/9 同理。
 */
export function ratio(numerator, denominator, { decimals = 2, text = false, noDenominator = 'inf' } = {}) {
  const fmt = (v) => (text ? v.toFixed(decimals) : Number(v.toFixed(decimals)))
  if (denominator > 0) return fmt(numerator / denominator)
  if (noDenominator === 'inf' && numerator > 0) return 'INF'
  return fmt(0)
}

// 每局的比率一律用「出局數」做整數運算（分子 × 27、分母 = 出局數；27 = 9 局 × 每局 3 出局），
// 不先把出局數除以 3 變成小數局數（浮點誤差會讓 .5 進位的邊界差 0.01）。和對戰卡片、單場數據表原本的算法一致。

/** ERA：9 局平均自責分 */
export const era = (earnedRuns, outs, opts) => ratio(27 * earnedRuns, Number(outs) || 0, opts)

/** WHIP：每局被上壘（保送＋被安打） */
export const whip = (walks, hits, outs, opts) => ratio(3 * (walks + hits), Number(outs) || 0, opts)

/** 每 9 局的比率（K/9、BB/9、H/9） */
export const per9 = (count, outs, opts) => ratio(27 * count, Number(outs) || 0, opts)
