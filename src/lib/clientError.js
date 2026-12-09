// 前端顯示錯誤用：訊息本身是中文（API 回傳的中文錯誤）就直接顯示；
// 瀏覽器或網路的英文技術訊息（Failed to fetch、Load failed、JSON 解析錯誤…）換成中文說明。
const HAS_CJK = /[\u4e00-\u9fff]/

export function errMsg(err, fallback = '發生未預期的錯誤，請稍後再試') {
  const raw = typeof err === 'string' ? err : (err && typeof err.message === 'string' ? err.message : '')
  if (raw && HAS_CJK.test(raw)) return raw
  if (/failed to fetch|load failed|networkerror|network request failed|network error/i.test(raw)) return '網路連線發生問題，請檢查網路後再試'
  if (/unexpected token|JSON|is not valid/i.test(raw)) return '伺服器回應格式錯誤，請稍後再試'
  return HAS_CJK.test(fallback) ? fallback : '發生未預期的錯誤，請稍後再試'
}
