import { ApiError } from './apiError.js'
import { cleanOriginalName } from './playerNames.js'
import { getTaiwanDateString } from './taiwanDate.js'

// playerslist 的舊欄位名稱仍可輸入；寫入時一律轉為 player_list 的欄位。
export function playerInsertRow(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, '球員資料格式不正確')
  const rawName = body.name ?? body.Name
  const name = typeof rawName === 'string' ? rawName.trim() : ''
  const batterOrPitcher = body.batter_or_pitcher ?? body.B_or_P
  if (!name || !['batter', 'pitcher'].includes(batterOrPitcher)) throw new ApiError(400, '請提供球員姓名與類型')
  if (body.Available !== undefined && !['V', 'N'].includes(body.Available)) throw new ApiError(400, '球員可用狀態格式不正確')
  const available = body.available ?? (body.Available === undefined ? true : body.Available === 'V')
  if (typeof available !== 'boolean') throw new ApiError(400, '球員可用狀態格式不正確')
  const identity = body.identity || 'local'
  if (!['local', 'foreigner'].includes(identity)) throw new ApiError(400, '球員身分格式不正確')
  return {
    name,
    team: body.team ?? body.Team ?? null,
    original_name: cleanOriginalName(name, body.original_name ?? body['原名']),
    batter_or_pitcher: batterOrPitcher,
    identity,
    available,
    add_date: body.add_date || getTaiwanDateString(),
  }
}
