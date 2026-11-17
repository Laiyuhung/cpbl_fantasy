import { requireSelf } from '@/lib/auth'
import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'

export async function POST(req) {
  try {
    const { status, manager_id } = await req.json()
    const { errorResponse: authError } = await requireSelf(manager_id)
    if (authError) return authError

    if (!manager_id) {
      return NextResponse.json({ error: '缺少 manager_id' }, { status: 400 })
    }

    const validStatuses = ['pending', 'accepted', 'rejected', 'canceled']
    if (status && !validStatuses.includes(status)) {
      return NextResponse.json({ error: '不合法的 status 篩選值' }, { status: 400 })
    }

    let query = supabase
      .from('trade_discussion')
      .select('*')
      .or(`initiator_id.eq.${manager_id},receiver_id.eq.${manager_id}`)
      .order('created_at', { ascending: false })

    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()

    if (status) {
      if (status === 'pending') {
        query = query.eq('status', 'pending')
      } else {
        query = query.eq('status', status).gte('updated_at', threeDaysAgo)
      }
    } else {
      // 沒指定 status，要自己組條件
      query = query.or(
        `status.eq.pending,and(status.in.(accepted,rejected,canceled),updated_at.gte.${threeDaysAgo})`
      )
    }

    const { data, error } = await query

    if (error) {
      console.error('❌ 查詢失敗:', error)
      return NextResponse.json({ error: '查詢失敗', detail: error.message }, { status: 500 })
    }

    return NextResponse.json({ trades: data })
  } catch (err) {
    console.error('❌ 系統錯誤:', err)
    return NextResponse.json({ error: '內部錯誤', detail: err.message }, { status: 500 })
  }
}
