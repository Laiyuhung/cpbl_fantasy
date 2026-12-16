// 數據估計排名（類別制聯盟）：逐週估計、再把各週加總成賽季估計戰績（#357）。只用已經發生的數據，不預測未來。
//   做法：對每一個「已計入即時戰績」的對戰週，各自用「該週」的數據，讓每位玩家跟聯盟裡其他每一位玩家逐項目比較
//   （ERA、WHIP 等越低越好由 isLowerBetter 處理、比率項目用該週累計重算）；把對上 N-1 位玩家的結果平均成「一場對戰」，
//   該週先四捨五入成整數的 W-L-T（總和＝該週單位），再把各週的整數戰績相加。某週有人（或所有人）沒有數據列，就當作全部 0 參與比較（全部 0 的兩人逐項平手），不沿用其他週的數據。
//   · 哪些週算進去＝countedWeeksByManager：和聯盟首頁「即時」戰績（v_live_league_standings）同一套規則
//     （類別制每週＝目前的計分項目數，單勝制每週＝1）。正常情況下估計與即時的 W+L+T 相同，但以下情況會不同，
//     所以每列回傳 gamesMatch，畫面在不同時標示出來，不宣稱兩邊必然一致：
//       – 輪空：即時 view 會把沒有對手的對戰算給該玩家，估計不算（不能憑空增加估計戰績）
//       – 賽季中改過計分項目：即時用當週的項目數，估計一律用目前的項目數
//       – 資料時間差：估計讀即時對戰表，即時欄讀定時刷新的物化視圖，刷新前可能差一週
//   · 再和即時戰績排行並排比較：差距 ▲ 表示即時名次比數據估計好（運氣較好／對手較弱）。
//   · 純函式；resolveCategoryValue／isLowerBetter／makeEmptyAggregate／addRowToAggregate／normalizeStatRow 由呼叫端傳入。

const better = (a, b, lower) => {
  const x = Number.isFinite(a) || a === Infinity ? a : 0
  const y = Number.isFinite(b) || b === Infinity ? b : 0
  if (x === y || Math.abs(x - y) < 1e-9) return 0
  return lower ? (x < y ? 1 : -1) : (x > y ? 1 : -1) // 1＝A 比較好
}

// 把 [w, l, t]（有小數、總和＝total）四捨五入成整數且總和仍等於 total（最大餘數法）
const roundToTotal = (vals, total) => {
  const floors = vals.map((v) => Math.floor(v + 1e-9))
  let left = total - floors.reduce((a, b) => a + b, 0)
  const order = vals.map((v, i) => ({ i, frac: v - floors[i] })).sort((a, b) => b.frac - a.frac)
  for (const { i } of order) { if (left <= 0) break; floors[i]++; left-- }
  return floors
}

const pctOf = (r) => { const g = r.w + r.l + r.t; return g ? (r.w + 0.5 * r.t) / g : 0 }

const rankMap = (ids, rec) => {
  const order = [...ids].sort((x, y) => pctOf(rec.get(y)) - pctOf(rec.get(x)))
  const out = new Map(); let last = null, lastRank = 0
  order.forEach((id, i) => { const p = pctOf(rec.get(id)); const rk = last !== null && Math.abs(p - last) < 1e-9 ? lastRank : i + 1; out.set(id, rk); last = p; lastRank = rk })
  return out
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

/**
 * 哪些週次算進每位玩家的戰績：照即時戰績 v_live_league_standings 的規則
 * （supabase/migrations/20270147_standings_mv_skip_archived.sql 的 mv_live_league_standings）
 *   · 只看例行賽（week_type＝regular_season；沒有 week_type 欄位的資料列視為例行賽）
 *   · 比分不是 0-0、或已經裁定勝者、或已經判定平手的對戰才算。進行中而且雙方都還是 0-0 的對戰，即時戰績也還沒算進去；
 *     週結束後 update_matchup_scores 會把 0-0 判成平手（is_tie），那一週就算進去（類別制＝全部項目平手）。
 *   · 沒有對手（輪空）不算，不能憑空增加估計戰績。例行賽鎖定隊伍時要求偶數人數，正常不會有輪空。
 * @param matchups league_matchups 的資料列（record-book API 回傳的 matchups）
 * @returns {Map<string, Set<number>>} managerId → 已計入的週次
 */
export function countedWeeksByManager(matchups) {
  const out = new Map()
  const add = (id, wk) => { const k = String(id); if (!out.has(k)) out.set(k, new Set()); out.get(k).add(wk) }
  for (const m of matchups || []) {
    if (m.week_type && m.week_type !== 'regular_season') continue
    if (!m.manager_id_a || !m.manager_id_b) continue
    const counted = num(m.score_a) !== 0 || num(m.score_b) !== 0 || !!m.winner_manager_id || m.is_tie === true
    if (!counted) continue
    const wk = Number(m.week_number)
    add(m.manager_id_a, wk); add(m.manager_id_b, wk)
  }
  return out
}

/**
 * @param managerIds 聯盟所有玩家（每週的比較對象＝其他所有玩家）
 * @param weeklyStats 多週的每週數據列（v_weekly_manager_stats：{ manager_id, week_number, ... }）；缺列＝該週全部 0
 * @param countedWeeks countedWeeksByManager(matchups) 的結果：每位玩家哪些週算進戰績
 * @param liveStandings 聯盟首頁「即時」戰績排行的資料列（/api/league/[id]/standings/live）：{ manager_id, wins, losses, ties, win_pct, rank, record_display }
 * @param recordUnit 'category'（類別制：一週總和＝項目數）或 'matchup'（單勝制：一週只記一勝／一敗／一和，總和＝1）
 * @returns {{ ready:boolean, reason?:string, rows?:Array, weeks?:number[], hasLive?:boolean }}
 * rows[]：{ managerId, est:{w,l,t,pct,rank,games}, live:{record,pct,rank,games}|null, gamesMatch:boolean|null, diff(估計名次 − 即時名次：正＝即時比數據好) }
 * gamesMismatch：有任何一列估計與即時的 W+L+T 不同
 */
export function estimateStandings({ managerIds, weeklyStats, countedWeeks, batterCategories, pitcherCategories, liveStandings, recordUnit = 'category', fns }) {
  const { resolveCategoryValue, isLowerBetter, makeEmptyAggregate, addRowToAggregate, normalizeStatRow } = fns
  const ids = [...new Set((managerIds || []).map(String))]
  const cats = [
    ...(batterCategories || []).map((category) => ({ category, type: 'batter' })),
    ...(pitcherCategories || []).map((category) => ({ category, type: 'pitcher' })),
  ]
  if (cats.length === 0) return { ready: false, reason: '這個聯盟沒有設定計分項目。' }
  if (ids.length < 2) return { ready: false, reason: '聯盟至少要有兩位玩家才能比較。' }

  const counted = new Map(ids.map((id) => [id, countedWeeks?.get(id) || new Set()]))
  const weeks = [...new Set([...counted.values()].flatMap((s) => [...s]))].sort((a, b) => a - b)
  if (weeks.length === 0) return { ready: false, reason: '還沒有計入戰績的對戰週次（賽季還沒開始，或本週的對戰還沒有任何比分）。' }

  const rowsByWeek = new Map()
  for (const r of weeklyStats || []) {
    const wk = Number(r.week_number)
    if (!rowsByWeek.has(wk)) rowsByWeek.set(wk, [])
    rowsByWeek.get(wk).push(r)
  }
  const lower = cats.map(({ category, type }) => isLowerBetter(category, type))
  const matchupUnit = recordUnit === 'matchup'
  const unitPerWeek = matchupUnit ? 1 : cats.length

  // 每週先算「對上其他每一位玩家」的原始次數，除以對手數 N-1、四捨五入成該週的整數戰績，再累加到賽季估計（#357：逐週估計後加總）
  const perOpp = ids.length - 1
  const est = new Map(ids.map((id) => [id, { w: 0, l: 0, t: 0 }]))
  const units = new Map(ids.map((id) => [id, 0]))

  for (const wk of weeks) {
    // 該週每位玩家的數據：沒有資料列＝全部 0（不沿用別週）
    const totals = new Map(ids.map((id) => [id, makeEmptyAggregate()]))
    for (const r of rowsByWeek.get(wk) || []) { const t = totals.get(String(r.manager_id)); if (t) addRowToAggregate(t, normalizeStatRow(r)) }
    const value = new Map(ids.map((id) => [id, cats.map(({ category, type }) => resolveCategoryValue(totals.get(id), category, type))]))

    for (const a of ids) {
      if (!counted.get(a).has(wk)) continue // 這週沒有計入即時戰績（還沒開打、輪空…）→ 不增加估計
      units.set(a, units.get(a) + unitPerWeek)
      const rec = { w: 0, l: 0, t: 0 } // 這一週對上其他所有玩家的原始次數
      for (const b of ids) {
        if (b === a) continue
        let wa = 0, wb = 0
        cats.forEach((_, k) => {
          const c = better(value.get(a)[k], value.get(b)[k], lower[k])
          if (c > 0) wa++; else if (c < 0) wb++
          if (!matchupUnit) { if (c > 0) rec.w++; else if (c < 0) rec.l++; else rec.t++ }
        })
        if (matchupUnit) { if (wa > wb) rec.w++; else if (wa < wb) rec.l++; else rec.t++ } // 單勝制：贏的項目比較多＝整場一勝
      }
      const [w, l, t] = roundToTotal([rec.w / perOpp, rec.l / perOpp, rec.t / perOpp], unitPerWeek)
      const sum = est.get(a)
      sum.w += w; sum.l += l; sum.t += t
    }
  }

  // 勝率與名次都用畫面上顯示的累計估計戰績（各週整數戰績的加總）
  const estRank = rankMap(ids, est)

  const liveBy = new Map((liveStandings || []).map((r) => [String(r.manager_id), r]))
  const rows = ids.map((id) => {
    const l = liveBy.get(id)
    const live = l ? {
      record: l.record_display || `${l.wins}-${l.losses}-${l.ties}`,
      pct: Number(l.win_pct),
      rank: Number(l.rank),
      games: num(l.wins) + num(l.losses) + num(l.ties),
    } : null
    const e = est.get(id)
    return {
      managerId: id,
      // 各週整數戰績的加總（總和＝已計入週次 × 每週單位）；勝率與名次也用這個累計結果
      est: { w: e.w, l: e.l, t: e.t, pct: pctOf(e), rank: estRank.get(id), games: units.get(id) },
      live,
      // 估計與即時的 W+L+T 是否相同（輪空、賽季中改計分項目、資料刷新時間差會不同；沒有即時資料時為 null）
      gamesMatch: live ? live.games === units.get(id) : null,
      diff: live ? estRank.get(id) - live.rank : 0, // 正＝即時名次比數據估計好（名次數字比較小）
    }
  }).sort((a, b) => a.est.rank - b.est.rank || b.est.pct - a.est.pct)
  return { ready: true, rows, weeks, hasLive: liveBy.size > 0, gamesMismatch: rows.some((r) => r.gamesMatch === false) }
}
