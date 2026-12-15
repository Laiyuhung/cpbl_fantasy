import { withApi, fail } from '@/lib/server/handler'
import { getSessionUserId } from '@/lib/server/auth'
import { getEnglishLastNames } from '@/lib/server/domains/player'

// 球員頭像用的英文姓對照：{ names: { player_id: 'MACUARE', ... } }，只列有填英文姓的球員（沒填的頭像會顯示中文姓名）。
// 頭像在二十幾個地方出現、資料來源各不相同，所以統一從這裡查，不用每支 API 都多帶一個欄位。
export const GET = withApi(async () => {
  if (!(await getSessionUserId())) return fail(401, '沒有權限或尚未登入')
  const names = await getEnglishLastNames()
  return Response.json({ success: true, names }, { headers: { 'Cache-Control': 'private, max-age=60' } })
}, { label: 'player-names' })
