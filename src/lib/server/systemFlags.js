import 'server-only'
import supabaseAdmin from '@/lib/server/supabaseAdmin'

// system_settings 的布林開關：key 與「沒有這一列時的預設值」集中在這裡，不要在各檔再寫一次。
//   notifications：通知總開關，沒有這一列＝開（實際擋通知的是資料庫的 notify_one()／notify_push_tick()）
//   renew：續開聯盟，沒有這一列＝關
//   maintenance：維護模式，沒有這一列＝關（middleware 在 edge 執行，自己讀同一個 key）
//   disableCreateLeague：停用建立聯盟，沒有這一列＝不停用
//   forceDefaultPlayerPhoto：球員照片隱私，沒有這一列＝不強制
//   rating：玩家積分每日結算（issue #484），沒有這一列＝關（2027 賽季前不結算；啟用時由維護者在資料庫寫入 rating_enabled = true）
export const FLAGS = {
  notifications: { key: 'notifications_enabled', default: true },
  renew: { key: 'renew_enabled', default: false },
  maintenance: { key: 'under_maintenance', default: false },
  disableCreateLeague: { key: 'disable_create_league', default: false },
  forceDefaultPlayerPhoto: { key: 'force_default_player_photo', default: false },
  rating: { key: 'rating_enabled', default: false },
}

function flagOf(name) {
  const flag = FLAGS[name]
  if (!flag) throw new Error(`未知的系統開關：${name}`)
  return flag
}

// 值的解讀：預設為 true 的開關，只有明確寫 false 才算關；預設為 false 的開關，只有明確寫 true 才算開。
const interpret = (flag, row) => (flag.default ? row?.value_bool !== false : row?.value_bool === true)

/** 讀開關：回傳 { value, updatedAt, error }。讀取失敗時 value 是預設值、error 有內容（要「說實話」的呼叫端自己檢查 error）。 */
export async function readFlag(name, supabase = supabaseAdmin) {
  const flag = flagOf(name)
  const { data, error } = await supabase.from('system_settings').select('value_bool, updated_at').eq('key', flag.key).maybeSingle()
  if (error) return { value: flag.default, updatedAt: null, error }
  return { value: interpret(flag, data), updatedAt: data?.updated_at || null, error: null }
}

/** 只要布林：讀取失敗用預設值並記錄（給不該因為一個旗標讀不到就整個壞掉的地方，例如導覽列、首頁）。 */
export async function getFlag(name, supabase = supabaseAdmin) {
  const { value, error } = await readFlag(name, supabase)
  if (error) console.error(`[systemFlags] 讀取 ${name} 失敗，改用預設值 ${value}:`, error)
  return value
}

/** 寫開關，回傳 { error }。 */
export async function setFlag(name, value, supabase = supabaseAdmin) {
  const flag = flagOf(name)
  const { error } = await supabase
    .from('system_settings')
    .upsert({ key: flag.key, value_bool: Boolean(value), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  return { error }
}
