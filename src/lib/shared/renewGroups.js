// 後台聯盟監控：把「續開」（renewed_from）串起來的聯盟分組。純函式，好測。
//   輸入 rows：已篩選、排序好的聯盟（每筆 { league_id, renewed_from }）。
//   輸出 [{ league, older, child }]：主列（最新一季）帶 older（往季，新到舊），
//   展開時往季以 child:true 緊接在主列後面。
// 資料異常（自我引用、互相引用、環狀、兩筆續開同一個舊盟）不能讓聯盟消失或重複：
//   不在任何正常續開鏈上的聯盟一律當主列平鋪。

// matchIds（選填，Set）：有搜尋／篩選時傳入符合條件的聯盟 id。只要鏈上任何一季符合就顯示那一串；
//   符合的是往季時，那一串自動展開（往季才看得到是哪一季符合）。不傳＝不篩選。
export function buildDisplayRows(rows, { expanded = new Set(), matchIds = null } = {}) {
  const byId = new Map(rows.map((l) => [l.league_id, l]))
  // 有效的往季連結：指向列表內別的聯盟（自我引用不算）
  const prevOf = (l) => {
    const p = l.renewed_from && l.renewed_from !== l.league_id ? byId.get(l.renewed_from) : null
    return p || null
  }
  const referenced = new Set()
  for (const l of rows) { const p = prevOf(l); if (p) referenced.add(p.league_id) }

  // 第一輪：沒被任何人續開的聯盟是鏈的最新一季，往回走並認領往季（已被認領的就停，避免重複）
  const olderOfHead = new Map()
  const claimed = new Set()
  for (const l of rows) {
    if (referenced.has(l.league_id)) continue
    const chain = []
    const seen = new Set([l.league_id])
    let p = prevOf(l)
    while (p && !seen.has(p.league_id) && !claimed.has(p.league_id)) {
      chain.push(p)
      seen.add(p.league_id)
      claimed.add(p.league_id)
      p = prevOf(p)
    }
    olderOfHead.set(l.league_id, chain)
  }

  // 第二輪：照原排序輸出。主列帶往季；被認領的往季不單獨出現；其餘（環狀等異常）平鋪
  const out = []
  for (const l of rows) {
    if (claimed.has(l.league_id)) continue
    const older = olderOfHead.get(l.league_id) || []
    if (matchIds && !matchIds.has(l.league_id) && !older.some((o) => matchIds.has(o.league_id))) continue
    out.push({ league: l, older, child: false })
    const open = expanded.has(l.league_id) || (matchIds && older.some((o) => matchIds.has(o.league_id)))
    if (open) for (const o of older) out.push({ league: o, older: [], child: true })
  }
  return out
}

/** 聯盟的賽季年份：優先看開始計分日（如 2026.3.28），沒有就用建立日的年份 */
export function seasonYear(league) {
  const m = /^(\d{4})/.exec(String(league?.start_scoring_on || ''))
  if (m) return m[1]
  const c = /^(\d{4})/.exec(String(league?.created_at || ''))
  return c ? c[1] : null
}
