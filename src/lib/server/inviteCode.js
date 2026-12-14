import 'server-only'
// 聯盟邀請碼：每天（台灣日期）自動換一組，不存資料庫。
//   碼 = HMAC-SHA256(伺服器密鑰, 'invite:<聯盟>:<台灣日期>') 取 10 個字元（去掉容易看錯的 0/O/1/I）。
//   所以同一天內同一個聯盟的碼固定（管理員隨時開都一樣），隔天 00:00（台灣）就換新的，舊碼失效。
//   「公開加入」（從公開聯盟頁進來）不需要邀請碼，見 /api/league/[leagueId]/join。
import crypto from 'crypto'
import { taiwanToday } from '@/lib/shared/tradeDeadline'
import { taiwanDayStart } from '@/lib/shared/taiwanDate'
import { getSessionSecret } from '@/lib/shared/session'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 32 個字元
const CODE_LENGTH = 10

// 金鑰與登入簽章共用同一套規則；沒有金鑰時直接丟錯，絕不使用空字串當金鑰（否則邀請碼可以被任何人算出來）
const secret = () => getSessionSecret()

export function inviteCodeFor(leagueId, date = taiwanToday()) {
  const digest = crypto.createHmac('sha256', secret()).update(`invite:${leagueId}:${date}`).digest()
  let out = ''
  for (let i = 0; i < CODE_LENGTH; i++) out += ALPHABET[digest[i] % ALPHABET.length]
  return out
}

/** 這個碼是今天這個聯盟的邀請碼嗎（不分大小寫、固定時間比對） */
export function isValidInviteCode(leagueId, code) {
  if (typeof code !== 'string' || code.length !== CODE_LENGTH) return false
  const expected = Buffer.from(inviteCodeFor(leagueId))
  const given = Buffer.from(code.toUpperCase())
  return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}

/** 今天的碼什麼時候失效：台灣明天 00:00（ISO 字串） */
export function inviteCodeExpiresAt(now = Date.now()) {
  const today = taiwanToday(now)
  return new Date(taiwanDayStart(today).getTime() + 24 * 3600 * 1000).toISOString()
}
