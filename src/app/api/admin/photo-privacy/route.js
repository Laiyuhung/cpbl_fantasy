import { NextResponse } from 'next/server'
import { getSessionUserId, isSiteAdmin } from '@/lib/server/auth'
import supabase from '@/lib/server/supabaseAdmin'
import { readPhotoPrivacyConfig, writePhotoPrivacyConfig } from '@/lib/server/photoPrivacy'
import { friendlyError } from '@/lib/shared/apiError'

async function isAdminRequest() {
  const userId = await getSessionUserId()
  if (!userId) return false
  try { return await isSiteAdmin(userId, { fresh: true }) } catch { return false }
}

export async function GET() {
  try {
    const config = await readPhotoPrivacyConfig()
    return NextResponse.json({
      success: true,
      forceDefaultPlayerPhoto: Boolean(config.forceDefaultPlayerPhoto),
    })
  } catch (err) {
    // 這支 GET 不用登入：不能把資料庫的原始錯誤訊息回給任何人
    return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 })
  }
}

export async function PATCH(request) {
  try {
    const isAdmin = await isAdminRequest()
    if (!isAdmin) {
      return NextResponse.json({ success: false, error: '沒有權限或尚未登入' }, { status: 401 })
    }

    const body = await request.json()
    const forceDefaultPlayerPhoto = Boolean(body?.forceDefaultPlayerPhoto)
    const updated = await writePhotoPrivacyConfig({ forceDefaultPlayerPhoto })

    return NextResponse.json({
      success: true,
      forceDefaultPlayerPhoto: Boolean(updated.forceDefaultPlayerPhoto),
    })
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
  }
}
