import { NextResponse } from 'next/server'
import { requireSelf } from '@/lib/auth';
import supabase from '@/lib/supabaseServer'
import { checkEliminatedStatus } from '@/lib/checkEliminated'

// ➤ 新增一筆 trade_discussion 紀錄
export async function POST(req) {
  try {
    const body = await req.json()
    const {
      league_id,
      initiator_id,
      receiver_id,
      initiator_received,
      receiver_received
    } = body

    console.log('✅ 檢查參數:', {
      initiator_id,
      receiver_id,
      initiator_received,
      receiver_received
    })

    // 發起人必須就是登入的人（不能代別人發起交易）
    const { errorResponse: authError } = await requireSelf(initiator_id)
    if (authError) return authError

    // ✅ 基本參數檢查
    if (!initiator_id || !receiver_id || !Array.isArray(initiator_received) || !Array.isArray(receiver_received)) {
      return NextResponse.json({ error: '缺少參數或格式錯誤' }, { status: 400 })
    }

    // Check if either party is eliminated
    if (league_id) {
      const initiatorCheck = await checkEliminatedStatus(league_id, initiator_id);
      if (initiatorCheck.isEliminated) {
        return NextResponse.json({ error: initiatorCheck.reason || 'Already been eliminated' }, { status: 403 });
      }

      const receiverCheck = await checkEliminatedStatus(league_id, receiver_id);
      if (receiverCheck.isEliminated) {
        return NextResponse.json({ error: 'The other team has been eliminated and cannot participate in trades' }, { status: 403 });
      }
    }

    // ➤ 寫入資料表
    const { error } = await supabase.from('trade_discussion').insert([{
      initiator_id,
      receiver_id,
      initiator_received,
      receiver_received,
      status: 'pending'
    }])

    if (error) {
      console.error('❌ 寫入失敗:', error)
      if (error.message.includes('idx_unique_pending_trade')) {
        return NextResponse.json({ error: 'You already have a pending trade with this proposal.' }, { status: 400 })
      }
      return NextResponse.json({ error: '寫入資料庫失敗', detail: error.message }, { status: 500 })
    }

    return NextResponse.json({ message: '已建立交易討論 ✅' })
  } catch (err) {
    console.error('❌ 發生錯誤:', err)
    return NextResponse.json({ error: '伺服器錯誤', detail: err.message }, { status: 500 })
  }
}
