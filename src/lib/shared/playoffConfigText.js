// 季後賽賽制設定值（league_settings.playoffs，例如 '4 teams - 2 weeks'）→ 畫面上的中文（'4 隊・2 週'）。純函式。
// 格式與全站其他設定頁相同（labels.js 的 optionLabel 也走這裡）：隊數與週數之間用「・」。
//   '4 teams - 2 weeks' → '4 隊・2 週'；'2 teams - 1 week' → '2 隊・1 週'；'No playoffs' → '無季後賽'
//   空值（空字串／null／undefined）→ ''；看不懂的字串原樣回傳（不丟例外）。容忍多餘空白與大小寫。

/** '4 teams - 2 weeks' → { teams: 4, weeks: 2 }；不是這個格式回 null。 */
export function parsePlayoffConfig(raw) {
  if (raw === null || raw === undefined) return null
  const m = String(raw).trim().match(/^(\d+)\s*teams?\s*-\s*(\d+)\s*weeks?$/i)
  return m ? { teams: Number(m[1]), weeks: Number(m[2]) } : null
}

export function playoffConfigText(raw) {
  if (raw === null || raw === undefined) return ''
  const s = String(raw).trim()
  if (!s) return ''
  if (/^no\s+playoffs$/i.test(s)) return '無季後賽'
  const cfg = parsePlayoffConfig(s)
  return cfg ? `${cfg.teams} 隊・${cfg.weeks} 週` : s
}
