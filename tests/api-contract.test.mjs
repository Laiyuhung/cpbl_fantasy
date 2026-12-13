import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { scanSource, walk } from '../scripts/api-envelope.mjs'

// API 回應格式契約（issue #13）：
//   · 錯誤回應（有 error 欄位）一律同時有 success: false
//   · 成功回應（2xx）一律有 success: true
//   · 狀態碼 >= 400 一定要有字串 error 欄位
//   · 不把資料庫原始錯誤碼放進回應（code: error.code／details）
// 已遷移完成的目錄放在 CLEAN_DIRS；之後新增的 route 也會被檢查。
const CLEAN_DIRS = [
  'src/app/api/admin',
  'src/app/api/league',
  'src/app/api/history',
]

for (const dir of CLEAN_DIRS) {
  test(`API 回應格式：${dir}`, () => {
    const problems = []
    for (const f of walk(dir)) {
      const s = fs.readFileSync(f, 'utf8')
      const { edits, review } = scanSource(s)
      edits.forEach((e) => problems.push(`${f}:${e.line} 缺 success:${e.kind}`))
      review.forEach((r) => problems.push(`${f}:${r.line} ${r.why}`))
      if (/code:\s*(?:\w+\.)?error\.code|details:\s*(?:\w+\.)?error/.test(s)) problems.push(`${f} 回傳資料庫原始錯誤碼／details`)
    }
    assert.deepEqual(problems, [])
  })
}
