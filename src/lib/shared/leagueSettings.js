// league_settings 一列 → 乾淨的值（布林、數字、null）。資料庫存的是畫面上的英文選項：
//   'Yes'／'No'、'No limit'／'No maximum'／'6'，各處自己轉很容易不一致，統一在這裡。
// 只轉換「傳進來的列裡有的欄位」，沒有的欄位不會出現在結果裡（所以只 select 需要的欄位就好）。

/** 'Yes'／'yes'（前後空白、大小寫不拘）→ true，其餘（含 null、'No'）→ false */
export const isYes = (value) => String(value ?? '').trim().toLowerCase() === 'yes'

/** 數字上限：'No limit'／'No maximum'／空／非數字 → null（沒有上限）；數字或數字字串 → 整數（0 照實回傳） */
export function parseLimit(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : null
  const n = parseInt(String(value).trim(), 10)
  return Number.isNaN(n) ? null : n
}

const YES_NO_FIELDS = {
  make_league_publicly_viewable: 'isPublic',
  public_join_requires_approval: 'requiresJoinApproval',
  allow_injured_to_injury_slot: 'allowInjuredToInjurySlot',
  lock_eliminated_teams: 'lockEliminatedTeams',
}
const LIMIT_FIELDS = {
  foreigner_on_team_limit: 'foreignerOnTeamLimit',
  foreigner_active_limit: 'foreignerActiveLimit',
  max_acquisitions_per_week: 'maxAcquisitionsPerWeek',
}

/** 回傳 { isPublic, requiresJoinApproval, allowInjuredToInjurySlot, lockEliminatedTeams, foreignerOnTeamLimit, foreignerActiveLimit, maxAcquisitionsPerWeek }（只含 row 有的欄位） */
export function normalizeLeagueSettings(row) {
  const out = {}
  if (!row) return out
  for (const [col, key] of Object.entries(YES_NO_FIELDS)) if (col in row) out[key] = isYes(row[col])
  for (const [col, key] of Object.entries(LIMIT_FIELDS)) if (col in row) out[key] = parseLimit(row[col])
  return out
}
