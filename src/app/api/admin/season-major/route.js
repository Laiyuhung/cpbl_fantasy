import { NextResponse } from 'next/server'
import { requireSiteAdmin } from '@/lib/server/auth'
import supabase from '@/lib/server/supabaseAdmin'
import { friendlyError } from '@/lib/shared/apiError'

// GET - 取得所有開季一軍的 player_id
export async function GET(req) {
    try {
        const { userId, errorResponse } = await requireSiteAdmin()
        if (errorResponse) return errorResponse

        const { data, error } = await supabase
            .from('season_start_major')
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

// POST - 新增球員至開季一軍（觸發 trg_auto_apply_major trigger）
// 必須先有季初登錄才能設定開季一軍
export async function POST(req) {
    try {
        const { userId, errorResponse } = await requireSiteAdmin()
        if (errorResponse) return errorResponse

        const body = await req.json()
        const { player_id } = body

        if (!player_id) {
            return NextResponse.json({ success: false, error: '缺少球員編號' }, { status: 400 })
        }

        // 檢查是否已季初登錄
        const { data: regData, error: regError } = await supabase
            .from('season_start_registration')
            .select('id')
            .eq('player_id', player_id)
            .maybeSingle()

        if (regError) {
            return NextResponse.json({ success: false, error: friendlyError(regError, undefined, true) }, { status: 500 })
        }

        if (!regData) {
            return NextResponse.json(
                { success: false, error: '該球員尚未季初登錄，無法設定開季一軍' },
                { status: 400 }
            )
        }

        const { data, error } = await supabase
            .from('season_start_major')
            .insert([{ player_id }])
            .select()

        if (error) {
            return NextResponse.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 })
        }

        return NextResponse.json({ success: true, major: data[0] }, { status: 201 })
    } catch (err) {
        return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
    }
}

// DELETE - 從開季一軍移除球員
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
            .from('season_start_major')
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
