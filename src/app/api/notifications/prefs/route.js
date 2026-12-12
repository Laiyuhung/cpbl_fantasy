import { NextResponse } from 'next/server'
import supabase from '@/lib/server/supabaseAdmin'
import { getSessionUserId } from '@/lib/server/auth'
import { friendlyError } from '@/lib/shared/apiError'
import { createHash } from 'node:crypto'
import { deviceLabel } from '@/lib/server/deviceLabel'

// 通知偏好（只能改自己的）
//   GET → { prefs: { trade, waiver, move, league, draft, push_enabled, muted_league_ids }, leagues: [{ league_id, league_name }], devices: 訂閱裝置數,
//          device_list: [{ id, label, hash, created_at, last_ok_at }]（hash＝訂閱網址的雜湊，前端用來認出「這台」；不回傳網址與金鑰）, vapid_public_key, push_ready }
//   PUT { trade?, waiver?, move?, league?, draft?, push_enabled?, muted_league_ids? }
const DEFAULTS = { trade: true, waiver: true, move: true, league: true, draft: true, highlight: true, push_enabled: true, muted_league_ids: [] }
const BOOLS = ['trade', 'waiver', 'move', 'league', 'draft', 'highlight', 'push_enabled']

export async function GET() {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
  const [{ data: prefs, error }, { data: mem }, { data: subs }] = await Promise.all([
    supabase.from('notification_prefs').select('*').eq('manager_id', userId).maybeSingle(),
    supabase.from('league_members').select('league_id').eq('manager_id', userId),
    supabase.from('push_subscriptions').select('id, endpoint, user_agent, created_at, last_ok_at').eq('manager_id', userId).order('created_at', { ascending: true }),
  ])
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, '讀取設定失敗') }, { status: 500 })
  const lids = (mem || []).map((m) => m.league_id)
  let leagues = []
  if (lids.length) {
    const { data: ls } = await supabase.from('league_settings').select('league_id, league_name').in('league_id', lids)
    leagues = (ls || []).map((l) => ({ league_id: l.league_id, league_name: l.league_name || '聯盟' }))
  }
  return NextResponse.json({
    success: true,
    prefs: { ...DEFAULTS, ...(prefs || {}) },
    leagues,
    devices: (subs || []).length,
    device_list: (subs || []).map((s) => ({ id: s.id, label: deviceLabel(s.user_agent, s.endpoint), hash: createHash('sha256').update(s.endpoint).digest('hex').slice(0, 16), created_at: s.created_at, last_ok_at: s.last_ok_at })),
    vapid_public_key: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY || null,
    push_ready: !!(process.env.VAPID_PRIVATE_KEY && (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY)),
  })
}

export async function PUT(request) {
  const userId = await getSessionUserId()
  if (!userId) return NextResponse.json({ success: false, error: '請先登入' }, { status: 401 })
  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 }) }
  const patch = { manager_id: userId, updated_at: new Date().toISOString() }
  for (const k of BOOLS) if (body?.[k] !== undefined) { if (typeof body[k] !== 'boolean') return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 }); patch[k] = body[k] }
  if (body?.muted_league_ids !== undefined) {
    if (!Array.isArray(body.muted_league_ids) || body.muted_league_ids.some((x) => !/^[0-9a-f-]{36}$/i.test(String(x)))) return NextResponse.json({ success: false, error: '格式不正確' }, { status: 400 })
    patch.muted_league_ids = [...new Set(body.muted_league_ids)].slice(0, 100)
  }
  let { error } = await supabase.from('notification_prefs').upsert(patch, { onConflict: 'manager_id' })
  // 「選秀」「球員表現」開關的資料庫欄位（20270112／20270114 migration）還沒建好時，其他設定照常儲存，不要整個失敗
  for (const col of ['draft', 'highlight']) {
    if (error && col in patch && new RegExp(col, 'i').test(error.message || '')) {
      delete patch[col]
      if (Object.keys(patch).length <= 2) return NextResponse.json({ success: false, error: '這個通知還沒啟用（資料庫尚未更新）' }, { status: 503 })
      ;({ error } = await supabase.from('notification_prefs').upsert(patch, { onConflict: 'manager_id' }))
    }
  }
  if (error) return NextResponse.json({ success: false, error: friendlyError(error, '儲存失敗') }, { status: 500 })
  return NextResponse.json({ success: true })
}
