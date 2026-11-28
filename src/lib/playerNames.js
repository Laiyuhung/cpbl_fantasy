// player_list.original_name（別名）：空白、或和 name 一樣，就存 NULL（資料庫也有同樣規則的觸發器，這裡是在送出前先整理好）。
export function cleanOriginalName(name, originalName) {
  const original = String(originalName ?? '').trim()
  if (!original || original === String(name ?? '').trim()) return null
  return original
}

// ── 英文姓（player_list.english_last_name）：頭像顯示「英文姓 + 球隊簡稱」用 ──
// 英文字母開頭，其後可含空白、連字號、句點、撇號，以及原住民族名常用的間隔點（· ・ •），例如 NAMOH · IYANG
const ENGLISH_LAST_NAME_RE = /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ .'’·・•-]*$/

/** 整理英文姓：去頭尾空白、連續空白縮成一個；空白就是 null。 */
export function cleanEnglishLastName(value) {
  const v = String(value ?? '').trim().replace(/\s+/g, ' ')
  return v || null
}

/** 驗證英文姓（傳入整理過的值）。沒問題回傳 null，有問題回傳錯誤訊息。空值（null）合法，代表沒填。 */
export function englishLastNameError(value) {
  if (value === null || value === undefined) return null
  if (value.length > 30) return '英文姓最多 30 個字'
  if (!ENGLISH_LAST_NAME_RE.test(value)) return '英文姓只能是英文字母（可含空白、連字號、句點、撇號、間隔點「·」），例如 Macuare、O\'Loughlin、De La Cruz、Namoh · Iyang'
  return null
}

const NAME_PARTICLES = new Set(['de', 'del', 'della', 'di', 'da', 'la', 'le', 'van', 'von', 'der', 'den', 'dos', 'das', 'st.', 'st', 'mc', 'mac'])
const NAME_SUFFIXES = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv'])

/**
 * 從外籍球員的別名（original_name，例如 "Angel Macuare"、"Marcelo Martinez, 魔神樂"）推測英文姓，只是「建議」，要不要用由人決定。
 * 取第一個全是英文字母的別名，去掉 Jr./III 這類後綴，取最後一個字；de / la / van 這類字首會一起帶上。
 * 沒有英文別名（本土球員）回傳 null。
 */
export function suggestEnglishLastName(originalName) {
  const parts = String(originalName ?? '').split(/[,，、;；]/).map((s) => s.trim()).filter(Boolean)
  const latin = parts.find((p) => /^[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ .'’-]*$/.test(p) && /\s/.test(p))
  if (!latin) return null
  const tokens = latin.split(/\s+/)
  while (tokens.length > 1 && NAME_SUFFIXES.has(tokens[tokens.length - 1].toLowerCase())) tokens.pop()
  if (tokens.length < 2) return null
  let start = tokens.length - 1
  while (start > 1 && NAME_PARTICLES.has(tokens[start - 1].toLowerCase())) start--
  const last = tokens.slice(start).join(' ').replace(/[.,]$/, '')
  return englishLastNameError(last) ? null : last
}

/**
 * 修改球員時算出要寫入的 name / original_name。
 * 改名時，如果原本沒有別名（＝別名和舊名稱相同）、這次也沒填別名，就把舊名稱留成別名，舊名稱才不會消失。
 * 傳入 undefined 的欄位代表「這次沒要改」，回傳的物件就不會包含它。
 */
export function resolvePlayerNames(current, { name, original_name }) {
  const out = {}
  const nextName = name !== undefined ? name : current.name
  let nextOriginal = original_name !== undefined ? original_name : current.original_name
  const renamed = name !== undefined && String(name).trim() !== String(current.name ?? '').trim()
  if (renamed && !current.original_name && !String(nextOriginal ?? '').trim()) nextOriginal = current.name
  if (name !== undefined) out.name = name
  if (name !== undefined || original_name !== undefined) out.original_name = cleanOriginalName(nextName, nextOriginal)
  return out
}
