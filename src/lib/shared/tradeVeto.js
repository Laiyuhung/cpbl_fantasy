// 交易否決的規則（純函式，伺服器的 vetoTrade 與測試共用）。
//   · 'No review'            沒有否決功能。
//   · 'League votes'         聯盟投票：每位非當事人的成員可投一票，排程在審核期結束時依票數門檻決定（資料庫 process_accepted_trades）。
//   · 'Commissioner reviews' 管理員審核：只有管理員（Commissioner，不含共同管理員）可否決；管理員一投就立即否決，
//                            沒投就在審核期結束時照常成立（#452，維護者 2026-12-28 決定）。
export const COMMISSIONER_ROLE = 'Commissioner'
export const VETO_ROLES_BY_RULE = { 'Commissioner reviews': [COMMISSIONER_ROLE] }

/**
 * 這個人可不可以否決這筆交易？
 * 回傳 { error: { status, message } }，或 { mode: 'vote' }（投一票，等排程結算）／{ mode: 'commissioner' }（立即否決）。
 */
export function vetoPlan({ reviewRule, role, userId, initiatorId, recipientId, votes }) {
  if (reviewRule === 'No review') return { error: { status: 400, message: '這個聯盟沒有開啟否決功能' } }
  // 交易的當事人（發起人與接收人）不能否決自己的交易
  if (userId === initiatorId || userId === recipientId) return { error: { status: 403, message: '交易的雙方不能否決自己的交易' } }
  const allowed = VETO_ROLES_BY_RULE[reviewRule]
  if (allowed && !allowed.includes(role)) return { error: { status: 403, message: '只有管理員可以否決交易' } }
  if ((votes || []).includes(userId)) return { error: { status: 400, message: '你已經投過票了' } }
  return { mode: reviewRule === 'Commissioner reviews' ? 'commissioner' : 'vote' }
}
