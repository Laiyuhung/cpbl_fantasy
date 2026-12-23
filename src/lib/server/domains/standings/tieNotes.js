import 'server-only'
import * as repo from './repo'
import { explainStandingsTies } from '@/lib/shared/standingsTiebreak'
import { playoffTieReason } from '@/lib/shared/tieNoteText'

// 同分／平手「誰前誰後、為什麼」的說明資料（#戰績同分原因）。
// 規則本身在 shared/standingsTiebreak.js（和資料庫的排名函式同一套）；這裡負責把需要的資料讀進來、算好，掛在戰績列的 tie_note 上。
// 說明只是附加資訊：任何一步失敗都只記錄、不影響戰績表本身。

const toMatchup = (m) => ({
  a: m.manager_id_a, b: m.manager_id_b, scoreA: m.score_a, scoreB: m.score_b,
  winner: m.winner_manager_id, isTie: !!m.is_tie, tieCats: m.tie_categories_count, week: m.week_number,
})

const hasEqualPct = (rows) => rows.some((r, i) => i > 0 && Number(r.win_pct) === Number(rows[i - 1].win_pct))

/**
 * rows：v_league_standings（mode='official'）或 v_live_league_standings（mode='live'）的列（已依 rank 排序）。
 * 回傳每列多一個 tie_note（沒有同分的說明時為 null）：{ next, step, a, b, group }，掛在「同分且排在前面」的那一隊。
 */
export async function addStandingsTieNotes(leagueId, rows, mode = 'official') {
  const list = rows || []
  const base = list.map((r) => ({ ...r, tie_note: null }))
  if (list.length < 2 || !hasEqualPct(list)) return base
  try {
    // 正式戰績要確認「資料庫實際用哪一套名次」：封存的聯盟（戰績來自封存表）規則不明 → 不說；standings_rank_legacy 有資料 → 舊規則；其他 → 嚴格規則
    const [settingsRes, matchupsRes, lotsRes, archivedRes, legacyRes] = await Promise.all([
      repo.findScoringType(leagueId),
      repo.listRegularMatchupsForTies(leagueId),
      repo.listMemberLots(leagueId),
      mode === 'official' ? repo.findArchivedLeague(leagueId) : { data: null, error: null },
      mode === 'official' ? repo.countLegacyRanks(leagueId) : { count: 0, error: null },
    ])
    for (const res of [settingsRes, matchupsRes, lotsRes, archivedRes, legacyRes]) if (res.error) throw res.error
    if (mode === 'official' && archivedRes.data) return base
    const rule = mode === 'official' && Number(legacyRes.count) > 0 ? 'legacy' : 'strict'
    const lots = Object.fromEntries((lotsRes.data || []).map((m) => [m.manager_id, Number(m.tiebreak_lot) || 0]))
    const notes = explainStandingsTies({
      rows: list, matchups: (matchupsRes.data || []).map(toMatchup),
      isCategory: settingsRes.data?.scoring_type === 'Head-to-Head', lots, mode, rule,
    })
    return base.map((r) => ({ ...r, tie_note: notes[r.manager_id] || null }))
  } catch (e) {
    console.error('[tie-notes] 同分說明計算失敗（戰績表照常顯示）:', e?.message || e)
    return base
  }
}

/**
 * 季後賽平手的說明：nodes 是 playoff_plan 的節點，比分相同而依平手規則決勝的（node.tiebreak）會多一個 tb_reason。
 * 規則來自聯盟設定 playoff_tie_breaker；Head-to-head 時另外讀例行賽雙方的對戰勝場。
 */
// 這個節點是不是「比分相同、靠平手規則決勝」：引擎在勝者寫回 league_matchups.tiebreak_winner_id 之前回 tiebreak=true；
// 寫回之後（下一次重算 playoff_plan）勝者直接取自 tiebreak_winner_id，tiebreak 會變成 false，所以還要看「比分相同且已經有勝者」
const isTiedNode = (n) => !!n && (n.tiebreak === true
  || (n.kind === 'match' && n.winner_sd != null && n.score_a != null && n.score_b != null && Number(n.score_a) === Number(n.score_b)))

export async function addPlayoffTieReasons(leagueId, nodes) {
  const list = nodes || []
  if (!list.some(isTiedNode)) return list
  try {
    const { data: s, error } = await repo.findPlayoffTieBreaker(leagueId)
    if (error) throw error
    const rule = s?.playoff_tie_breaker || 'Higher seed wins'
    let regular = []
    if (rule === 'Head-to-head') {
      const { data, error: mErr } = await repo.listRegularWinners(leagueId)
      if (mErr) throw mErr
      regular = data || []
    }
    return list.map((n) => {
      if (!isTiedNode(n)) return n
      const ma = n.a?.mgr, mb = n.b?.mgr
      const h2hA = regular.filter((m) => m.winner_manager_id === ma && [m.manager_id_a, m.manager_id_b].includes(mb)).length
      const h2hB = regular.filter((m) => m.winner_manager_id === mb && [m.manager_id_a, m.manager_id_b].includes(ma)).length
      return { ...n, tb_reason: playoffTieReason({ rule, aSd: n.a?.sd, bSd: n.b?.sd, h2hA, h2hB, h2hKnown: rule !== 'Head-to-head' || regular.length > 0, actualWinnerSd: n.winner_sd ?? null }) }
    })
  } catch (e) {
    console.error('[tie-notes] 季後賽平手說明計算失敗（對戰圖照常顯示）:', e?.message || e)
    return list
  }
}
