import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'

import { requireSiteAdmin } from '@/lib/auth'
import { friendlyError } from '@/lib/apiError'
export async function POST(req) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  try {
    const { date, name } = await req.json()

    if (!date || !name) {
      return NextResponse.json({ error: '缺少日期或名稱' }, { status: 400 })
    }

    const { error } = await supabase.from('starting_pitcher').insert([
      { date, name }
    ])

    if (error) {
      return NextResponse.json({ error: friendlyError(error) }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err) }, { status: 500 })
  }
}
