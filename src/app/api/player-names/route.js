import { NextResponse } from 'next/server'
import { getSessionUserId } from '@/lib/server/auth'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { pagedQuery } from '@/lib/server/pagedQuery'
import { friendlyError } from '@/lib/shared/apiError'

// 球員頭像用的英文姓對照：{ names: { player_id: 'MACUARE', ... } }，只列有填英文姓的球員（沒填的頭像會顯示中文姓名）。
// 頭像在二十幾個地方出現、資料來源各不相同，所以統一從這裡查，不用每支 API 都多帶一個欄位。
export async function GET() {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '沒有權限或尚未登入' }, { status: 401 })

  const { data, error } = await pagedQuery(() => supabaseAdmin
    .from('player_list')
    .select('player_id, english_last_name')
    .not('english_last_name', 'is', null)
    .order('player_id', { ascending: true }))
  if (error) return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 })

  const names = {}
  for (const row of data || []) names[row.player_id] = row.english_last_name
  return NextResponse.json({ success: true, names }, { headers: { 'Cache-Control': 'private, max-age=60' } })
}
