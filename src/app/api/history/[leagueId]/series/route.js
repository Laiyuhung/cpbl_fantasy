import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { fetchAll, requireSeriesAccess } from '@/lib/server/history'
import { friendlyError } from '@/lib/shared/apiError'

const isMissingTable = (error) => error && (error.code === '42P01' || error.code === 'PGRST205' || /does not exist|Could not find the table/i.test(error.message || ''))

// 同一個盟「歷年排名統整」：每個賽季的最終名次。
//   · 這個盟任何一年的成員都看得到「全部賽季」的名次（含自己沒參加的那一年），管理員也可以。
//   · 只回傳名次、暱稱與勝負場；其他資訊（對戰、異動、選秀、設定…）不在這裡。
//   · 完整封存的賽季取自聯盟的最終名次；沒有完整資料的賽季（例如只有名次）取自 archived_season_rankings。
export async function GET(request, { params }) {
  try {
    const { leagueId } = await params
    const access = await requireSeriesAccess(leagueId)
    if (access.errorResponse) return access.errorResponse
    const ids = access.leagues.map((l) => l.league_id)
    const seasonOf = new Map(access.leagues.map((l) => [l.league_id, l.season]))

    const [membersRes, finalsRes, standingsRes, settingsRes] = await Promise.all([
      fetchAll(() => supabaseAdmin.from('league_members').select('league_id, manager_id, nickname').in('league_id', ids).order('league_id').order('manager_id')),
      fetchAll(() => supabaseAdmin.from('league_final_standings').select('league_id, manager_id, rank').in('league_id', ids).order('league_id').order('manager_id')),
      fetchAll(() => supabaseAdmin.from('v_league_standings').select('league_id, manager_id, wins, losses, ties, rank').in('league_id', ids).order('league_id').order('manager_id')),
      supabaseAdmin.from('league_settings').select('league_id, league_name').in('league_id', ids),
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
    const { data: extra, error } = await supabaseAdmin.from('archived_season_rankings').select('season, rank, nickname, manager_id, wins, losses, ties, note').eq('series_id', access.seriesId).order('season').order('rank')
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

    return NextResponse.json({ success: true, series_id: access.seriesId, current_league_id: leagueId, seasons, joined_seasons: access.joinedSeasons, is_site_admin: access.isSiteAdmin })
  } catch (err) {
    console.error('[history] 歷年排名失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取歷年排名失敗') }, { status: 500 })
  }
}
