import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'

import { requireSiteAdmin } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
export async function POST(req) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
  try {
    const body = await req.json()

    // New format: pre-parsed records with table specification
    if (body.records && Array.isArray(body.records)) {
      const { records, table } = body
      const targetTable = table || 'batting_stats'

      // Validate table name to prevent SQL injection
      const allowedTables = ['batting_stats', 'batting_stats_2025']
      if (!allowedTables.includes(targetTable)) {
        return NextResponse.json({ success: false, error: '無效的資料表名稱' }, { status: 400 })
      }

      // 這場比賽這一隊是否已經登錄過（登錄紀錄直接記在數據的 game_uuid／team 上；
      // 資料庫另有 (game_uuid, player_id) 唯一索引當最後防線）
      const tag = records.find((r) => r && r.game_uuid && r.team)
      if (tag && targetTable === 'batting_stats') {
        const { data: existed } = await supabase
          .from(targetTable)
          .select('id')
          .eq('game_uuid', tag.game_uuid)
          .eq('team', tag.team)
          .limit(1)
        if (existed && existed.length > 0) {
          return NextResponse.json({ success: false, error: '這場比賽這一隊的打擊數據已經登錄過了' }, { status: 409 })
        }
      }

      console.log(`🟡 Inserting ${records.length} batting records into ${targetTable}`)

      const { error } = await supabase.from(targetTable).insert(records)

      if (error) {
        console.error('❌ Supabase insert 錯誤:', error)
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 })
      }

      return NextResponse.json({ success: true, count: records.length })
    }

    // Legacy format not supported for this endpoint
    return NextResponse.json({ success: false, error: '請求格式錯誤，請使用 records 陣列' }, { status: 400 })
  } catch (err) {
    console.error('❌ API 例外錯誤:', err)
    return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 })
  }
}
