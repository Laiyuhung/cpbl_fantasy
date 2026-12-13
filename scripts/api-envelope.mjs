// API 回應格式工具：掃描（或改寫）route 裡 NextResponse.json({...}) / Response.json({...}) 的物件字面量。
//   · 有 error 欄位、沒有 success → 補 success: false（錯誤回應一律 { success:false, error }）
//   · 沒有 error、沒有 success、狀態碼是 2xx（或沒寫）→ 補 success: true
//   · 狀態碼 >= 400 卻沒有 error 欄位，或狀態碼是動態值又沒有 error → 列入 review（要人工看）
// 用法：node scripts/api-envelope.mjs [--write] [目錄或檔案...]（預設 src/app/api）；沒有 --write 只列出要改的數量。
// 契約測試（tests/api-contract.test.mjs）用 scanSource() 確認專案裡不再有「錯誤回應缺 success:false」的地方。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 從 s[i]（必須是 { 或 ( ）開始找到配對的結尾索引，處理字串、樣板字串、註解
export function matchClose(s, i) {
  const open = s[i], close = open === '{' ? '}' : open === '(' ? ')' : ']'
  let depth = 0
  for (let k = i; k < s.length; k++) {
    const c = s[k]
    if (c === '/' && s[k + 1] === '/') { while (k < s.length && s[k] !== '\n') k++; continue }
    if (c === '/' && s[k + 1] === '*') { k = s.indexOf('*/', k + 2) + 1; continue }
    if (c === '"' || c === "'") { k++; while (s[k] !== c) { if (s[k] === '\\') k++; k++ } continue }
    if (c === '`') { k++; while (s[k] !== '`') { if (s[k] === '\\') k++; else if (s[k] === '$' && s[k + 1] === '{') { k = matchClose(s, k + 1); } k++ } continue }
    if (c === '{' || c === '(' || c === '[') depth++
    else if (c === '}' || c === ')' || c === ']') { depth--; if (depth === 0) return k }
  }
  return -1
}
// 物件字面量最上層的 key 名稱（含 '...spread'）
function topKeys(obj) {
  const keys = []; let depth = 0, k = 1, start = 1
  const flush = (end) => {
    const seg = obj.slice(start, end).trim()
    if (!seg) return
    if (seg.startsWith('...')) keys.push('...'); else { const m = seg.match(/^(?:\[[^\]]*\]|['"]?([\w$]+)['"]?)/); keys.push(m?.[1] ?? '?') }
  }
  for (; k < obj.length - 1; k++) {
    const c = obj[k]
    if (c === '/' && obj[k + 1] === '/') { while (k < obj.length && obj[k] !== '\n') k++; continue }
    if (c === '"' || c === "'") { k++; while (obj[k] !== c) { if (obj[k] === '\\') k++; k++ } continue }
    if (c === '`') { k++; while (obj[k] !== '`') { if (obj[k] === '\\') k++; else if (obj[k] === '$' && obj[k + 1] === '{') k = matchClose(obj, k + 1); k++ } continue }
    if (c === '{' || c === '(' || c === '[') depth++
    else if (c === '}' || c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) { flush(k); start = k + 1 }
  }
  flush(obj.length - 1)
  return keys
}

export function scanSource(s) {
  const edits = [], review = []
  const re = /\b(?:NextResponse|Response)\.json\(/g
  let m
  while ((m = re.exec(s))) {
    const open = m.index + m[0].length - 1
    const close = matchClose(s, open); if (close < 0) continue
    const argsText = s.slice(open + 1, close)
    let a = 0; while (/\s/.test(argsText[a])) a++
    if (argsText[a] !== '{') continue
    const objEnd = matchClose(argsText, a)
    const obj = argsText.slice(a, objEnd + 1)
    const rest = argsText.slice(objEnd + 1)
    const keys = topKeys(obj)
    const line = s.slice(0, m.index).split('\n').length
    if (keys.includes('success')) continue
    const stm = rest.match(/status\s*:\s*([^,}\s]+)/)
    const shorthand = /[{,]\s*status\s*[},]/.test(rest)
    const statusNum = stm && /^\d+$/.test(stm[1]) ? Number(stm[1]) : (stm || shorthand ? NaN : 200)
    const at = open + 1 + a + 1
    if (keys.includes('error')) { edits.push({ at, text: ' success: false,', kind: 'false', line }); continue }
    if (Number.isNaN(statusNum)) { review.push({ line, why: '動態狀態碼且沒有 error 欄位' }); continue }
    if (statusNum >= 400) { review.push({ line, why: `狀態 ${statusNum} 但沒有 error 欄位` }); continue }
    edits.push({ at, text: ' success: true,', kind: 'true', line })
  }
  return { edits, review }
}

export function applyEdits(s, edits) {
  return [...edits].sort((x, y) => y.at - x.at).reduce((acc, e) => acc.slice(0, e.at) + e.text + acc.slice(e.at), s)
}

export function walk(p, out = []) {
  const st = fs.statSync(p)
  if (st.isFile()) { if (p.endsWith('.js')) out.push(p); return out }
  for (const f of fs.readdirSync(p)) walk(path.join(p, f), out)
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = process.argv.includes('--write')
  const targets = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  let nFalse = 0, nTrue = 0, files = 0; const reviews = []
  for (const f of (targets.length ? targets : ['src/app/api']).flatMap((t) => walk(t))) {
    const s = fs.readFileSync(f, 'utf8')
    const { edits, review } = scanSource(s)
    review.forEach((r) => reviews.push(`${f}:${r.line} ${r.why}`))
    if (!edits.length) continue
    files++; nFalse += edits.filter((e) => e.kind === 'false').length; nTrue += edits.filter((e) => e.kind === 'true').length
    if (write) fs.writeFileSync(f, applyEdits(s, edits))
  }
  console.log(`${write ? '已改寫' : '需要改'}：${files} 個檔案，補 success:false ${nFalse} 處、補 success:true ${nTrue} 處；需人工檢查 ${reviews.length} 處`)
  reviews.forEach((r) => console.log('  review:', r))
}
