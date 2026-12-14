import 'server-only'
// 把官網 box 的「先發打序」登錄進 starting_lineup（玩家陣容頁看到的先發／棒次就是這張表）。
// 即時同步抓到 box 之後呼叫（賽前 40 分鐘起到開賽後 10 分鐘），不另外打官網。
//
// 規則（一場比賽的一隊為單位，鍵＝日期＋場次＋球隊，所以雙重賽的兩場分得開）：
//   · 官網還沒公布完整 9 棒 → 什麼都不做
//   · 官網名字對不到唯一一位球員 → 整隊不寫，記下哪些名字有問題（後台看得到），避免寫錯人
//   · 這場這隊還沒有任何登錄 → 寫入（source＝auto）
//   · 已經有登錄（不論手動或自動）且內容跟官網一樣 → 不動（只補上場次欄位）
//   · 已經有登錄但跟官網不同：
//       - 官網自從我們上次看到之後「有更動」→ 以官網為準覆寫（例如臨時換人）
//       - 官網沒有更動 → 保留現有登錄（手動調整過的不會被蓋掉），只在後台標示「與官網不同」
// 這個檔案不使用 '@/' 別名，node 測試腳本也能直接用。

const OFFICIAL = 'starting_lineup_official'
const LINEUP = 'starting_lineup'
const norm = (s) => String(s || '').replace(/[\s·・‧.]/g, '').toLowerCase()

// 官網球隊全名跟我們用的簡稱不同（例如「統一7-ELEVEn獅」→「統一獅」），用前兩個字對應
const TEAMS = ['統一獅', '中信兄弟', '樂天桃猿', '富邦悍將', '味全龍', '台鋼雄鷹']
export const canonTeam = (name) => TEAMS.find((t) => String(name || '').startsWith(t.slice(0, 2))) || String(name || '')

/** 從 normalize 後的 box 取出兩隊的先發打序。回傳 [{ side, team, lineup:[{no,name,playerCode,pos}], complete }]。 */
export function extractStarters(data) {
  const out = []
  for (const [side, vh] of [['away', 1], ['home', 2]]) {
    const team = canonTeam(data?.[side]?.teamName)
    const byNo = new Map()
    for (const b of data?.batters || []) {
      if (b.visitingHomeType !== vh || !b.starter) continue
      const no = Number(b.battingOrder)
      if (!Number.isInteger(no) || no < 1 || no > 9) continue
      if (!byNo.has(no)) byNo.set(no, { no, name: b.name, playerCode: b.playerCode || null, pos: b.positions?.[0] || null })
    }
    const lineup = [...byNo.values()].sort((a, b) => a.no - b.no)
    out.push({ side, team, lineup, complete: lineup.length === 9 })
  }
  return out
}

export const lineupHash = (lineup) => lineup.map((l) => `${l.no}:${norm(l.name)}`).join('|')

/** 那一天屬於這隊的球員（player_team_history 有效區間內）。 */
export async function loadTeamPlayers(supabase, team, date) {
  const { data: hist, error } = await supabase.from('player_team_history').select('player_id, team, start_date, end_date').eq('team', team)
  if (error) throw error
  const day = String(date).slice(0, 10)
  const ids = [...new Set((hist || []).filter((h) => (!h.start_date || String(h.start_date).slice(0, 10) <= day) && (!h.end_date || String(h.end_date).slice(0, 10) >= day)).map((h) => h.player_id))]
  if (!ids.length) return []
  const { data: players, error: e2 } = await supabase.from('player_list').select('player_id, name, original_name, batter_or_pitcher').in('player_id', ids)
  if (e2) throw e2
  return players || []
}

/** 官網名字 → 唯一一位球員。回傳 { status: 'ok'|'not_found'|'ambiguous', player }。 */
export function matchPlayer(players, name) {
  const n = norm(name)
  if (!n) return { status: 'not_found', player: null }
  let hit = players.filter((p) => norm(p.name) === n)
  if (!hit.length) hit = players.filter((p) => String(p.original_name || '').split(/[,，、]/).some((x) => norm(x) === n))
  if (hit.length === 1) return { status: 'ok', player: hit[0] }
  return { status: hit.length ? 'ambiguous' : 'not_found', player: null }
}

/** 把一隊的官網打序對到球員 id。回傳 { rows:[{no,player_id,name}], problems:[{no,name,status}] }。 */
export function resolveLineup(lineup, players) {
  const rows = [], problems = []
  const used = new Set()
  for (const l of lineup) {
    const m = matchPlayer(players, l.name)
    if (m.status !== 'ok') { problems.push({ no: l.no, name: l.name, status: m.status }); continue }
    if (used.has(m.player.player_id)) { problems.push({ no: l.no, name: l.name, status: 'duplicate' }); continue }
    used.add(m.player.player_id)
    rows.push({ no: l.no, player_id: m.player.player_id, name: l.name })
  }
  return { rows, problems }
}

const sameLineup = (existing, rows) => existing.length === rows.length && rows.every((r) => existing.some((e) => Number(e.batting_no) === r.no && e.player_id === r.player_id))

/**
 * 登錄一場比賽一隊的先發打序。
 * ctx：{ date, gameNo, team, lineup（官網，extractStarters 的 lineup）, firstGameOfTeam（這隊這天的第一場？舊資料沒有場次欄位，歸給第一場）, onlyGame（這隊這天只有一場？）, now }
 * 回傳 { status, note, changed }。status：
 *   incomplete／unresolved／inserted／same／overwritten（官網有更動）／kept（與官網不同，保留現有）
 */
export async function applyTeamLineup(supabase, ctx, players) {
  const { date, gameNo, team, lineup } = ctx
  const now = (ctx.now || new Date()).toISOString()
  const snapKey = { game_date: date, game_no: gameNo, team }
  const record = async (status, note, extra = {}) => {
    const { error } = await supabase.from(OFFICIAL).upsert({ ...snapKey, status, note: note || null, ...extra }, { onConflict: 'game_date,game_no,team' })
    if (error) throw error
  }
  if (lineup.length !== 9) return { status: 'incomplete', note: `官網只公布 ${lineup.length} 棒`, changed: false }

  const hash = lineupHash(lineup)
  const { data: prevRows, error: pe } = await supabase.from(OFFICIAL).select('*').eq('game_date', date).eq('game_no', gameNo).eq('team', team)
  if (pe) throw pe
  const prev = prevRows?.[0] || null
  const officialChanged = !!prev && prev.hash !== hash
  const snap = { lineup, hash, seen_at: now, changed_at: !prev || officialChanged ? now : prev.changed_at }

  const { rows, problems } = resolveLineup(lineup, players)
  if (problems.length) {
    const note = problems.map((p) => `${p.no}棒 ${p.name}（${{ not_found: '找不到球員', ambiguous: '同名多人', duplicate: '重複' }[p.status] || p.status}）`).join('、')
    await record('unresolved', note, snap)
    return { status: 'unresolved', note, changed: false, problems }
  }

  const { data: all, error: le } = await supabase.from(LINEUP).select('id, date, team, batting_no, player_id, game_no, source').eq('date', date).eq('team', team)
  if (le) throw le
  const mine = (all || []).filter((r) => r.game_no === gameNo || (r.game_no == null && (ctx.onlyGame || ctx.firstGameOfTeam)))

  // #218：刪除與寫入在同一個資料庫交易內完成（同一隊同一天只允許一個寫入者），不會再有刪了插不進去、或雙方同時寫出 18 棒
  const write = async () => {
    const { data: res, error } = await supabase.rpc('replace_starting_lineup', {
      p_date: date, p_team: team, p_game_no: gameNo, p_include_legacy: !!(ctx.onlyGame || ctx.firstGameOfTeam),
      p_rows: rows.map((r) => ({ batting_no: r.no, player_id: r.player_id })), p_source: 'auto',
    })
    if (error) throw error
    if (res && res.ok === false) throw new Error(res.error || '先發打序寫入失敗')
  }

  if (!mine.length) {
    await write()
    await record('inserted', null, { ...snap, applied_at: now })
    return { status: 'inserted', note: null, changed: true }
  }
  if (sameLineup(mine, rows)) {
    const untagged = mine.filter((r) => r.game_no == null).map((r) => r.id)
    if (untagged.length) { const { error } = await supabase.from(LINEUP).update({ game_no: gameNo }).in('id', untagged); if (error) throw error }
    await record('same', null, snap)
    return { status: 'same', note: null, changed: false }
  }
  if (officialChanged) {
    await write()
    await record('overwritten', '官網打序有更動，已以官網為準', { ...snap, applied_at: now })
    return { status: 'overwritten', note: '官網打序有更動，已以官網為準', changed: true }
  }
  const diff = rows.filter((r) => !mine.some((e) => Number(e.batting_no) === r.no && e.player_id === r.player_id)).map((r) => `${r.no}棒 ${r.name}`)
  const note = `現有登錄與官網不同（${diff.join('、')}），官網沒有更動所以保留現有`
  await record('kept', note, snap)
  return { status: 'kept', note, changed: false }
}

/**
 * 同步一場比賽（兩隊）。teamGames：Map<隊名, 這隊這天所有一軍場次編號（小到大）>，用來處理雙重賽與舊資料。
 */
export async function syncGameLineups(supabase, { date, gameNo, data, teamGames, now }) {
  const results = []
  for (const side of extractStarters(data)) {
    const games = teamGames?.get(side.team) || [gameNo]
    try {
      const players = side.complete ? await loadTeamPlayers(supabase, side.team, date) : []
      const r = await applyTeamLineup(supabase, { date, gameNo, team: side.team, lineup: side.lineup, onlyGame: games.length === 1, firstGameOfTeam: games[0] === gameNo, now }, players)
      results.push({ team: side.team, ...r })
    } catch (e) {
      results.push({ team: side.team, status: 'error', note: String(e?.message || e).slice(0, 200), changed: false })
    }
  }
  return results
}
