import 'server-only'

// 自動選秀的備援選人：從「還能選的球員」裡挑出排名最前面的；排名拿不到（逾時、出錯、沒資料、都不在名單內）就隨機挑一位。
//   validPlayers：[{ player_id }]（已排除被選走與指定排除的人）
//   getRankings：() => Promise<[{ player_id }]>，依排名由前到後（直接呼叫 getRankedList，不再用 HTTP 打自己的 /rankings）
// timeoutMs：排名最多等這麼久（和原本 fetch 的 3 秒逾時一致），逾時就走隨機。
export async function pickBestAvailable({ validPlayers, getRankings, timeoutMs = 3000, random = Math.random, onError = () => {} }) {
  if (!validPlayers || validPlayers.length === 0) return null
  const validIds = new Set(validPlayers.map((p) => p.player_id))
  try {
    let timer
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('取得排名逾時')), timeoutMs) })
    let rankings
    try {
      rankings = await Promise.race([getRankings(), timeout])
    } finally {
      clearTimeout(timer)
    }
    if (Array.isArray(rankings)) {
      for (const row of rankings) if (validIds.has(row.player_id)) return row.player_id
    }
  } catch (e) {
    onError(e)
  }
  return validPlayers[Math.floor(random() * validPlayers.length)].player_id
}
