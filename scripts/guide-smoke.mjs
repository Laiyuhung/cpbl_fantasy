// 部署後 smoke test：逐章確認使用教學頁在「正式站」可以開，未知章節是 404（#479 的防呆）。
// 只打 GET，不寫任何資料，也不需要登入。
//
//   node scripts/guide-smoke.mjs https://<正式站網址>
//   node scripts/guide-smoke.mjs http://127.0.0.1:8787      （本機 opennextjs-cloudflare preview）
//
// 結束代碼：全部符合預期 0；有任何一項不符 1；參數錯誤 2。
// 章節清單來自 src/lib/shared/guideSlugs.mjs（與 GUIDE_CHAPTERS 一致，由 tests/guide-deploy-safe.test.mjs 把關）。
import { GUIDE_SLUGS } from '../src/lib/shared/guideSlugs.mjs'

const base = (process.argv[2] || '').replace(/\/+$/, '')
if (!/^https?:\/\//.test(base)) {
  console.error('用法：node scripts/guide-smoke.mjs https://<正式站網址>')
  process.exit(2)
}

// 每項：路徑、預期狀態碼。章節頁要 200；目錄頁 200；未知章節與近似名稱（章節名稱加一個字）要 404。
const checks = [
  ['/guide', 200],
  ...GUIDE_SLUGS.map((s) => [`/guide/${s}`, 200]),
  ['/guide/this-chapter-does-not-exist', 404],
  [`/guide/${GUIDE_SLUGS[0]}x`, 404],
]

let failed = 0
for (const [path, expected] of checks) {
  let status = 'ERR'
  try {
    const res = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(30_000) })
    status = res.status
  } catch (e) {
    status = `ERR(${e?.cause?.code || e?.name || 'fetch'})`
  }
  const ok = status === expected
  if (!ok) failed++
  console.log(`${ok ? '✓' : '✗'} ${String(status).padEnd(4)} (預期 ${expected})  ${path}`)
}

console.log(failed === 0 ? `\n全部 ${checks.length} 項符合預期` : `\n${failed} 項不符（共 ${checks.length} 項）`)
process.exit(failed === 0 ? 0 : 1)
