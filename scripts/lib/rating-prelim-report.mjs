// 積分系統（issue #484）PR 4 前置確認：把資料庫讀出的資料算成報告。不連資料庫，輸入輸出都是純資料，方便測試。
// 報告只含彙總數字；玩家與聯盟一律不出現識別資訊。
import {
  METHODS, METHOD_LABEL, MIN_POOL, RESIDUAL_REL_TOL, mean, std, quantiles, spearman, slotCounts, slotBand, teamsBand, categoryUsage, pickStandard,
  computeP, evaluate, defaultQualifies, isRateCol, sideOf, BATTER_RATE_COLS, PITCHER_RATE_COLS,
} from './rating-prelim-core.mjs'

const num = (v) => (v == null ? NaN : Number(v))
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '—')
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '—')
const f3 = (x) => (Number.isFinite(x) ? x.toFixed(3) : '—')
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '—')
const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `|${headers.map(() => '---').join('|')}|`,
  ...rows.map((r) => `| ${r.join(' | ')} |`),
].join('\n')

export const TYPE_ORDER = ['Head-to-Head', 'Head-to-Head One Win', 'Head-to-Head Fantasy Points']
export const TYPE_LABEL = { 'Head-to-Head': 'Head-to-Head', 'Head-to-Head One Win': 'One Win', 'Head-to-Head Fantasy Points': 'Fantasy Points' }

/** data：{ leagues: [{ league_id, scoring_type, batter_cats, pitcher_cats, roster_positions, members, test }], weekly: [週統計列（ws = 週起始日字串）] } */
export function analyze(data, { perSide = 5 } = {}) {
  const real = data.leagues.filter((l) => !l.test)
  const cfg = new Map(real.map((l) => [l.league_id, { slots: slotCounts(l.roster_positions), teams: l.members, type: l.scoring_type }]))
  const cfgOf = (id) => cfg.get(id)
  const rows = data.weekly.filter((r) => cfg.has(r.league_id) && (r.week_type === 'regular_season' || r.week_type === 'playoffs'))
  const tws = rows.map((r, i) => ({ id: i, league: r.league_id, mgr: r.manager_id, ws: r.ws, active: num(r.b_pa) > 0 || num(r.p_outs) > 0, row: r }))
  const available = new Set(Object.keys(rows[0] || {}).filter((k) => /^[bp]_/.test(k)))
  const typeOf = (t) => cfg.get(t.league).type
  const out = { counts: { leagues: data.leagues.length, test: data.leagues.length - real.length, real: real.length } }

  // ── A1. 各計分方式的週原始成績可得率 ───────────────────────────
  out.byType = TYPE_ORDER.map((type) => {
    const ls = real.filter((l) => l.scoring_type === type)
    const t = tws.filter((x) => typeOf(x) === type)
    const act = t.filter((x) => x.active)
    return { type, leagues: ls.length, teams: ls.reduce((s, l) => s + l.members, 0), teamWeeks: t.length, active: act.length }
  })
  const allWeekRows = data.weekly.filter((r) => cfg.has(r.league_id))
  out.weekTypes = Object.fromEntries(['preparation', 'regular_season', 'playoffs'].map((w) => [w, allWeekRows.filter((r) => r.week_type === w).length]))
  const statCols = [...available]
  const nullShare = (list) => {
    if (!list.length) return { max: NaN, maxCol: '—', n: 0 }
    let max = 0
    let maxCol = '—'
    for (const c of statCols) {
      const nn = list.filter((x) => x.row[c] == null).length / list.length
      if (nn > max) { max = nn; maxCol = c }
    }
    return { max, maxCol, n: list.length }
  }
  const mgrTypes = new Map()
  for (const t of tws) if (t.active) { if (!mgrTypes.has(t.mgr)) mgrTypes.set(t.mgr, new Set()); mgrTypes.get(t.mgr).add(typeOf(t)) }
  out.managers = {
    total: mgrTypes.size,
    fpAny: [...mgrTypes.values()].filter((s) => s.has('Head-to-Head Fantasy Points')).length,
    fpOnly: [...mgrTypes.values()].filter((s) => s.size === 1 && s.has('Head-to-Head Fantasy Points')).length,
    multiType: [...mgrTypes.values()].filter((s) => s.size > 1).length,
  }
  out.nullByType = TYPE_ORDER.map((type) => ({ type, ...nullShare(tws.filter((x) => x.active && typeOf(x) === type)) }))

  // ── A2. 類別使用次數與標準類別 ─────────────────────────────────
  const leagueCats = real.map((l) => ({ batter_cats: l.batter_cats, pitcher_cats: l.pitcher_cats, type: l.scoring_type }))
  const usage = categoryUsage(leagueCats, available)
  const usageByType = Object.fromEntries(TYPE_ORDER.map((type) => [type, new Map(categoryUsage(leagueCats.filter((l) => l.type === type), available).map((u) => [u.col, u.leagues]))]))
  out.usage = usage.map((u) => ({ ...u, byType: TYPE_ORDER.map((type) => usageByType[type].get(u.col) || 0) }))
  const std5 = pickStandard(usage, perSide)
  out.standard = std5
  const stdCols = [...std5.batter, ...std5.pitcher]
  out.coverage = stdCols.map((col) => ({
    col,
    perType: TYPE_ORDER.map((type) => {
      const act = tws.filter((x) => x.active && typeOf(x) === type)
      const have = act.filter((x) => x.row[col] != null && Number.isFinite(num(x.row[col])))
      const qual = have.filter((x) => defaultQualifies(col, x.row))
      return { n: act.length, have: have.length, qual: qual.length }
    }),
  }))

  // ── A3. 比率類最低門檻敏感度 ───────────────────────────────────
  const rateCols = stdCols.filter(isRateCol)
  out.thresholds = rateCols.map((col) => {
    const opts = BATTER_RATE_COLS.has(col) ? [['打數 ≥ 1', { minAb: 1 }], ['打數 ≥ 10', { minAb: 10 }], ['打數 ≥ 20', { minAb: 20 }]]
      : [['出局 ≥ 1', { minOuts: 1 }], ['出局 ≥ 9（3 局）', { minOuts: 9 }], ['出局 ≥ 27（9 局）', { minOuts: 27 }]]
    return {
      col,
      cells: opts.map(([label, o]) => ({
        label,
        perType: TYPE_ORDER.map((type) => {
          const act = tws.filter((x) => x.active && typeOf(x) === type)
          return { n: act.length, fail: act.filter((x) => !defaultQualifies(col, x.row, o)).length }
        }),
      })),
    }
  })
  const act = tws.filter((x) => x.active)
  out.volume = {
    ab: quantiles(act.map((x) => num(x.row.b_ab)).filter(Number.isFinite), [0.05, 0.25, 0.5, 0.75, 0.95]),
    outs: quantiles(act.map((x) => num(x.row.p_outs)).filter(Number.isFinite), [0.05, 0.25, 0.5, 0.75, 0.95]),
  }

  // ── B0. 聯盟設定分布與共線性 ───────────────────────────────────
  const slotsTotal = real.map((l) => cfg.get(l.league_id).slots.total)
  const slotsB = real.map((l) => cfg.get(l.league_id).slots.batter)
  const slotsP = real.map((l) => cfg.get(l.league_id).slots.pitcher)
  const teams = real.map((l) => l.members)
  const dist = (arr) => [...new Map([...new Set(arr)].sort((a, b) => a - b).map((v) => [v, arr.filter((x) => x === v).length]))].map(([v, n]) => `${v}：${n}`).join('、')
  out.settings = {
    slotsTotal: dist(slotsTotal), slotsB: dist(slotsB), slotsP: dist(slotsP), teams: dist(teams),
    bands: ['S', 'M', 'L'].map((b) => `${b}：${slotsTotal.filter((s) => slotBand(s) === b).length}`).join('、'),
    teamBands: ['T4', 'T6', 'T7+'].map((b) => `${b}：${teams.filter((s) => teamsBand(s) === b).length}`).join('、'),
    corrSlotsTeams: spearman(slotsTotal, teams),
    corrBatterTeams: spearman(slotsB, teams),
    corrPitcherTeams: spearman(slotsP, teams),
  }

  // ── B1. 校正方法比較（標準類別 P） ─────────────────────────────
  const compare = (cols, permutations) => METHODS.map((m) => {
    const r = computeP(tws, cols, cfgOf, m)
    const ev = evaluate(tws, r.P, cfg, { permutations })
    const typeMeans = TYPE_ORDER.map((type) => {
      const ids = tws.filter((x) => x.active && typeOf(x) === type && r.P.has(x.id)).map((x) => r.P.get(x.id))
      return mean(ids)
    })
    return {
      method: m, label: METHOD_LABEL[m], ...ev, typeMeans,
      neutralShare: r.evals ? r.neutral / r.evals : NaN,
      pools: r.poolSizes.length,
      smallPools: r.poolSizes.filter((n) => n < MIN_POOL).length,
      minPool: Math.min(...r.poolSizes),
      medianPool: quantiles(r.poolSizes, [0.5])[0],
    }
  })
  out.methods = compare(stdCols, 200)
  // 穩健性：標準類別取前 4／前 6 個時結論是否一樣
  out.robust = [4, 6].map((k) => {
    const s = pickStandard(usage, k)
    return { perSide: k, cols: [...s.batter, ...s.pitcher], methods: compare([...s.batter, ...s.pitcher], 100) }
  })
  return out
}

const typeHead = TYPE_ORDER.map((t) => TYPE_LABEL[t])

export function render(a, { generatedAt }) {
  const L = []
  const push = (...s) => L.push(...s)
  push('# 積分系統 PR 4 前置確認報告（issue #484）', '')
  push(`> 產生時間：${generatedAt}。資料來源：正式資料庫（唯讀交易，沒有寫入）。只含彙總數字，不含任何玩家或聯盟識別資訊。第 1～5 節由 \`node scripts/rating-prelim-checks.mjs\` 產生，第 6 節是人工撰寫。`, '')
  push(`資料庫聯盟 ${a.counts.leagues} 個，排除測試盟（\`test_league\`）${a.counts.test} 個，正式盟 ${a.counts.real} 個。只用 \`regular_season\` 與 \`playoffs\` 的週（預備週 ${a.weekTypes.preparation} 列不用）。`, '')

  push('## 1. 各計分方式的週原始成績是否存在（問題 A）', '')
  push(table(['計分方式', '聯盟數', '隊數', '球隊週', '活躍球隊週（有打席或投球出局）', '活躍比例'],
    a.byType.map((r) => [TYPE_LABEL[r.type], r.leagues, r.teams, r.teamWeeks, r.active, pct(r.active, r.teamWeeks)])), '')
  push('活躍判定與乾跑相同：`b_pa > 0` 或 `p_outs > 0`。', '')
  push(`有活躍球隊週的玩家 **${a.managers.total}** 位，其中有 Fantasy Points 球隊的 ${a.managers.fpAny} 位、**只在 Fantasy Points 聯盟打球的 ${a.managers.fpOnly} 位**（乾跑時這些人算不出實力分）、同時在多種計分方式的 ${a.managers.multiType} 位。`, '')
  push('週統計裡「所有打擊與投手欄位」的最大缺值比例（活躍球隊週）：', '')
  push(table(['計分方式', '活躍球隊週', '缺值最多的欄位', '該欄位缺值比例'], a.nullByType.map((r) => [TYPE_LABEL[r.type], r.n, r.n ? `\`${r.maxCol}\`` : '—', pct(Math.round(r.max * r.n), r.n)])), '')

  push('## 2. 類別使用次數與標準類別', '')
  push(`各類別被多少個正式盟採用（所有計分方式合計，Fantasy Points 聯盟的類別清單也算；前 24 名）：`, '')
  push(table(['統計欄位', '邊', '聯盟數', ...typeHead], a.usage.slice(0, 24).map((u) => [`\`${u.col}\``, u.side === 'batter' ? '打擊' : '投手', u.leagues, ...u.byType])), '')
  push(`**建議的標準類別**（打擊與投手各取使用聯盟數最多的前 ${a.standard.batter.length} 個）：`, '')
  push(`- 打擊：${a.standard.batter.map((c) => `\`${c}\``).join('、')}`)
  push(`- 投手：${a.standard.pitcher.map((c) => `\`${c}\``).join('、')}`, '')
  push('每個標準類別在各計分方式活躍球隊週的資料可得率（有值，括號內為比率類通過最低門檻「打數 ≥ 1／出局 ≥ 1」的比例）：', '')
  push(table(['統計欄位', ...typeHead], a.coverage.map((c) => [`\`${c.col}\``, ...c.perType.map((p) => (isRateCol(c.col) ? `${pct(p.have, p.n)}（${pct(p.qual, p.n)}）` : pct(p.have, p.n)))])), '')

  push('## 3. 比率類最低門檻敏感度', '')
  push(`活躍球隊週的打數分位數（P5／P25／中位／P75／P95）：${a.volume.ab.map(f1).join('／')}；投手出局數：${a.volume.outs.map(f1).join('／')}。`, '')
  push('各門檻下「沒有資格」（該類別視為中性 0.5）的球隊週比例：', '')
  push(table(['統計欄位', '門檻', ...typeHead], a.thresholds.flatMap((t) => t.cells.map((c, i) => [i === 0 ? `\`${t.col}\`` : '', c.label, ...c.perType.map((p) => pct(p.fail, p.n))]))), '')

  push('## 4. 聯盟設定分布（問題 B 的背景）', '')
  push(`- 先發名額（打擊＋投手；不含 BN／Minor）分布：${a.settings.slotsTotal}`)
  push(`- 打擊先發名額：${a.settings.slotsB}；投手先發名額：${a.settings.slotsP}`)
  push(`- 聯盟隊數：${a.settings.teams}`)
  push(`- 先發格數分組（S ≤ 16、M ≤ 18、L > 18）：${a.settings.bands}；隊數分組（≤ 4、5–6、≥ 7）：${a.settings.teamBands}`)
  push(`- **共線性**：先發總名額與隊數的 Spearman 相關 ${f3(a.settings.corrSlotsTeams)}（打擊名額 ${f3(a.settings.corrBatterTeams)}、投手名額 ${f3(a.settings.corrPitcherTeams)}）。兩者相關高時，單看一個無法分辨是哪個造成偏差。`, '')

  push('## 5. 校正方法比較', '')
  push('用上面的標準類別算每個活躍球隊週的 P（每類別在「同週」的樣本池內取百分位，平手取平均名次，池內人數 < ' + MIN_POOL + ' 視為中性；跨計分方式共用同一個池，所以 Fantasy Points 與類別制球隊放在一起比）。迴歸校正的殘差在排名前先做數值容差分群（差距 ≤ ' + RESIDUAL_REL_TOL + ' × 該池成績尺度的殘差視為平手），避免浮點雜訊被排成名次差。', '')
  push('指標說明：', '')
  push('- **聯盟平均 P 與設定的 Spearman 相關**：越接近 0 越好（代表聯盟平均 P 不再被設定推動）。注意**除以名額**若呈現明顯負相關，是矯枉過正。')
  push('- **聯盟平均 P 的標準差／雜訊基準**：基準是把「球隊」（同一玩家在同一聯盟，整季的 P 序列不拆開）隨機打散到各聯盟（維持各聯盟的球隊數）後，聯盟平均 P 的標準差（200 次平均）。限制：同一玩家同時在多個聯盟的相關性沒有保留，基準仍可能略為低估自然波動。超額（標準差減基準）只作**描述性比較**，不能當成設定偏差或真實聯盟強弱的估計值；本報告無法分辨兩者。')
  push('- **實力分信度**：每位玩家奇數週與偶數週的平均 P 的相關，經 Spearman-Brown 換算（玩家需奇偶週各至少 2 週）；前後半季相關：前半季與後半季平均 P 的 Pearson 相關。越高越好。')
  push('- **聯盟內信度**：先扣掉「同聯盟同週的平均 P」再算同樣的奇偶週信度。扣掉平均只移除了聯盟層級的位移，分數之間的差距與尺度仍會影響這個數字（不等於只剩排序），所以只作參考：各方法在這欄接近，與「原始信度下降是移除了穩定的聯盟層級差異」相符，但不能證明下降完全來自移除設定干擾，也可能同時移除了部分真實的實力差異。', '')
  const rowOf = (m) => [m.label, f3(m.corr.slotsTotal), f3(m.corr.slotsBatter), f3(m.corr.slotsPitcher), f3(m.corr.teams), f3(m.leagueMeanSd), f3(m.nullSd), f3(m.excessSd), f3(m.reliability), f3(m.reliabilityWithin), f3(m.rHalves), `${f1(m.neutralShare * 100)}%`]
  push(table(['方法', '相關：先發總名額', '相關：打擊名額', '相關：投手名額', '相關：隊數', '聯盟平均 P 標準差', '雜訊基準', '超額', '信度', '聯盟內信度', '前後半季相關', '中性比例'], a.methods.map(rowOf)), '')
  push(`樣本：${a.methods[0].leagues} 個聯盟、${a.methods[0].teamWeeks} 個活躍球隊週、${a.methods[0].managers} 位玩家（信度用 ${a.methods[0].reliabilityN} 位、前後半季用 ${a.methods[0].halvesN} 位）。`, '')
  push('樣本池大小（越小越容易變成中性）：', '')
  push(table(['方法', '樣本池數', '小於 ' + MIN_POOL + ' 人的池', '池大小最小', '池大小中位'], a.methods.map((m) => [m.label, m.pools, m.smallPools, m.minPool, f1(m.medianPool)])), '')
  push('各計分方式的平均 P（混用時，三種計分方式的球隊平均 P 不應該差太多）：', '')
  push(table(['方法', ...typeHead], a.methods.map((m) => [m.label, ...m.typeMeans.map(f3)])), '')
  push('**穩健性**：標準類別取前 4、前 6 個時的主要指標：', '')
  for (const r of a.robust) {
    push(`標準類別每邊 ${r.perSide} 個：${r.cols.map((c) => `\`${c}\``).join('、')}`, '')
    push(table(['方法', '相關：先發總名額', '相關：隊數', '超額', '信度', '聯盟內信度', '前後半季相關'], r.methods.map((m) => [m.label, f3(m.corr.slotsTotal), f3(m.corr.teams), f3(m.excessSd), f3(m.reliability), f3(m.reliabilityWithin), f3(m.rHalves)])), '')
  }
  return L.join('\n') + '\n'
}
