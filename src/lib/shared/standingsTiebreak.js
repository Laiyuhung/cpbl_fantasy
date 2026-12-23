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

function splitByKey(ids, keyOf, resolve, log, step) {
  const keys = ids.map(keyOf)
  if (new Set(keys).size <= 1) return null
  const sorted = ids
    .map((id, i) => ({ id, k: keys[i] }))
    .sort((x, y) => (y.k - x.k) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
  if (log) {
    const bucketOf = {}
    let b = -1, last
    for (const row of sorted) { if (b < 0 || row.k !== last) b++; bucketOf[row.id] = b; last = row.k }
    log.push({ step, keys: Object.fromEntries(sorted.map((r) => [r.id, r.k])), bucketOf, group: ids.length })
  }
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
export function resolveTie(ids, sides, lots, log) {
  if (ids.length <= 1) return [...ids]
  const set = new Set(ids)
  const resolve = (g) => resolveTie(g, sides, lots, log)

  const h2h = (id) => {
    let w = 0, l = 0, t = 0
    for (const s of sides) if (s.mid === id && s.oid != null && set.has(s.oid)) { w += s.w; l += s.l; t += s.t }
    return w + l + t === 0 ? 0.5 : r9((w + 0.5 * t) / (w + l + t))
  }
  let r = splitByKey(ids, h2h, resolve, log, 'h2h')
  if (r) return r

  const lastNet = (id) => {
    const mine = sides.filter((s) => s.mid === id)
    if (!mine.length) return 0
    const last = Math.max(...mine.map((s) => s.wk))
    return mine.filter((s) => s.wk === last).reduce((a, s) => a + s.net, 0)
  }
  r = splitByKey(ids, lastNet, resolve, log, 'lastNet')
  if (r) return r

  const byLot = [...ids].sort((x, y) => (lots[y] - lots[x]) || (x < y ? -1 : x > y ? 1 : 0))
  if (log) log.push({ step: 'lot', keys: Object.fromEntries(ids.map((id) => [id, lots[id]])), bucketOf: Object.fromEntries(byLot.map((id, i) => [id, i])), group: ids.length })
  return byLot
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

// ── 同分時「誰前誰後、為什麼」的說明（戰績表上顯示用）──────────────────────────────

/** 兩人是在哪一關分開的：回傳 { step, a, b, group }（a、b 是這一關他們各自的值）；沒找到回傳 null。 */
export function explainPair(log, x, y) {
  for (const e of log) {
    if (!(x in e.keys) || !(y in e.keys)) continue
    if (e.bucketOf[x] === e.bucketOf[y]) continue
    return { step: e.step, a: e.keys[x], b: e.keys[y], group: e.group }
  }
  return null
}

const sameOrder = (a, b) => a.length === b.length && a.every((v, i) => v === b[i])

/**
 * rows：畫面上的戰績列（由上到下，含 manager_id、wins、losses、ties、win_pct、rank）。
 * matchups：這個聯盟的例行賽對戰 [{ a, b, scoreA, scoreB, winner, isTie, tieCats, week }]（呼叫端不用先過濾）。
 * lots：{ managerId: 抽籤籤號 }（只有伺服器看得到；官方名次要靠它重現抽籤那一關）。
 * mode：'official'＝正式戰績（只計已結算的對戰）；'live'＝即時戰績（含進行中的對戰；資料庫用 勝場 → 總得分 排）。
 * rule（只對 official）：實際用哪一套排名——'strict'＝同分組之間對戰勝率 → 上一週淨分 → 抽籤（名次不會並列）；
 *   'legacy'＝勝場 → 總得分（standings_rank_legacy 裡有這個聯盟＝已結束、沿用舊名次的聯盟；名次可並列）。
 *   由呼叫端依資料庫實際狀態決定，這裡不從排序結果去猜。
 * 回傳 { managerId: note }：note 掛在「同分且排在前面」的那一列，說明他為什麼排在下一列（next）前面：
 *   { next, step: 'h2h'|'lastNet'|'lot'|'wins'|'points'|'tied', a, b, group }（step=lot 時 a、b 為 null：籤號不外洩）
 * 只在「畫面上的名次、順序和這套規則算出來的一致」時才給說明；對不上就不說，不亂編原因。
 */
export function explainStandingsTies({ rows, matchups, isCategory, lots = {}, mode = 'official', rule = 'strict' }) {
  const notes = {}
  if (!rows || rows.length < 2) return notes
  const all = matchups || []
  const rankOf = Object.fromEntries(rows.map((r) => [r.manager_id, r.rank == null || r.rank === '' ? undefined : Number(r.rank)]))
  const rankKnown = (x, y) => rankOf[x] !== undefined && rankOf[y] !== undefined

  // 每位成員的「勝場」與「總得分」（舊規則與即時戰績用）
  const tally = (list) => {
    const wins = {}, points = {}
    for (const m of list) {
      const sa = Number(m.scoreA) || 0, sb = Number(m.scoreB) || 0
      points[m.a] = (points[m.a] || 0) + sa
      if (m.b != null) points[m.b] = (points[m.b] || 0) + sb
    }
    for (const sd of sidesOf(list, isCategory)) wins[sd.mid] = (wins[sd.mid] || 0) + sd.w
    return { wins, points }
  }
  // y 比 x 好 → 正數
  const cmpKeys = (x, y, T) => (T.wins[y] || 0) - (T.wins[x] || 0) || r9((T.points[y] || 0) - (T.points[x] || 0))
  // 勝場 → 總得分（舊名次、即時戰績）。名次必須和這兩個值對得上：值不同 → 名次不同；值完全相同 → 資料庫給同一個名次（並列）
  const classic = (ids, T) => {
    const out = {}
    for (let i = 0; i < ids.length - 1; i++) {
      const x = ids[i], y = ids[i + 1]
      const c = cmpKeys(x, y, T)
      if (c > 0) return false // 上面的人反而比下面少 → 這套規則解釋不了畫面
      if (c === 0) {
        if (!rankKnown(x, y) || rankOf[x] !== rankOf[y]) return false // 兩項都相同、名次卻不同：不是這套規則排的
        out[x] = { next: y, step: 'tied', a: null, b: null, group: ids.length }
      } else {
        if (rankKnown(x, y) && rankOf[x] === rankOf[y]) return false // 值不同、名次卻並列：對不上
        out[x] = (T.wins[x] || 0) !== (T.wins[y] || 0)
          ? { next: y, step: 'wins', a: T.wins[x] || 0, b: T.wins[y] || 0, group: ids.length }
          : { next: y, step: 'points', a: r9(T.points[x] || 0), b: r9(T.points[y] || 0), group: ids.length }
      }
    }
    Object.assign(notes, out)
    return true
  }

  if (mode === 'live') {
    // 完整對齊 mv_live_league_standings（20270147）：
    //   · 納入的對戰：例行賽中「任一方比分非 0，或已有 winner，或 is_tie」；
    //   · live_winner：有 winner 用 winner，否則比分高的一方（BYE 的 manager_id_b 是 null，但 score_b 是 0，所以 A 比分大於 0 就算 A 勝），比分相同為空；
    //   · live_is_tie：is_tie，或「沒有 winner、比分相同、且不是 0:0」。
    const included = all.filter((m) => (Number(m.scoreA) || 0) !== 0 || (Number(m.scoreB) || 0) !== 0 || m.winner != null || !!m.isTie)
    if (!included.length) return notes // 完全沒有對戰資料：沒有可說明的（不要把全部 0 勝率說成「並列」）
    const liveShape = (m) => {
      const sa = Number(m.scoreA) || 0, sb = Number(m.scoreB) || 0
      const winner = m.winner ?? (sa > sb ? m.a : sb > sa ? m.b : null)
      const isTie = !!m.isTie || (m.winner == null && sa === sb && (sa !== 0 || sb !== 0))
      return { ...m, winner, isTie }
    }
    const T = tally(included.map(liveShape))
    // 勝率要用精確的分數比較（顯示用的 win_pct 只有三位小數：51-79 與 47-73 都顯示 .392，其實不同）
    const nOf = (r) => (Number(r.wins) || 0) + (Number(r.losses) || 0) + (Number(r.ties) || 0)
    const num = (r) => 2 * (Number(r.wins) || 0) + (Number(r.ties) || 0)
    const samePct = (x, y) => {
      const nx = nOf(x), ny = nOf(y)
      if (nx === 0 || ny === 0) return nx === ny
      return r9(num(x) * ny - num(y) * nx) === 0
    }
    let i = 0
    while (i < rows.length) {
      let j = i + 1
      while (j < rows.length && samePct(rows[j], rows[i])) j++
      if (j - i >= 2) classic(rows.slice(i, j).map((r) => r.manager_id), T)
      i = j
    }
    return notes
  }

  const settled = all.filter((m) => m.winner != null || m.isTie)
  const sides = sidesOf(settled, isCategory)
  if (!sides.length) return notes
  const pk = (id) => {
    let w = 0, l = 0, t = 0
    for (const sd of sides) if (sd.mid === id) { w += sd.w; l += sd.l; t += sd.t }
    return w + l + t === 0 ? 0 : r9((2 * w + t) / (2 * (w + l + t)))
  }
  const T = tally(settled)
  let i = 0
  while (i < rows.length) {
    const k = pk(rows[i].manager_id)
    let j = i + 1
    while (j < rows.length && pk(rows[j].manager_id) === k) j++
    if (j - i >= 2) {
      const ids = rows.slice(i, j).map((r) => r.manager_id)
      if (rule === 'legacy') {
        classic(ids, T)
      } else {
        const log = []
        // 嚴格名次不會並列：同一組裡有名次相同的 → 不是這套規則排的（例如已結束聯盟的舊名次）→ 不說
        const noTies = ids.every((id, n) => n === 0 || !rankKnown(id, ids[n - 1]) || rankOf[id] !== rankOf[ids[n - 1]])
        if (noTies && sameOrder(resolveTie(ids, sides, lots, log), ids)) {
          for (let n = 0; n < ids.length - 1; n++) {
            const e = explainPair(log, ids[n], ids[n + 1])
            if (e) notes[ids[n]] = { next: ids[n + 1], ...e, ...(e.step === 'lot' ? { a: null, b: null } : {}) } // 籤號不外洩
          }
        }
      }
    }
    i = j
  }
  return notes
}
