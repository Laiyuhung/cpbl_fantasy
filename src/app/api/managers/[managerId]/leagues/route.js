import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { getSessionUserId } from '@/lib/auth'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// 某位玩家參與的聯盟與成績（聯盟首頁、後台點玩家名字時用）。
//   · 要登入；一般玩家只能查「跟自己同在一個聯盟」的玩家，或是自己管理的聯盟裡邀請中／申請中的人（網站管理員不受限），避免被拿來逐一探查帳號。
//   · 全部聯盟都會列出並計入總成績；但只有「目前所在的聯盟」（?league_id=）會顯示名稱、隊名、身分，其他聯盟一律遮成 ＊（masked: true），其餘欄位（賽季、計分方式、戰績、排名）照常。
//   · 後台需要看全部時帶 ?reveal=1（只有網站管理員有效）。
//   · 勝負和來自 v_league_standings（例行賽累計）；已結束聯盟的名次優先用 league_final_standings（最終名次），沒有就用戰績排名。
export async function GET(request, { params }) {
  const { managerId } = await params
  const q = new URL(request.url).searchParams
  const currentLeague = q.get('league_id') || ''
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ error: '尚未登入' }, { status: 401 })
  if (!/^[0-9a-f-]{36}$/i.test(managerId || '')) return NextResponse.json({ error: '玩家編號格式不正確' }, { status: 400 })
  const { data: admin } = await supabase.from('admin').select('manager_id').eq('manager_id', userId).maybeSingle()
  const isSiteAdmin = Boolean(admin)

  const { data: mgr } = await supabase.from('managers').select('manager_id, name').eq('manager_id', managerId).maybeSingle()
  if (!mgr) return NextResponse.json({ error: '找不到這位玩家' }, { status: 404 })

  const { data: memberships, error: mErr } = await supabase.from('league_members').select('league_id, nickname, role, joined_at').eq('manager_id', managerId)
  if (mErr) return NextResponse.json({ error: '讀取參與的聯盟失敗' }, { status: 500 })
  const { data: mine } = isSiteAdmin ? { data: null } : await supabase.from('league_members').select('league_id').eq('manager_id', userId)
  const myLeagues = new Set((mine || []).map((r) => r.league_id))
  if (!isSiteAdmin && !(memberships || []).some((m) => myLeagues.has(m.league_id))) {
    // 例外：對方是我管理的聯盟裡「邀請中」或「申請加入中」的人（管理員要判斷要不要收他）
    const { data: myAdmin } = await supabase.from('league_members').select('league_id').eq('manager_id', userId).in('role', ['Commissioner', 'Co-Commissioner'])
    const adminIds = (myAdmin || []).map((r) => r.league_id)
    let related = false
    if (adminIds.length) {
      const [inv, req] = await Promise.all([
        supabase.from('league_invites').select('id').eq('manager_id', managerId).eq('status', 'pending').in('league_id', adminIds).limit(1),
        supabase.from('league_join_requests').select('id').eq('manager_id', managerId).eq('status', 'pending').in('league_id', adminIds).limit(1),
      ])
      related = Boolean(inv.data?.length || req.data?.length)
    }
    if (!related) return NextResponse.json({ error: '只能查看和你同一個聯盟的玩家' }, { status: 403 })
  }
  const visible = memberships || []
  const ids = visible.map((m) => m.league_id)
  const reveal = isSiteAdmin && q.get('reveal') === '1'
  const isMasked = (leagueId) => !reveal && leagueId !== currentLeague
  if (ids.length === 0) {
    return NextResponse.json({ success: true, manager: mgr, leagues: [], by_scoring: [], summary: { leagues: 0, active: 0, finished: 0, wins: 0, losses: 0, ties: 0, champion: 0, top3: 0 } })
  }

  const [settingsRes, statusRes, standRes, finalRes, schedRes] = await Promise.all([
    supabase.from('league_settings').select('league_id, league_name, scoring_type, max_teams').in('league_id', ids),
    supabase.from('league_statuses').select('league_id, status').in('league_id', ids),
    supabase.from('v_league_standings').select('league_id, wins, losses, ties, rank').eq('manager_id', managerId).in('league_id', ids),
    supabase.from('league_final_standings').select('league_id, rank').eq('manager_id', managerId).in('league_id', ids),
    supabase.from('league_schedule').select('league_id, week_start').in('league_id', ids).order('week_start', { ascending: true }).limit(5000),
  ])
  const by = (rows, key = 'league_id') => Object.fromEntries((rows || []).map((r) => [r[key], r]))
  const settings = by(settingsRes.data), status = by(statusRes.data), stand = by(standRes.data), final = by(finalRes.data)
  const firstStart = {}
  for (const s of schedRes.data || []) if (!firstStart[s.league_id] && s.week_start) firstStart[s.league_id] = String(s.week_start).slice(0, 4)

  const leagues = visible.map((m) => {
    const st = status[m.league_id]?.status || 'unknown'
    // 還沒開打（選秀前／選秀中）的聯盟沒有戰績，不顯示 0-0-0 與假的第 1 名
    const started = !['pre-draft', 'drafting now', 'unknown'].includes(st)
    const sd = started ? stand[m.league_id] : undefined
    const fin = final[m.league_id]
    const finished = st === 'finished'
    const finalRank = fin?.rank != null ? Number(fin.rank) : (finished && sd?.rank != null ? Number(sd.rank) : null)
    const masked = isMasked(m.league_id)
    return {
      league_id: masked ? null : m.league_id,
      masked,
      league_name: masked ? '＊＊＊＊' : (settings[m.league_id]?.league_name || '（已刪除的聯盟）'),
      season: firstStart[m.league_id] || null,
      status: st,
      scoring_type: settings[m.league_id]?.scoring_type || null,
      max_teams: settings[m.league_id]?.max_teams ?? null,
      team_name: masked ? '＊＊＊' : (m.nickname || null),
      joined_at: m.joined_at,
      wins: sd ? Number(sd.wins) || 0 : null,
      losses: sd ? Number(sd.losses) || 0 : null,
      ties: sd ? Number(sd.ties) || 0 : null,
      rank: sd?.rank != null ? Number(sd.rank) : null,
      final_rank: finalRank,
    }
  }).sort((a, b) => String(b.season || '').localeCompare(String(a.season || '')) || String(b.joined_at || '').localeCompare(String(a.joined_at || '')))

  const sum = (k) => leagues.reduce((n, l) => n + (l[k] || 0), 0)
  const summary = {
    leagues: leagues.length,
    active: leagues.filter((l) => l.status !== 'finished').length,
    finished: leagues.filter((l) => l.status === 'finished').length,
    wins: sum('wins'), losses: sum('losses'), ties: sum('ties'),
    champion: leagues.filter((l) => l.final_rank === 1).length,
    top3: leagues.filter((l) => l.final_rank && l.final_rank <= 3).length,
  }
  // 不同計分方式的勝負意義不同（週勝負／單項類別勝負／積分），不能直接相加，所以依計分方式分開統計
  const byType = {}
  for (const l of leagues) {
    const k = l.scoring_type || 'unknown'
    const t = (byType[k] ||= { scoring_type: k, leagues: 0, played: 0, wins: 0, losses: 0, ties: 0, champion: 0 })
    t.leagues += 1
    if (l.wins != null) { t.played += 1; t.wins += l.wins; t.losses += l.losses; t.ties += l.ties }
    if (l.final_rank === 1) t.champion += 1
  }
  return NextResponse.json({ success: true, manager: mgr, leagues, summary, by_scoring: Object.values(byType).sort((a, b) => b.leagues - a.leagues) })
}
