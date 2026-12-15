import { NextResponse } from 'next/server'
import { getSessionUserId, isSiteAdminFresh } from '@/lib/server/auth'
import { getPhotoPrivacy, setPhotoPrivacy } from '@/lib/server/domains/adminContent'
import { friendlyError } from '@/lib/shared/apiError'

// 球員照片隱私：GET 不用登入（所有人的頁面都要知道要不要顯示照片）；PATCH 只有網站管理員。
export async function GET() {
  try {
    return NextResponse.json({ success: true, ...(await getPhotoPrivacy()) })
  } catch (err) {
    // 這支 GET 不用登入：不能把資料庫的原始錯誤訊息回給任何人
    return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 })
  }
}

export async function PATCH(request) {
  try {
    if (!(await isSiteAdminFresh(await getSessionUserId()))) {
      return NextResponse.json({ success: false, error: '沒有權限或尚未登入' }, { status: 401 })
    }
    const body = await request.json()
    return NextResponse.json({ success: true, ...(await setPhotoPrivacy(body?.forceDefaultPlayerPhoto)) })
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err, undefined, true) }, { status: 500 })
  }
}
