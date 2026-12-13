// 戰績表同分排序的參考實作（純函式）。
// 資料庫裡 mv_league_standings 的 rank 用同一套規則（supabase/migrations/20270117_standings_tiebreak.sql），
// 這支檔案用來寫測試、並在遷移前後對照結果。
//
// 規則：勝率相同 →
//   ① 同分球員彼此之間的例行賽對戰（沒交手過算 0.5）
//   ② 各自「最近一次已結算對戰」的淨分（自己得分 − 對手得分）
//   ③ 抽籤（每位成員一個固定的 lot，大的在前）
// 每次切開後，仍同分的小組會從 ① 重新比。

const r9 = (x) => Math.round(x * 1e9) / 1e9

// matchups: [{ a, b, scoreA, scoreB, winner, isTie, tieCats, week }]，只傳已結算的例行賽
export function sidesOf(matchups, isCategory) {
  const rows = []
  for (const m of matchups) {
    const tie = !!m.isTie
    const sa = Number(m.scoreA) || 0
    const sb = Number(m.scoreB) || 0
    rows.push({
      mid: m.a, oid: m.b ?? null, wk: m.week,
      w: isCategory ? sa : (m.winner === m.a ? 1 : 0),
      l: isCategory ? sb : (m.winner != null && m.winner !== m.a && !tie ? 1 : 0),
      t: isCategory ? Number(m.tieCats) || 0 : (tie ? 1 : 0),
      net: m.b == null ? 0 : sa - sb,
    })
    if (m.b != null) {
      rows.push({
        mid: m.b, oid: m.a, wk: m.week,
        w: isCategory ? sb : (m.winner === m.b ? 1 : 0),
        l: isCategory ? sa : (m.winner != null && m.winner !== m.b && !tie ? 1 : 0),
        t: isCategory ? Number(m.tieCats) || 0 : (tie ? 1 : 0),
        net: sb - sa,
      })
    }
  }
  return rows
}

function splitByKey(ids, keyOf, resolve) {
  const keys = ids.map(keyOf)
  if (new Set(keys).size <= 1) return null
  const sorted = ids
    .map((id, i) => ({ id, k: keys[i] }))
    .sort((x, y) => (y.k - x.k) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
  const out = []
  let grp = []
  let prev
  for (const row of sorted) {
    if (grp.length && row.k !== prev) { out.push(...resolve(grp)); grp = [] }
    grp.push(row.id)
    prev = row.k
  }
  out.push(...resolve(grp))
  return out
}

// members: [{ id, lot }]；回傳 id 由高到低
export function resolveTie(ids, sides, lots) {
  if (ids.length <= 1) return [...ids]
  const set = new Set(ids)
  const resolve = (g) => resolveTie(g, sides, lots)

  const h2h = (id) => {
    let w = 0, l = 0, t = 0
    for (const s of sides) if (s.mid === id && s.oid != null && set.has(s.oid)) { w += s.w; l += s.l; t += s.t }
    return w + l + t === 0 ? 0.5 : r9((w + 0.5 * t) / (w + l + t))
  }
  let r = splitByKey(ids, h2h, resolve)
  if (r) return r

  const lastNet = (id) => {
    const mine = sides.filter((s) => s.mid === id)
    if (!mine.length) return 0
    const last = Math.max(...mine.map((s) => s.wk))
    return mine.filter((s) => s.wk === last).reduce((a, s) => a + s.net, 0)
  }
  r = splitByKey(ids, lastNet, resolve)
  if (r) return r

  return [...ids].sort((x, y) => (lots[y] - lots[x]) || (x < y ? -1 : x > y ? 1 : 0))
}

// 回傳 { managerId: rank }（1..n）。整季都沒有已結算對戰 → 全部第 1。
export function strictRanks({ members, matchups, isCategory, lots }) {
  const sides = sidesOf(matchups, isCategory)
  if (!sides.length) return Object.fromEntries(members.map((m) => [m, 1]))
  const pk = (id) => {
    let w = 0, l = 0, t = 0
    for (const s of sides) if (s.mid === id) { w += s.w; l += s.l; t += s.t }
    return w + l + t === 0 ? 0 : r9((2 * w + t) / (2 * (w + l + t)))
  }
  const sorted = [...members].sort((x, y) => (pk(y) - pk(x)) || (x < y ? -1 : x > y ? 1 : 0))
  const ordered = []
  let grp = []
  let prev
  for (const id of sorted) {
    const k = pk(id)
    if (grp.length && k !== prev) { ordered.push(...resolveTie(grp, sides, lots)); grp = [] }
    grp.push(id)
    prev = k
  }
  if (grp.length) ordered.push(...resolveTie(grp, sides, lots))
  return Object.fromEntries(ordered.map((id, i) => [id, i + 1]))
}
