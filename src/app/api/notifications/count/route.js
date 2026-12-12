import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { getSessionUserId } from '@/lib/server/auth'

// 導覽列鈴鐺用：只回未讀數（很輕量，一分鐘問一次）
export async function GET() {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: true, unread_count: 0, logged_in: false })
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('manager_id', userId).is('read_at', null)
  if (error) return NextResponse.json({ success: true, unread_count: 0 }) // 資料表還沒建（SQL 未執行）時不要讓導覽列出錯
  return NextResponse.json({ success: true, unread_count: count || 0, logged_in: true })
}
