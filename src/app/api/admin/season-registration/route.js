import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import supabase from '@/lib/server/supabaseAdmin'
import { friendlyError } from '@/lib/shared/apiError'

// GET - 取得所有已登錄的 player_id
export async function GET(req) {
    try {
        const { userId, errorResponse } = await requireSiteAdmin()
        if (errorResponse) return errorResponse

        const { data, error } = await supabase
            .from('season_start_registration')
            .select('player_id')

        if (error) {
            return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
        }

        const playerIds = data.map(row => row.player_id)
        return NextResponse.json({ success: true, playerIds }, { status: 200 })
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
    }
}

// POST - 新增球員至季初登錄（觸發 trg_auto_apply_reg trigger）
export async function POST(req) {
    try {
        const { userId, errorResponse } = await requireSiteAdmin()
        if (errorResponse) return errorResponse

        const body = await req.json()
        const { player_id } = body

        if (!player_id) {
            return NextResponse.json({ success: false, error: '缺少球員編號' }, { status: 400 })
        }

        const { data, error } = await supabase
            .from('season_start_registration')
            .insert([{ player_id }])
            .select()

        if (error) {
            return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
        }

        return NextResponse.json({ success: true, registration: data[0] }, { status: 201 })
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
    }
}

// DELETE - 從季初登錄移除球員
export async function DELETE(req) {
    try {
        const { userId, errorResponse } = await requireSiteAdmin()
        if (errorResponse) return errorResponse

        const { searchParams } = new URL(req.url)
        const playerId = searchParams.get('player_id')

        if (!playerId) {
            return NextResponse.json({ success: false, error: '缺少球員編號' }, { status: 400 })
        }

        const { error } = await supabase
            .from('season_start_registration')
            .delete()
            .eq('player_id', playerId)

        if (error) {
            return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
        }

        return NextResponse.json({ success: true }, { status: 200 })
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
    }
}
