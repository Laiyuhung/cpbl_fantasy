import 'server-only'
import supabaseAdmin from '@/lib/server/supabaseAdmin'

// 季初登錄（season_start_registration）與開季一軍（season_start_major）：資料表操作集中在這裡。
// 新增時資料庫 trigger（trg_auto_apply_reg / trg_auto_apply_major）會自動套用到各聯盟。
const TABLES = { registration: 'season_start_registration', major: 'season_start_major' }

export function listPlayerIds(kind) {
  return supabaseAdmin.from(TABLES[kind]).select('player_id')
}

export function findRegistration(playerId) {
  return supabaseAdmin.from(TABLES.registration).select('id').eq('player_id', playerId).maybeSingle()
}

export function insertPlayer(kind, playerId) {
  return supabaseAdmin.from(TABLES[kind]).insert([{ player_id: playerId }]).select()
}

export function deletePlayer(kind, playerId) {
  return supabaseAdmin.from(TABLES[kind]).delete().eq('player_id', playerId)
}
