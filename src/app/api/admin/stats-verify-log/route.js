import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'

import { requireSiteAdmin } from '@/lib/auth'
import { friendlyError } from '@/lib/apiError'
// GET: Fetch all verified players (or check a specific player)
export async function GET(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
    const { searchParams } = new URL(request.url)
    const playerId = searchParams.get('player_id')

    try {
        let query = supabase
            .from('stats_verify_log')
            .select('*')
            .order('verified_at', { ascending: false })

        if (playerId) {
            query = query.eq('player_id', playerId)
        }

        const { data, error } = await query
        if (error) throw error

        return NextResponse.json({ success: true, data: data || [] })
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
    }
}

// POST: Mark a player as verified
export async function POST(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
    try {
        const body = await request.json()
        const { player_id, player_name, verified_type, status, notes } = body

        if (!player_id || !player_name) {
            return NextResponse.json({ success: false, error: '缺少球員編號或球員姓名' }, { status: 400 })
        }

        const { data, error } = await supabase
            .from('stats_verify_log')
            .insert({
                player_id,
                player_name,
                verified_type: verified_type || 'batting',
                status: status || 'checked',
                notes: notes || null
            })
            .select()

        if (error) throw error

        return NextResponse.json({ success: true, data: data?.[0] })
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
    }
}

// DELETE: Remove a verification entry
export async function DELETE(request) {
  // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
  const { errorResponse: adminError } = await requireSiteAdmin()
  if (adminError) return adminError
    try {
        const body = await request.json()
        const { id } = body

        if (!id) {
            return NextResponse.json({ success: false, error: '缺少編號' }, { status: 400 })
        }

        const { error } = await supabase
            .from('stats_verify_log')
            .delete()
            .eq('id', id)

        if (error) throw error

        return NextResponse.json({ success: true })
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
    }
}
