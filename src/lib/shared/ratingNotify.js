import { tierOf } from './rating.js'
import { tierMeta, provisionalProgressText } from './ratingTiers.js'

// 每次結算後的積分通知（issue #484 PR 8）：純函式，不碰資料庫、不讀時間。
//   rows：這次重放算出的歷史列（ratingReplay 的輸出，camelCase）
//   ratings：重放後每位玩家目前的 { rating, games }
//   prevLast：Map（managerId → 結算前 manager_ratings.last_batch_date）。只通知「比這個日期更新的結算日」，所以每個結算日只通知一次
// 每位玩家每次最多一則：只取他「新結算的日子」中最新的一天（一次補結算多天也只有一則）。
// 通知種類用既有的 system（沒有個別開關，全站通知總開關仍然有效）；dedupe 是 rating:<結算日>，資料庫的唯一索引（manager_id, dedupe_key）保證重跑不會重複。
const round1 = (n) => Math.round(Math.abs(n) * 10) / 10
const signed = (n) => (n > 0 ? `+${round1(n).toFixed(1)}` : n < 0 ? `−${round1(n).toFixed(1)}` : '±0')
const RESULT = { win: '勝', loss: '負', tie: '和' }

export function buildRatingNotifications({ rows, ratings, prevLast }) {
  const latest = new Map() // managerId → { date, rows }
  for (const r of rows || []) {
    const date = String(r.batchDate).slice(0, 10)
    const prev = prevLast?.get?.(r.managerId)
    if (prev && date <= String(prev).slice(0, 10)) continue
    const cur = latest.get(r.managerId)
    if (!cur || date > cur.date) latest.set(r.managerId, { date, rows: [r] })
    else if (date === cur.date) cur.rows.push(r)
  }
  const out = []
  for (const [managerId, { date, rows: day }] of latest) {
    const now = ratings?.[managerId]
    if (!now) continue
    const change = day.reduce((s, r) => s + (Number(r.delta) || 0) + (Number(r.anchorPull) || 0), 0)
    const tier = tierOf(now.rating, now.games)
    const tierText = tier.key === 'provisional' ? provisionalProgressText(now.games) : tierMeta(tier.key).name
    const record = ['win', 'loss', 'tie'].map((k) => [k, day.filter((r) => r.result === k).length]).filter(([, n]) => n > 0).map(([k, n]) => `${n}${RESULT[k]}`).join(' ')
    out.push({
      manager: managerId,
      league: null,
      kind: 'system',
      title: `積分結算 ${signed(change)}：目前 ${Number(now.rating).toFixed(2)} 分`,
      body: `${date} 結算 ${day.length} 場（${record}），${tierText}。`,
      link: '/rating',
      dedupe: `rating:${date}`,
    })
  }
  return out.sort((a, b) => (a.manager < b.manager ? -1 : a.manager > b.manager ? 1 : 0))
}
