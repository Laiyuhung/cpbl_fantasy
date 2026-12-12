// 陣容格位的共用定義。
//
// NA 格：放「非一軍」球員（二軍、未註冊、註銷）。放在 NA 的球員不計入 Active 名單，
// 也不計入 Active 洋將上限，數據也不列入計分。
//
// 歷史包袱：聯盟設定 roster_positions 裡，這個格位的鍵原本叫 'Minor'，
// 但陣容資料（league_roster_positions.position）和資料庫函式一直都用 'NA'，
// 兩邊對不上曾造成 waiver 結算的 bug。現在統一叫 'NA'：
//   - 寫入時一律寫 'NA'
//   - 讀取時用下面的函式，舊資料的 'Minor' 會自動當成 'NA'

export const NA_SLOT = 'NA'
const LEGACY_NA_KEY = 'Minor'

export const NA_SLOT_MAX = 5
export const ROSTER_SLOT_MAX = 10
export const ACTIVE_ROSTER_MAX = 25

/** 給使用者看的說明文字 */
export const NA_SLOT_DESCRIPTION = 'NA 格只能放非一軍球員（二軍、未註冊、註銷）。放在 NA 的球員不佔 Active 名單名額，數據也不列入計分。'
export const NA_SLOT_SHORT_DESCRIPTION = '放非一軍球員，不佔 Active 名單'

/** 顯示順序：野手 → 投手 → 板凳 → NA */
export const ROSTER_POSITION_ORDER = ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util', 'SP', 'RP', 'P', 'BN', NA_SLOT]

export function isNaSlotKey(key) {
  return key === NA_SLOT || key === LEGACY_NA_KEY
}

/** 同上，但也接受帶編號的格位名稱（例如選秀頁的 'NA1'、舊的 'Minor 2'） */
export function isNaSlotLabel(label) {
  const base = String(label ?? '').replace(/\s*\d+$/, '')
  return base === NA_SLOT || base.includes(LEGACY_NA_KEY)
}

/** 把設定裡的舊鍵 'Minor' 換成 'NA'，並依 ROSTER_POSITION_ORDER 排序 */
export function normalizeRosterPositions(rosterPositions) {
  if (!rosterPositions || typeof rosterPositions !== 'object') return rosterPositions

  const merged = {}
  for (const [key, value] of Object.entries(rosterPositions)) {
    const normalizedKey = isNaSlotKey(key) ? NA_SLOT : key
    // 新舊鍵同時存在時以 'NA' 為準
    if (normalizedKey === NA_SLOT && key === LEGACY_NA_KEY && NA_SLOT in rosterPositions) continue
    merged[normalizedKey] = value
  }

  const ordered = {}
  for (const key of ROSTER_POSITION_ORDER) {
    if (key in merged) ordered[key] = merged[key]
  }
  for (const [key, value] of Object.entries(merged)) {
    if (!(key in ordered)) ordered[key] = value
  }
  return ordered
}

/** 這個聯盟有幾個 NA 格 */
export function getNaLimit(rosterPositions) {
  if (!rosterPositions) return 0
  const value = rosterPositions[NA_SLOT] ?? rosterPositions[LEGACY_NA_KEY]
  return parseInt(value, 10) || 0
}

/** Active 名單上限：所有格位加總，扣掉 NA 格 */
export function getActiveRosterLimit(rosterPositions) {
  if (!rosterPositions) return 0
  return Object.entries(rosterPositions)
    .filter(([key]) => !isNaSlotKey(key))
    .reduce((sum, [, count]) => sum + (parseInt(count, 10) || 0), 0)
}
