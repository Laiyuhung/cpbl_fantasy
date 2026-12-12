// 數據估計排名（類別制聯盟）：只用呼叫端傳進來的那一週（目前這一週、例行賽）的數據，不預測未來。
//   做法：每位玩家跟聯盟裡其他每一位玩家，用這一週的數據逐項目比較（ERA、WHIP 等越低越好由 isLowerBetter 處理、比率項目用累計重算）；
//   每個項目贏／輸／平各記一筆，加總後除以對手數，＝「一場對戰平均的項目勝－敗－和」（四捨五入成整數，總和＝項目數），用勝率排出「數據估計排名」。
//   再和聯盟首頁「即時」的戰績排行（v_live_league_standings：含進行中對戰的比分）並排比較：差距 ▲ 表示即時名次比數據估計好（運氣較好／對手較弱）。
//   · 純函式；resolveCategoryValue／isLowerBetter／makeEmptyAggregate／addRowToAggregate／normalizeStatRow 由呼叫端傳入。

const better = (a, b, lower) => {
  const x = Number.isFinite(a) || a === Infinity ? a : 0
  const y = Number.isFinite(b) || b === Infinity ? b : 0
  if (x === y || Math.abs(x - y) < 1e-9) return 0
  return lower ? (x < y ? 1 : -1) : (x > y ? 1 : -1) // 1＝A 比較好
}

// 把 [w, l, t]（有小數、總和＝total）四捨五入成整數且總和仍等於 total（最大餘數法）
const roundToTotal = (vals, total) => {
  const floors = vals.map(Math.floor)
  let left = total - floors.reduce((a, b) => a + b, 0)
  const order = vals.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac)
  for (const { i } of order) { if (left <= 0) break; floors[i]++; left-- }
  return floors
}

const rankMap = (ids, rec) => {
  const pct = (r) => { const g = r.w + r.l + r.t; return g ? (r.w + 0.5 * r.t) / g : 0 }
  const order = [...ids].sort((x, y) => pct(rec.get(y)) - pct(rec.get(x)))
  const out = new Map(); let last = null, lastRank = 0
  order.forEach((id, i) => { const p = pct(rec.get(id)); const rk = last !== null && Math.abs(p - last) < 1e-9 ? lastRank : i + 1; out.set(id, rk); last = p; lastRank = rk })
  return out
}

/**
 * @param liveStandings 聯盟首頁「即時」戰績排行的資料列（/api/league/[id]/standings/live）：{ manager_id, wins, losses, ties, win_pct, rank, record_display }
 * @param recordUnit 'category'（類別制：戰績單位是「項目」，一週總和＝項目數）或 'matchup'（單勝制：一週只記一勝／一敗／一和，總和＝1）
 * @returns {{ ready:boolean, reason?:string, rows?:Array }}
 * rows[]：{ managerId, est:{w,l,t,pct,rank}, live:{record,pct,rank}|null, diff(估計名次 − 即時名次：正＝即時比數據好) }
 */
export function estimateStandings({ managerIds, weeklyStats, batterCategories, pitcherCategories, liveStandings, recordUnit = 'category', fns }) {
  const { resolveCategoryValue, isLowerBetter, makeEmptyAggregate, addRowToAggregate, normalizeStatRow } = fns
  const ids = managerIds.map(String)
  const cats = [
    ...(batterCategories || []).map((category) => ({ category, type: 'batter' })),
    ...(pitcherCategories || []).map((category) => ({ category, type: 'pitcher' })),
  ]
  if (cats.length === 0) return { ready: false, reason: '這個聯盟沒有設定計分項目。' }
  if (!(weeklyStats || []).length) return { ready: false, reason: '這一週還沒有任何數據。' }

  // 傳進來的 weeklyStats 就是要估計的那一週，直接加總
  const totals = new Map(ids.map((id) => [id, makeEmptyAggregate()]))
  for (const r of weeklyStats) { const t = totals.get(String(r.manager_id)); if (t) addRowToAggregate(t, normalizeStatRow(r)) }
  const value = new Map(ids.map((id) => [id, cats.map(({ category, type }) => resolveCategoryValue(totals.get(id), category, type))]))
  const lower = cats.map(({ category, type }) => isLowerBetter(category, type))

  const est = new Map(ids.map((id) => [id, { w: 0, l: 0, t: 0 }]))
  const matchupUnit = recordUnit === 'matchup'
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = ids[i], b = ids[j]
      let wa = 0, wb = 0
      cats.forEach((_, k) => {
        const c = better(value.get(a)[k], value.get(b)[k], lower[k])
        if (c > 0) wa++; else if (c < 0) wb++
        if (!matchupUnit) {
          if (c > 0) { est.get(a).w++; est.get(b).l++ } else if (c < 0) { est.get(a).l++; est.get(b).w++ } else { est.get(a).t++; est.get(b).t++ }
        }
      })
      if (matchupUnit) { // 單勝制：贏的項目比較多＝整場一勝
        if (wa > wb) { est.get(a).w++; est.get(b).l++ } else if (wa < wb) { est.get(a).l++; est.get(b).w++ } else { est.get(a).t++; est.get(b).t++ }
      }
    }
  }
  const pctOf = (r) => { const g = r.w + r.l + r.t; return g ? (r.w + 0.5 * r.t) / g : 0 }
  const estRank = rankMap(ids, est)
  const perOpp = Math.max(ids.length - 1, 1)
  const toRecord = (r) => { const [w, l, t] = roundToTotal([r.w / perOpp, r.l / perOpp, r.t / perOpp], matchupUnit ? 1 : cats.length); return { w, l, t } }

  const liveBy = new Map((liveStandings || []).map((r) => [String(r.manager_id), r]))
  const rows = ids.map((id) => {
    const l = liveBy.get(id)
    const live = l ? { record: l.record_display || `${l.wins}-${l.losses}-${l.ties}`, pct: Number(l.win_pct), rank: Number(l.rank) } : null
    return {
      managerId: id,
      // 估計戰績換算成「一場對戰」的平均（對上 N-1 位玩家的合計 ÷ (N-1)），單位才跟真實一週的戰績一樣（例如 12 個項目就是加起來 12）
      est: { ...toRecord(est.get(id)), pct: pctOf(est.get(id)), rank: estRank.get(id) },
      live,
      diff: live ? estRank.get(id) - live.rank : 0, // 正＝即時名次比數據估計好（名次數字比較小）
    }
  }).sort((a, b) => a.est.rank - b.est.rank || b.est.pct - a.est.pct)
  return { ready: true, rows, hasLive: liveBy.size > 0 }
}
