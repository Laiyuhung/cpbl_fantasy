import 'server-only'
import { ApiError } from '@/lib/shared/apiError'
import { readFlag, setFlag } from '@/lib/server/systemFlags'
import * as repo from './repo'

// 網站管理的系統設定：三個開關（通知／續開／維護）、季初登錄、開季一軍。
// 呼叫端（route）已經確認是網站管理員。

/** 讀開關：回傳 { value, updatedAt }；讀取失敗丟錯（管理員要看到真實原因）。 */
export async function getSwitch(name) {
  const { value, updatedAt, error } = await readFlag(name)
  if (error) throw error
  return { value, updatedAt }
}

export async function setSwitch(name, enabled) {
  if (typeof enabled !== 'boolean') throw new ApiError(400, 'enabled 必須是 true 或 false')
  const { error } = await setFlag(name, enabled)
  if (error) throw error
  return enabled
}

export async function listSeasonStartPlayers(kind) {
  const { data, error } = await repo.listPlayerIds(kind)
  if (error) throw error
  return data.map((row) => row.player_id)
}

export async function addSeasonStartPlayer(kind, playerId) {
  if (!playerId) throw new ApiError(400, '缺少球員編號')
  // 開季一軍必須先有季初登錄
  if (kind === 'major') {
    const { data: reg, error: regError } = await repo.findRegistration(playerId)
    if (regError) throw regError
    if (!reg) throw new ApiError(400, '該球員尚未季初登錄，無法設定開季一軍')
  }
  const { data, error } = await repo.insertPlayer(kind, playerId)
  if (error) throw error
  return data[0]
}

export async function removeSeasonStartPlayer(kind, playerId) {
  if (!playerId) throw new ApiError(400, '缺少球員編號')
  const { error } = await repo.deletePlayer(kind, playerId)
  if (error) throw error
}
