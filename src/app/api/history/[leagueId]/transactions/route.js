import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { fetchAll, requireHistoryLeague } from '@/lib/server/history'
import { loadPlayers } from '@/lib/server/historyPlayers'
import { friendlyError } from '@/lib/shared/apiError'

// 歷史聯盟的異動紀錄（新增／釋出／Waiver／交易），由新到舊。同一筆交易（trade_group_id 相同）合併成一則，列出雙方各拿到哪些球員；
// 同一位玩家、同一個時間的 Add 與 Drop 也合併成一則（和聯盟首頁的聯盟動態一樣，Add 排在 Drop 前面）。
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
    return NextResponse.json({ success: true, counts, transactions })
  } catch (err) {
    console.error('[history] 異動失敗：', err)
    return NextResponse.json({ success: false, error: friendlyError(err, '讀取異動失敗') }, { status: 500 })
  }
}
