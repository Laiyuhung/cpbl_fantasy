import 'server-only'
// 歷史賽季（已結束、已封存的聯盟）：原 lib/server/history.js、lib/server/historyPlayers.js 與各 /api/history route 的邏輯。
//   · 歷史聯盟＝ archived_leagues（見 supabase/migrations/20261201）。封存前（資料表還不存在）退回「已結束的聯盟」，
//     賽季取自聯盟賽程的第一天的年份，這樣封存前後頁面都能用。
//   · 誰能看：該聯盟的成員，或網站管理員（和現有聯盟頁的規則一致）。測試聯盟只有管理員在勾選「顯示測試聯盟」時才看得到。
//   · 錯誤丟 ApiError（狀態碼與訊息和原本的 route 相同）；資料表查詢都在 repo.js。
import { ApiError } from '@/lib/shared/apiError'
import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'
import * as repo from './repo'
import { addPlayoffTieReasons } from './tieNotes'
import { isSettledTiedMatchup } from '@/lib/shared/tieNoteText'
import { getTaiwanDateString } from '@/lib/shared/taiwanDate'
import { historyPlayoffPlan } from '@/lib/shared/historyPlayoffPlan'

const isMissingTable = (error) => error && (error.code === '42P01' || error.code === 'PGRST205' || /does not exist|Could not find the table/i.test(error.message || ''))
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i // 網址上的聯盟 ID 不是這個格式就一律當成「找不到」，不要丟給資料庫
const NOT_FOUND = '找不到這個歷史聯盟'
const NOT_JOINED = '你沒有參加過這個聯盟'

async function testLeagueIds() {
  const { data } = await repo.listTestLeagueIds()
  return new Set((data || []).map((r) => r.league_id))
}

/** { archived, leagues: Map(league_id → { season, isTest }) } */
async function loadHistoryLeagues() {
  const [{ data, error }, tests] = await Promise.all([repo.listArchivedLeagues(), testLeagueIds()])
  if (!error) {
    return { archived: true, leagues: new Map((data || []).map((r) => [r.league_id, { season: r.season, isTest: r.note === '測試聯盟' || tests.has(r.league_id) }])) }
  }
  if (!isMissingTable(error)) throw error
  // 封存前：已結束的聯盟，賽季取聯盟第一週開始日的年份
  const { data: finished } = await repo.listFinishedLeagueIds()
  const ids = (finished || []).map((r) => r.league_id)
  const sched = ids.length ? await repo.listScheduleStarts(ids) : []
  const first = new Map()
  for (const s of sched) if (!first.has(s.league_id)) first.set(s.league_id, s.week_start)
  return { archived: false, leagues: new Map(ids.map((id) => [id, { season: Number(String(first.get(id) || '').slice(0, 4)) || null, isTest: tests.has(id) }])) }
}

/** 單一聯盟是否為歷史聯盟，回傳 { season, isTest } 或 null */
async function getHistoryLeague(leagueId) {
  if (!UUID_RE.test(String(leagueId || ''))) return null
  const { data, error } = await repo.findArchivedLeague(leagueId)
  if (!error) {
    if (!data) return null
    const { data: t } = await repo.findTestLeague(leagueId)
    return { season: data.season, isTest: data.note === '測試聯盟' || !!t }
  }
  if (!isMissingTable(error)) throw error
  const { leagues } = await loadHistoryLeagues()
  return leagues.get(leagueId) || null
}

/** 同一個盟（series）在各賽季的聯盟：[{ league_id, season }]，由舊到新。系列欄位還沒建立時，就只有它自己。 */
async function loadSeriesLeagues(leagueId) {
  const { data: self, error } = await repo.findArchivedSeries(leagueId)
  if (error) {
    if (!isMissingTable(error) && !/series_id/.test(error.message || '')) throw error
    const info = await getHistoryLeague(leagueId)
    return { seriesId: leagueId, leagues: info ? [{ league_id: leagueId, season: info.season }] : [] }
  }
  if (!self) return { seriesId: null, leagues: [] }
  const { data } = await repo.listSeriesLeagues(self.series_id)
  return { seriesId: self.series_id, leagues: data || [] }
}

/**
 * 給「歷年排名統整」用：這個盟任何一年的成員，或網站管理員。
 * 其他資訊（戰績、對戰、異動…）仍用 requireHistoryLeague，只開放給當年參加的玩家。
 * 回傳 { userId, isSiteAdmin, seriesId, leagues, joinedSeasons }；不符合就丟 ApiError（404／403）。
 */
async function requireSeriesAccess(leagueId, userId) {
  if (!UUID_RE.test(String(leagueId || ''))) throw new ApiError(404, NOT_FOUND)
  const { seriesId, leagues } = await loadSeriesLeagues(leagueId)
  if (!leagues.length) throw new ApiError(404, NOT_FOUND)
  const [{ data: mine }, siteAdmin] = await Promise.all([
    repo.listMyLeagueIdsIn(userId, leagues.map((l) => l.league_id)),
    isSiteAdmin(userId, { fresh: true }).catch(() => false),
  ])
  const joined = new Set((mine || []).map((m) => m.league_id))
  if (!joined.size && !siteAdmin) throw new ApiError(403, NOT_JOINED)
  return { userId, isSiteAdmin: siteAdmin, seriesId, leagues, joinedSeasons: leagues.filter((l) => joined.has(l.league_id)).map((l) => l.season) }
}

/**
 * 給歷史聯盟 API 用：必須是歷史聯盟，而且是成員或網站管理員（登入由 route 的 withApi 檢查）。
 * 回傳 { userId, isSiteAdmin, role, season, isTest }；不符合就丟 ApiError（404／403）。
 */
async function requireHistoryLeague(leagueId, userId) {
  if (!UUID_RE.test(String(leagueId || ''))) throw new ApiError(404, NOT_FOUND)
  const [info, { data: member }, siteAdmin] = await Promise.all([
    getHistoryLeague(leagueId),
    repo.findMemberRole(leagueId, userId),
    isSiteAdmin(userId, { fresh: true }).catch(() => false),
  ])
  if (!info) throw new ApiError(404, NOT_FOUND)
  if (!member && !siteAdmin) throw new ApiError(403, NOT_JOINED)
  return { userId, isSiteAdmin: siteAdmin, role: member?.role || null, ...info }
}

/** 把一批球員 ID 換成名字與球隊（Map：player_id → { id, name, team, type, english_last_name }） */
async function loadPlayers(ids) {
  const unique = [...new Set(ids.filter(Boolean))]
  const map = new Map()
  for (const p of await repo.listPlayersByIds(unique)) map.set(p.player_id, { id: p.player_id, name: p.name, team: p.team, type: p.batter_or_pitcher, english_last_name: p.english_last_name })
  return map
}

function emptyOverview() {
  return { leagues: 0, titles: 0, podiums: 0, best_rank: null, wins: 0, losses: 0, ties: 0, by_season: [], groups: [] }
}

// 歷史賽季總覽：我參加過的歷史聯盟（網站管理員可看全部）依賽季分組，加上跨賽季的個人成績。
//   includeTest（只有管理員有效）：一併列出測試聯盟
export async function getHistoryOverview(userId, includeTest) {
  const [siteAdmin, history, { data: mine }] = await Promise.all([
    isSiteAdmin(userId),
    loadHistoryLeagues(),
    repo.listMyLeagueIds(userId),
  ])
  const isAdmin = siteAdmin
  const myLeagueIds = new Set((mine || []).map((r) => r.league_id))

  const ids = [...history.leagues.entries()]
    .filter(([id, info]) => (isAdmin || myLeagueIds.has(id)) && (!info.isTest || (isAdmin && includeTest)))
    .map(([id]) => id)

  if (ids.length === 0) {
    return { isSiteAdmin: isAdmin, archived: history.archived, overview: emptyOverview(), seasons: [] }
  }

  const [settings, members, finals, standings] = await Promise.all([
    repo.listHistorySettings(ids), repo.listHistoryMembers(ids), repo.listHistoryFinals(ids), repo.listHistoryStandings(ids),
  ])
  const by = (rows, key = 'league_id') => rows.reduce((m, r) => ((m[r[key]] ||= []).push(r), m), {})
  const membersBy = by(members), finalsBy = by(finals), standBy = by(standings), settingsBy = Object.fromEntries(settings.map((s) => [s.league_id, s]))

  const leagues = ids.map((id) => {
    const s = settingsBy[id] || {}
    const ms = membersBy[id] || []
    const nick = (mid) => ms.find((m) => m.manager_id === mid)?.nickname || null
    const fin = finalsBy[id] || []
    const st = standBy[id] || []
    const champion = fin.find((f) => Number(f.rank) === 1)?.manager_id || [...st].sort((a, b) => Number(a.rank) - Number(b.rank))[0]?.manager_id || null
    const meMember = ms.find((m) => m.manager_id === userId)
    const myStanding = st.find((x) => x.manager_id === userId)
    const myFinal = fin.find((f) => f.manager_id === userId)
    return {
      league_id: id,
      season: history.leagues.get(id).season,
      is_test: history.leagues.get(id).isTest,
      name: s.league_name || '（未命名）',
      scoring_type: s.scoring_type || null,
      teams: s.max_teams || ms.length,
      playoffs: s.playoffs || null,
      champion: champion ? { manager_id: champion, nickname: nick(champion) } : null,
      me: meMember ? {
        nickname: meMember.nickname,
        final_rank: myFinal ? Number(myFinal.rank) : null,
        regular_rank: myStanding ? Number(myStanding.rank) : null,
        wins: myStanding ? Number(myStanding.wins) : null,
        losses: myStanding ? Number(myStanding.losses) : null,
        ties: myStanding ? Number(myStanding.ties) : null,
      } : null,
    }
  })

  const bySeason = new Map()
  for (const l of leagues) { if (!bySeason.has(l.season)) bySeason.set(l.season, []); bySeason.get(l.season).push(l) }
  const seasons = [...bySeason.entries()].sort((a, b) => Number(b[0]) - Number(a[0])).map(([season, list]) => ({
    season, leagues: list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hant')),
  }))

  // 跨賽季個人總覽（只算我自己參加過、非測試的聯盟）
  //   計分方式不同（類別制／One Win／Fantasy Points），勝敗與名次的意義不一樣，所以分開統計，不加在一起。
  const mineList = leagues.filter((l) => l.me && !l.is_test)
  const summarize = (list) => ({
    leagues: list.length,
    titles: list.filter((l) => l.me.final_rank === 1).length,
    podiums: list.filter((l) => l.me.final_rank && l.me.final_rank <= 3).length,
    best_rank: list.reduce((b, l) => (l.me.final_rank && (b === null || l.me.final_rank < b) ? l.me.final_rank : b), null),
    wins: list.reduce((s, l) => s + (l.me.wins || 0), 0),
    losses: list.reduce((s, l) => s + (l.me.losses || 0), 0),
    ties: list.reduce((s, l) => s + (l.me.ties || 0), 0),
    by_season: [...new Set(list.map((l) => l.season))].sort((a, b) => Number(b) - Number(a)).map((season) => ({ season, ...summarize2(list.filter((l) => l.season === season)) })),
  })
  const summarize2 = (ls) => ({
    leagues: ls.length, titles: ls.filter((l) => l.me.final_rank === 1).length,
    wins: ls.reduce((s, l) => s + (l.me.wins || 0), 0), losses: ls.reduce((s, l) => s + (l.me.losses || 0), 0), ties: ls.reduce((s, l) => s + (l.me.ties || 0), 0),
  })
  const TYPE_ORDER = ['Head-to-Head', 'Head-to-Head One Win', 'Head-to-Head Fantasy Points']
  const types = [...new Set(mineList.map((l) => l.scoring_type || 'unknown'))].sort((a, b) => (TYPE_ORDER.indexOf(a) + 1 || 99) - (TYPE_ORDER.indexOf(b) + 1 || 99))
  const overview = {
    ...summarize(mineList),
    groups: types.map((t) => ({ scoring_type: t, ...summarize(mineList.filter((l) => (l.scoring_type || 'unknown') === t)) })),
  }
  return { isSiteAdmin: isAdmin, archived: history.archived, overview, seasons }
}

// 這個聯盟有沒有歷史頁可以看（給聯盟頁的「查看歷史」按鈕用，很輕量）。
// 沒登入、不是成員、還不是歷史聯盟、或任何錯誤，都回 available: false（不顯示按鈕即可，不用當成錯誤）。
export async function getHistoryAvailability(leagueId) {
  try {
    const userId = await getSessionUserId()
    if (!userId) return { available: false }
    const access = await requireHistoryLeague(leagueId, userId)
    return { available: true, season: access.season }
  } catch {
    return { available: false }
  }
}

// 單一歷史聯盟的概況：設定、成員、最終戰績、賽程、季後賽。（每週對戰、異動、選秀各有自己的 API）
export async function getHistoryLeagueSummary(leagueId, userId) {
  const access = await requireHistoryLeague(leagueId, userId)

  const [settingsRes, membersRes, standingsRes, finalsRes, scheduleRes, seedsRes, bracketRes, eliminatedRes, weightsRes, txCount, pickCount] = await repo.loadHistoryLeagueRows(leagueId)
  if (!settingsRes.data) throw new ApiError(404, '找不到這個聯盟的設定')

  const members = (membersRes.data || []).map((m) => ({ manager_id: m.manager_id, nickname: m.nickname, role: m.role, name: m.managers?.name || '' }))
  const standings = (standingsRes.data || []).map((s) => ({ ...s, wins: Number(s.wins), losses: Number(s.losses), ties: Number(s.ties), rank: Number(s.rank) })).sort((a, b) => a.rank - b.rank)
  const finals = Object.fromEntries((finalsRes.data || []).map((f) => [f.manager_id, Number(f.rank)]))
  const { league_id: _id, ...settings } = settingsRes.data
  const championId = Object.entries(finals).find(([, r]) => r === 1)?.[0] || standings[0]?.manager_id || null

  // 季後賽對戰：把對戰圖的每一格對到實際的對戰（league_matchups，week_type = playoffs）
  const bracket = bracketRes.data || []
  let playoffMatchups = []
  if (bracket.length) {
    const ids = bracket.map((b) => b.matchup_id).filter(Boolean)
    playoffMatchups = await repo.listPlayoffMatchupsByIds(ids)
  }

  // 比分相同、靠平手判定決勝的場次：附上「怎麼判的」（以對戰兩隊的種子為準）。
  // 較舊的聯盟沒有記錄 tiebreak_winner_id（winner 為空）：依聯盟設定的規則推算勝方（和資料庫 playoff_engine 同一套，已用真實平手場次驗證一致）。
  const seedOf = Object.fromEntries((seedsRes.data || []).map((s) => [s.manager_id, Number(s.seed)]))
  const mgrOfSeed = Object.fromEntries((seedsRes.data || []).map((s) => [Number(s.seed), s.manager_id]))
  // 「已結算的平手」的判斷見 shared/tieNoteText.js 的 isSettledTiedMatchup（比分相同但還沒結算的不算平手）
  const todayTw = getTaiwanDateString()
  const isTiedPlayoff = (m) => isSettledTiedMatchup(m, todayTw, (v) => getTaiwanDateString(new Date(v)))
  const tieNodes = playoffMatchups
    .filter((m) => isTiedPlayoff(m) && seedOf[m.manager_id_a] && seedOf[m.manager_id_b])
    .map((m) => ({ key: m.id, tiebreak: true, winner_sd: seedOf[m.tiebreak_winner_id] ?? null, a: { mgr: m.manager_id_a, sd: seedOf[m.manager_id_a] }, b: { mgr: m.manager_id_b, sd: seedOf[m.manager_id_b] } }))
  const tieReasons = Object.fromEntries((await addPlayoffTieReasons(leagueId, tieNodes)).filter((n) => n.tb_reason)
    .map((n) => [n.key, { ...n.tb_reason, winner_manager_id: n.tb_reason.winner_sd != null ? (mgrOfSeed[n.tb_reason.winner_sd] || null) : null }]))

  // 新版對戰圖（和聯盟總覽同一個元件）用的資料；讀不到就不附（歷史頁退回原本的對戰圖，不影響整頁）
  let plan = null
  try {
    const { data, error } = await repo.playoffPlan(leagueId)
    if (error) throw error
    if (data && Array.isArray(data.nodes)) data.nodes = await addPlayoffTieReasons(leagueId, data.nodes)
    plan = historyPlayoffPlan(data)
  } catch (e) {
    console.error('[history] playoff_plan failed:', e)
  }

  return {
    league: { league_id: leagueId, season: access.season, is_test: access.isTest, name: settings.league_name, settings, weights: weightsRes.data || [] },
    members,
    standings,
    final_ranks: finals,
    champion_id: championId,
    schedule: scheduleRes.data || [],
    playoffs: { seeds: seedsRes.data || [], bracket, matchups: playoffMatchups, eliminated: eliminatedRes.data || [], tie_reasons: tieReasons, plan },
    counts: { transactions: txCount.count || 0, picks: pickCount.count || 0 },
    me: { manager_id: access.userId, is_site_admin: access.isSiteAdmin, in_league: members.some((m) => m.manager_id === access.userId) },
  }
}

// 歷史聯盟的對戰。
//   不帶 week：整季所有對戰的比分（輕量，給週次列表與對戰總覽用）
//   帶 week：那一週的對戰，每場附上各類別的兩隊數值、誰贏、各得幾分（已封存的固定資料，不再即時計算）
export async function getHistoryMatchups(leagueId, userId, weekParam) {
  await requireHistoryLeague(leagueId, userId)

  if (!weekParam) {
    return { matchups: await repo.listHistoryMatchups(leagueId) }
  }

  const week = Number(weekParam)
  if (!Number.isInteger(week) || week < 1) throw new ApiError(400, 'week 格式不正確')
  const [{ data: matchups, error }, catRes] = await Promise.all([
    repo.listHistoryWeekMatchups(leagueId, week),
    repo.listArchivedMatchupCategories(leagueId, week),
  ])
  if (error) throw error
  const available = !catRes.error // 封存前（資料表還不存在）沒有各類別的固定資料
  const byMatchup = {}
  for (const r of catRes.data || []) (byMatchup[r.matchup_id] ||= []).push(r)
  return {
    categories_available: available,
    matchups: (matchups || []).map((m) => ({ ...m, categories: byMatchup[m.id] || [] })),
  }
}

// 同一個盟「歷年排名統整」：每個賽季的最終名次。
//   · 這個盟任何一年的成員都看得到「全部賽季」的名次（含自己沒參加的那一年），管理員也可以。
//   · 只回傳名次、暱稱與勝負場；其他資訊（對戰、異動、選秀、設定…）不在這裡。
//   · 完整封存的賽季取自聯盟的最終名次；沒有完整資料的賽季（例如只有名次）取自 archived_season_rankings。
export async function getHistorySeries(leagueId, userId) {
  const access = await requireSeriesAccess(leagueId, userId)
  const ids = access.leagues.map((l) => l.league_id)

  const [membersRes, finalsRes, standingsRes, settingsRes] = await Promise.all([
    repo.listHistoryMembers(ids), repo.listHistoryFinals(ids), repo.listHistoryStandings(ids), repo.listLeagueNames(ids),
  ])
  const nick = new Map(membersRes.map((m) => [`${m.league_id}:${m.manager_id}`, m.nickname]))
  const record = new Map(standingsRes.map((s) => [`${s.league_id}:${s.manager_id}`, s]))
  const nameOf = new Map((settingsRes.data || []).map((s) => [s.league_id, s.league_name]))

  const seasons = access.leagues.map((l) => {
    const finals = finalsRes.filter((f) => f.league_id === l.league_id)
    const rows = (finals.length ? finals.map((f) => ({ manager_id: f.manager_id, rank: Number(f.rank) })) : standingsRes.filter((s) => s.league_id === l.league_id).map((s) => ({ manager_id: s.manager_id, rank: Number(s.rank) })))
      .map((r) => { const rec = record.get(`${l.league_id}:${r.manager_id}`); return { rank: r.rank, nickname: nick.get(`${l.league_id}:${r.manager_id}`) || '(已離開)', wins: rec ? Number(rec.wins) : null, losses: rec ? Number(rec.losses) : null, ties: rec ? Number(rec.ties) : null, me: r.manager_id === access.userId } })
      .sort((a, b) => a.rank - b.rank)
    return { season: l.season, source: 'league', league_id: l.league_id, league_name: nameOf.get(l.league_id) || null, joined: access.joinedSeasons.includes(l.season), rankings: rows }
  })

  // 沒有完整資料的賽季（例如 2025 只有名次）
  const { data: extra, error } = await repo.listArchivedSeasonRankings(access.seriesId)
  if (error && !isMissingTable(error)) throw error
  const bySeason = new Map()
  for (const r of extra || []) {
    if (!bySeason.has(r.season)) bySeason.set(r.season, [])
    bySeason.get(r.season).push({ rank: r.rank, nickname: r.nickname, wins: r.wins, losses: r.losses, ties: r.ties, me: r.manager_id === access.userId })
  }
  for (const [season, rankings] of bySeason) {
    if (seasons.some((s) => s.season === season)) continue
    seasons.push({ season, source: 'rankings', league_id: null, league_name: null, joined: rankings.some((r) => r.me), rankings })
  }
  seasons.sort((a, b) => a.season - b.season)

  return { series_id: access.seriesId, current_league_id: leagueId, seasons, joined_seasons: access.joinedSeasons, is_site_admin: access.isSiteAdmin }
}

// 歷史聯盟的異動紀錄（新增／釋出／Waiver／交易），由新到舊。同一筆交易（trade_group_id 相同）合併成一則，列出雙方各拿到哪些球員；
// 同一位玩家、同一個時間的 Add 與 Drop 也合併成一則（和聯盟首頁的聯盟動態一樣，Add 排在 Drop 前面）。
export async function getHistoryTransactions(leagueId, userId) {
  await requireHistoryLeague(leagueId, userId)

  const [rows, { data: members }] = await Promise.all([repo.listHistoryTransactions(leagueId), repo.listMemberNicknames(leagueId)])
  const nick = new Map((members || []).map((m) => [m.manager_id, m.nickname]))
  const players = await loadPlayers(rows.map((r) => r.player_id))
  const who = (id) => ({ manager_id: id, nickname: nick.get(id) || '（已離開）' })
  const who2 = (id) => players.get(id) || { id, name: '（未知球員）', team: null }

  const out = []
  const trades = new Map()
  const groups = new Map()
  for (const r of rows) {
    if (r.transaction_type === 'TRADE' && r.trade_group_id) {
      let t = trades.get(r.trade_group_id)
      if (!t) { t = { id: r.trade_group_id, type: 'TRADE', time: r.transaction_time, sides: new Map() }; trades.set(r.trade_group_id, t); out.push(t) }
      if (!t.sides.has(r.manager_id)) t.sides.set(r.manager_id, { manager: who(r.manager_id), players: [] })
      t.sides.get(r.manager_id).players.push(who2(r.player_id))
    } else {
      // Add／Drop 同時送出時共用同一個 trade_group_id（和聯盟首頁的聯盟動態相同）；沒有的話退而求其次，用「同一位玩家＋同一個時間」
      const key = r.trade_group_id ? `g:${r.trade_group_id}` : `${r.manager_id}|${r.transaction_time}`
      let g = groups.get(key)
      if (!g) { g = { id: r.transaction_id, type: r.transaction_type, time: r.transaction_time, manager: who(r.manager_id), items: [] }; groups.set(key, g); out.push(g) }
      g.items.push({ id: r.transaction_id, type: r.transaction_type, player: who2(r.player_id) })
    }
  }
  const addFirst = (t) => (String(t).toUpperCase().includes('ADD') ? 0 : String(t).toUpperCase().includes('DROP') ? 1 : 2)
  const transactions = out.map((e) => {
    if (e.type === 'TRADE' && e.sides) return { ...e, sides: [...e.sides.values()] }
    return { ...e, items: e.items.slice().sort((a, b) => addFirst(a.type) - addFirst(b.type)) }
  })
  // 篩選用的數量：每則只算一次（一則裡同時有 Add 和 Drop，Add、Drop 各算一則）
  const counts = transactions.reduce((m, e) => {
    const types = e.type === 'TRADE' && e.sides ? ['TRADE'] : [...new Set(e.items.map((i) => i.type))]
    types.forEach((t) => { m[t] = (m[t] || 0) + 1 })
    return m
  }, {})
  return { counts, transactions }
}

// 歷史聯盟的選秀結果：每一順位選了誰（含自動選秀標記）。
export async function getHistoryDraft(leagueId, userId) {
  await requireHistoryLeague(leagueId, userId)

  const [picks, { data: members }, { data: settings }] = await Promise.all([
    repo.listHistoryDraftPicks(leagueId), repo.listMemberNicknames(leagueId), repo.findDraftSettings(leagueId),
  ])
  const nick = new Map((members || []).map((m) => [m.manager_id, m.nickname]))
  const players = await loadPlayers(picks.map((p) => p.player_id))
  return {
    // 只回傳畫面需要的欄位（draft_order_type：舊資料或欄位還沒建都是 snake，由畫面端 normalize）
    draft: settings ? { draft_type: settings.draft_type, live_draft_time: settings.live_draft_time, live_draft_pick_time: settings.live_draft_pick_time, draft_order_type: settings.draft_order_type ?? null } : null,
    picks: picks.map((p) => ({
      round: p.round_number, pick: p.pick_number, picked_at: p.picked_at, auto: !!p.is_auto_picked,
      manager: { manager_id: p.manager_id, nickname: nick.get(p.manager_id) || '（已離開）' },
      player: players.get(p.player_id) || { id: p.player_id, name: '（未知球員）', team: null },
    })),
  }
}
