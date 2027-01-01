// 「分享這個遊戲」：手機優先叫出系統的分享面板（LINE、Messenger…），不支援就複製連結。
// 純函式（不碰 window），方便測試：瀏覽器物件 nav 由呼叫端傳入。
export const SHARE_TITLE = 'CPBL Fantasy｜中華職棒 Fantasy 棒球'
export const SHARE_TEXT = '一起來玩中華職棒 Fantasy 棒球！建立聯盟、選秀、每週對戰。'

export function buildShareData(origin) {
  return { title: SHARE_TITLE, text: SHARE_TEXT, url: String(origin || '').replace(/\/+$/, '') + '/' }
}

/**
 * preferSheet：手機（觸控裝置）才叫出系統分享面板；電腦一律複製連結。
 * 回傳 'shared'（系統分享面板送出）、'cancelled'（使用者關掉面板，不算錯）、
 * 'copied'（已複製連結）或 'failed'（都不行，呼叫端提示手動複製）。
 */
export async function shareGame({ origin, nav, preferSheet = true }) {
  const data = buildShareData(origin)
  // preferSheet=false（電腦）：Windows／Mac 的 Chrome、Edge、Safari 也有 navigator.share，會跳出作業系統的分享視窗而不是複製，所以電腦直接複製連結
  if (preferSheet && nav && typeof nav.share === 'function' && (typeof nav.canShare !== 'function' || nav.canShare(data))) {
    try {
      await nav.share(data)
      return 'shared'
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled'
      // 其他錯誤（例如不在安全環境）→ 退回複製連結
    }
  }
  try {
    await nav.clipboard.writeText(`${data.text}\n${data.url}`)
    return 'copied'
  } catch {
    return 'failed'
  }
}
