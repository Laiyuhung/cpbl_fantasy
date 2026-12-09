import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/supabaseAdmin'
import { fetchAll, requireHistoryLeague } from '@/lib/history'
import { loadPlayers } from '@/lib/historyPlayers'
import { friendlyError } from '@/lib/apiError'

// 歷史聯盟的異動紀錄（新增／釋出／Waiver／交易），由新到舊。同一筆交易（trade_group_id 相同）合併成一則，列出雙方各拿到哪些球員。
export async function GET(request, { params }) {
  try {
    const { leagueId } = await params
    const access = await requireHistoryLeague(leagueId)
    if (access.errorResponse) return access.errorResponse

    const [rows, { data: members }] = await Promise.all([
      fetchAll(() => supabaseAdmin.from('transactions').select('transaction_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id').eq('league_id', leagueId).order('transaction_time', { ascending: false }).order('transaction_id', { ascending: false })),
      supabaseAdmin.from('league_members').select('manager_id, nickname').eq('league_id', leagueId),
    ])
    const nick = new Map((members || []).map((m) => [m.manager_id, m.nickname]))
    const players = await loadPlayers(rows.map((r) => r.player_id))
    const who = (id) => ({ manager_id: id, nickname: nick.get(id) || '（已離開）' })
    const who2 = (id) => players.get(id) || { id, name: '（未知球員）', team: null }

    const out = []
    const trades = new Map()
    for (const r of rows) {
      if (r.transaction_type === 'TRADE' && r.trade_group_id) {
        let t = trades.get(r.trade_group_id)
        if (!t) { t = { id: r.trade_group_id, type: 'TRADE', time: r.transaction_time, sides: new Map() }; trades.set(r.trade_group_id, t); out.push(t) }
        if (!t.sides.has(r.manager_id)) t.sides.set(r.manager_id, { manager: who(r.manager_id), players: [] })
        t.sides.get(r.manager_id).players.push(who2(r.player_id))
      } else {
        out.push({ id: r.transaction_id, type: r.transaction_type, time: r.transaction_time, manager: who(r.manager_id), player: who2(r.player_id) })
      }
    }
    const transactions = out.map((e) => (e.type === 'TRADE' && e.sides ? { ...e, sides: [...e.sides.values()] } : e))
    const counts = transactions.reduce((m, e) => ((m[e.type] = (m[e.type] || 0) + 1), m), {})
    return NextResponse.json({ success: true, counts, transactions })
  } catch (err) {
    console.error('[history] 異動失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取異動失敗') }, { status: 500 })
  }
}
