// 建立交易時的檢查（純函式，方便測試；資料由 API 查好後傳進來）
//   memberIds：這個聯盟所有成員的 manager_id
//   owners：Map<player_id, manager_id>，只含「這次交易涉及的球員」目前的持有人
// 回傳 null 代表通過；否則 { status, error }
export const MAX_TRADE_PLAYERS_PER_SIDE = 30
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validateTradeShape({ initiatorId, recipientId, initiatorIds, recipientIds }) {
  if (initiatorId === recipientId) return { status: 400, error: '不能和自己交易' }
  for (const ids of [initiatorIds, recipientIds]) {
    if (!ids.every((id) => typeof id === 'string' && UUID.test(id))) return { status: 400, error: '球員ID格式錯誤' }
    if (new Set(ids.map((id) => id.toLowerCase())).size !== ids.length) return { status: 400, error: '交易名單裡有重複的球員' }
    if (ids.length > MAX_TRADE_PLAYERS_PER_SIDE) return { status: 400, error: `單邊最多 ${MAX_TRADE_PLAYERS_PER_SIDE} 位球員` }
  }
  if (initiatorIds.length + recipientIds.length === 0) return { status: 400, error: '請至少選擇一位球員' }
  const mine = new Set(initiatorIds.map((id) => id.toLowerCase()))
  if (recipientIds.some((id) => mine.has(id.toLowerCase()))) return { status: 400, error: '同一位球員不能同時出現在雙方名單' }
  return null
}

export function validateTradeParties({ initiatorId, recipientId, initiatorIds, recipientIds, memberIds, owners }) {
  const members = new Set(memberIds)
  if (!members.has(initiatorId)) return { status: 403, error: '你不是這個聯盟的成員' }
  if (!members.has(recipientId)) return { status: 400, error: '交易對象不是這個聯盟的成員' }
  if (initiatorIds.some((id) => owners.get(String(id).toLowerCase()) !== initiatorId)) return { status: 400, error: '你的交易名單裡有不屬於你的球員' }
  if (recipientIds.some((id) => owners.get(String(id).toLowerCase()) !== recipientId)) return { status: 400, error: '對方的交易名單裡有不屬於對方的球員' }
  return null
}
