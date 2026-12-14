import 'server-only'
import { cleanPlayerName } from '../shared/derivedStats.js'
import { taiwanDayStart } from '../shared/taiwanDate.js'
// 球員表現通知：持有的球員「投手三振達 7 次」或「打者打出全壘打」→ 只通知持有他的那位經理（一場一人一種事件只推一次）。
// 只看即時同步抓進資料庫的官網 box（cpbl_game_boxscores），不碰手動登錄的 batting_stats／pitching_stats。
// 這個檔案不使用 '@/' 別名（和 cpblLiveSync.js 一樣，Next.js 與 node 測試腳本都能直接用）。
export const K_THRESHOLD = 7
const MAX_AGE_MS = 36 * 3600 * 1000 // 只處理最近的比賽，避免補抓舊資料時一次推一堆

const toNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const canonTeam = (n) => (String(n || '').includes('統一') ? '統一獅' : String(n || '').trim())
const cleanName = cleanPlayerName

/** 從一場 box 的 data 找出達標的球員：[{ team, name, type: 'k' | 'hr', value }]（純函式，方便測試） */
export function findHighlights(data) {
  const out = []
  if (!data) return out
  const sideTeam = (t) => canonTeam(t === 1 ? data.away?.teamName : data.home?.teamName)
  for (const p of data.pitchers || []) {
    const k = toNum(p.strikeouts)
    if (k >= K_THRESHOLD) out.push({ team: sideTeam(p.visitingHomeType), name: cleanName(p.name), type: 'k', value: k })
  }
  for (const b of data.batters || []) {
    const hr = toNum(b.home_runs)
    if (hr >= 1) out.push({ team: sideTeam(b.visitingHomeType), name: cleanName(b.name), type: 'hr', value: hr })
  }
  return out
}

/**
 * @param games [{ season, kindCode, gameNo }]（剛抓進資料庫的比賽；只處理一軍 kindCode 'A'）
 * @returns { checked, hits, notified, errors }
 */
export async function notifyHighlights(supabase, games, now = new Date()) {
  const res = { checked: 0, hits: 0, notified: 0, errors: [] }
  const main = (games || []).filter((g) => g.kindCode === 'A')
  if (!main.length) return res
  const { data: rows, error } = await supabase.from('cpbl_game_boxscores').select('season, kind_code, game_no, game_date, data')
    .eq('kind_code', 'A').in('game_no', main.map((g) => g.gameNo)).in('season', [...new Set(main.map((g) => g.season))])
  if (error) { res.errors.push(error.message); return res }
  const wanted = new Set(main.map((g) => `${g.season}-${g.gameNo}`))
  const boxes = (rows || []).filter((r) => wanted.has(`${r.season}-${r.game_no}`) && r.data && r.game_date && now - taiwanDayStart(r.game_date) < MAX_AGE_MS)
  res.checked = boxes.length

  const perBox = boxes.map((b) => ({ box: b, items: findHighlights(b.data) })).filter((x) => x.items.length)
  if (!perBox.length) return res
  const teams = [...new Set(perBox.flatMap((x) => x.items.map((i) => i.team)).filter(Boolean))]
  const { data: players, error: pe } = await supabase.from('player_list').select('player_id, name, team').in('team', teams)
  if (pe) { res.errors.push(pe.message); return res }
  const index = new Map((players || []).map((p) => [`${p.team}|${cleanName(p.name)}`, p.player_id]))

  const leagueName = new Map()
  for (const { box, items } of perBox) {
    const found = items.map((i) => ({ ...i, player_id: index.get(`${i.team}|${i.name}`) })).filter((i) => i.player_id)
    res.hits += found.length
    if (!found.length) continue
    const { data: held, error: he } = await supabase.from('league_roster_positions').select('league_id, manager_id, player_id')
      .eq('game_date', box.game_date).in('player_id', found.map((i) => i.player_id))
    if (he) { res.errors.push(he.message); continue }
    const lids = [...new Set((held || []).map((h) => h.league_id))].filter((id) => !leagueName.has(id))
    if (lids.length) {
      const { data: ls } = await supabase.from('league_settings').select('league_id, league_name').in('league_id', lids)
      for (const l of ls || []) leagueName.set(l.league_id, l.league_name)
    }
    const gameKey = `${box.season}-A-${box.game_no}`
    for (const h of held || []) {
      for (const it of found.filter((f) => f.player_id === h.player_id)) {
        const lg = leagueName.get(h.league_id) || '聯盟'
        const title = it.type === 'k' ? `${lg}：${it.name} 三振達 ${K_THRESHOLD} 次` : `${lg}：${it.name} 打出全壘打`
        const body = it.type === 'k' ? `你持有的 ${it.name}（${it.team}）本場已經三振 ${it.value} 次` : `你持有的 ${it.name}（${it.team}）本場打出全壘打`
        const { error: ne } = await supabase.rpc('notify_one', {
          p_manager: h.manager_id, p_league: h.league_id, p_kind: 'highlight', p_title: title, p_body: body,
          p_link: `/league/${h.league_id}/roster`, p_dedupe: `hl:${it.type}:${gameKey}:${it.player_id}:${h.league_id}`,
        })
        if (ne) res.errors.push(ne.message); else res.notified++
      }
    }
  }
  return res
}
