import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/supabaseAdmin'
import { getSessionUserId } from '@/lib/auth'
import { fetchAll, loadHistoryLeagues } from '@/lib/history'
import { friendlyError } from '@/lib/apiError'

// 歷史賽季總覽：我參加過的歷史聯盟（網站管理員可看全部）依賽季分組，加上跨賽季的個人成績。
//   GET ?includeTest=1（只有管理員有效）：一併列出測試聯盟
export async function GET(request) {
  try {
    const userId = await getSessionUserId()
    if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
    const includeTest = new URL(request.url).searchParams.get('includeTest') === '1'

    const [{ data: adminRow }, history, { data: mine }] = await Promise.all([
      supabaseAdmin.from('admin').select('manager_id').eq('manager_id', userId).maybeSingle(),
      loadHistoryLeagues(),
      supabaseAdmin.from('league_members').select('league_id').eq('manager_id', userId),
    ])
    const isSiteAdmin = Boolean(adminRow)
    const myLeagueIds = new Set((mine || []).map((r) => r.league_id))

    const ids = [...history.leagues.entries()]
      .filter(([id, info]) => (isSiteAdmin || myLeagueIds.has(id)) && (!info.isTest || (isSiteAdmin && includeTest)))
      .map(([id]) => id)

    if (ids.length === 0) {
      return NextResponse.json({ success: true, isSiteAdmin, archived: history.archived, overview: emptyOverview(), seasons: [] })
    }

    const [settings, members, finals, standings] = await Promise.all([
      fetchAll(() => supabaseAdmin.from('league_settings').select('league_id, league_name, scoring_type, max_teams, playoffs').in('league_id', ids).order('league_id')),
      fetchAll(() => supabaseAdmin.from('league_members').select('league_id, manager_id, nickname').in('league_id', ids).order('league_id').order('manager_id')),
      fetchAll(() => supabaseAdmin.from('league_final_standings').select('league_id, manager_id, rank').in('league_id', ids).order('league_id').order('manager_id')),
      fetchAll(() => supabaseAdmin.from('v_league_standings').select('league_id, manager_id, wins, losses, ties, rank').in('league_id', ids).order('league_id').order('manager_id')),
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
    return NextResponse.json({ success: true, isSiteAdmin, archived: history.archived, overview, seasons })
  } catch (err) {
    console.error('[history] 總覽失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取歷史賽季失敗') }, { status: 500 })
  }
}

function emptyOverview() {
  return { leagues: 0, titles: 0, podiums: 0, best_rank: null, wins: 0, losses: 0, ties: 0, by_season: [], groups: [] }
}
