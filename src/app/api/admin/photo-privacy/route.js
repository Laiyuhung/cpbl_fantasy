import { NextResponse } from 'next/server'
import { getSessionUserId } from '@/lib/auth'
import supabase from '@/lib/supabaseServer'
import { readPhotoPrivacyConfig, writePhotoPrivacyConfig } from '@/lib/photoPrivacy'
import { friendlyError } from '@/lib/apiError'

async function isAdminRequest() {
  const userId = await getSessionUserId()
  if (!userId) return false

  const { data, error } = await supabase
    .from('admin')
    .select('manager_id')
    .eq('manager_id', userId)
    .single()

  return !error && Boolean(data)
}

export async function GET() {
  try {
    const config = await readPhotoPrivacyConfig()
    return NextResponse.json({
      success: true,
      forceDefaultPlayerPhoto: Boolean(config.forceDefaultPlayerPhoto),
    })
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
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
