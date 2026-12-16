// 輸入驗證小工具（不加套件）。在 withApi 裡使用，驗證失敗丟 ApiError(400, 統一訊息)。
//
//   const { league_id, manager_id } = parseQuery(request.url, {
//     league_id: { type: 'uuid', label: '聯盟編號' },
//     manager_id: { type: 'uuid', label: '玩家編號' },
//     time_window: { type: 'string', required: false, default: '2027 Season' },
//   })
//   const { trade_id, action } = parseBody(await request.json(), {
//     trade_id: { type: 'string', label: '交易編號' },
//     action: { type: 'enum', oneOf: ['accept', 'reject'], label: '動作' },
//   })
//
// 欄位規格：
//   type      'string'（預設）｜'uuid'｜'int'｜'date'（YYYY-MM-DD）｜'enum'（要有 oneOf）｜'array'
//   label     錯誤訊息裡的欄位名稱（預設用欄位名）
//   required  預設 true；false 時缺少回 default（沒有 default 就是 undefined）
//   min／max  int 的範圍；string 的最大長度（max）；array 的最大筆數（max）
//   missing／invalid  換掉預設的錯誤訊息（route 原本就有自己的中文訊息時沿用，例如「缺少必要欄位」）
//
// 錯誤訊息統一：缺少 → 「缺少{label}」；格式不對 → 「{label}格式不正確」。
//
// 聯盟編號在 query／body（不在網址路徑）時，交給 withApi 的 leagueId 選項先驗證再檢查成員：
//   withApi(handler, { access: 'leagueMember', leagueId: leagueIdFromBody() })
import { ApiError, readJsonBody } from '@/lib/server/handler'
import { isIsoDate } from '@/lib/shared/queryInput'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const isMissing = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '')

function coerce(value, spec) {
  const type = spec.type || 'string'
  switch (type) {
    case 'string': {
      if (typeof value !== 'string' && typeof value !== 'number') return { bad: true }
      const s = String(value).trim()
      return spec.max && s.length > spec.max ? { bad: true } : { value: s }
    }
    case 'uuid':
      return typeof value === 'string' && UUID_RE.test(value.trim()) ? { value: value.trim() } : { bad: true }
    case 'int': {
      const n = typeof value === 'number' ? value : (typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN)
      if (!Number.isSafeInteger(n)) return { bad: true }
      if (spec.min !== undefined && n < spec.min) return { bad: true }
      if (spec.max !== undefined && n > spec.max) return { bad: true }
      return { value: n }
    }
    case 'date':
      return typeof value === 'string' && isIsoDate(value.trim()) ? { value: value.trim() } : { bad: true }
    case 'enum':
      return (spec.oneOf || []).includes(value) ? { value } : { bad: true }
    case 'array':
      if (!Array.isArray(value)) return { bad: true }
      return spec.max && value.length > spec.max ? { bad: true } : { value }
    default:
      throw new Error(`validate: 不認得的型別 ${type}`)
  }
}

/** 依規格驗證一個物件，回傳整理後的值；錯誤丟 ApiError(400) */
export function parseObject(source, spec) {
  const src = source && typeof source === 'object' ? source : {}
  const out = {}
  for (const [key, rule] of Object.entries(spec)) {
    const label = rule.label || key
    const raw = src[key]
    if (isMissing(raw) && !(Array.isArray(raw))) {
      if (rule.required === false) { if ('default' in rule) out[key] = rule.default; continue }
      throw new ApiError(400, rule.missing || `缺少${label}`)
    }
    const r = coerce(raw, rule)
    if (r.bad) throw new ApiError(400, rule.invalid || `${label}格式不正確`)
    out[key] = r.value
  }
  return out
}

/** 驗證 JSON body（呼叫端先 await request.json()） */
export const parseBody = (body, spec) => parseObject(body, spec)

/** 驗證網址參數（可傳 request.url 或 URL） */
export function parseQuery(url, spec) {
  const params = new URL(url).searchParams
  return parseObject(Object.fromEntries(params.entries()), spec)
}

// ── withApi 的 leagueId 選項用：從 query／body 取聯盟編號，先驗證是 UUID（rule 可換訊息，例如 { missing: '缺少必要欄位' }）──
const leagueIdRule = (rule) => ({ type: 'uuid', label: '聯盟編號', ...rule })

export function leagueIdFromQuery(field = 'league_id', rule = {}) {
  return (request) => parseQuery(request.url, { [field]: leagueIdRule(rule) })[field]
}

/** body 只解析一次（readJsonBody），handler 之後照常 await request.json() */
export function leagueIdFromBody(field = 'league_id', rule = {}) {
  return async (request) => parseBody(await readJsonBody(request), { [field]: leagueIdRule(rule) })[field]
}
