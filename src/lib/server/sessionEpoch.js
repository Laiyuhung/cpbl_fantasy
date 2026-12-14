import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'

/**
 * 這個帳號目前的 session 世代（managers.session_epoch；「登出其他所有裝置」會加 1）。
 * 簽發 session 時要放進簽章。資料庫還沒套用 20270133 migration（沒有這個欄位）時視為 0，
 * 其他錯誤丟出去：回 0 會簽出一個馬上被判無效的 session，使用者一登入就被登出。
 */
export async function sessionEpochOf(userId) {
  const { data, error } = await supabase.from('managers').select('session_epoch').eq('manager_id', userId).maybeSingle()
  if (error) {
    if (error.code === '42703' || /session_epoch/.test(error.message || '')) return 0
    throw error
  }
  return Number(data?.session_epoch) || 0
}
