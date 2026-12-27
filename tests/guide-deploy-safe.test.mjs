import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// #479：正式站是 Cloudflare Workers（OpenNext），沒有設 incremental cache（open-next.config.ts 是 defineCloudflareConfig()），
// 所以「建置時預先產生的動態路由頁」在 Worker 上讀不到。
//   · 動態路由寫 `dynamicParams = false`（不允許即時產生）→ 所有該路由的頁面變成 404（使用教學章節頁整個壞掉過）。
//   · 動態路由保留 generateStaticParams 又允許即時產生 → 不存在的參數會走預先產生的快取路徑，
//     notFound() 的畫面被當成可快取的 200（soft 404，還帶 s-maxage）。
// 這些測試把這兩種寫法擋下來，並固定「章節清單、路由層 404 規則」三者一致。
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const APP = join(ROOT, 'src/app')

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* files(p)
    else if (/\.(js|jsx|mjs)$/.test(name)) yield p
  }
}
const rel = (p) => p.slice(ROOT.length).replace(/\\/g, '/')
const stripLineComments = (line) => line.replace(/^\s*\/\/.*$/, '')

test('open-next.config.ts 目前沒有設 incremental cache（這份測試的前提；改了請一併檢討下面兩條規則）', () => {
  const cfg = readFileSync(join(ROOT, 'open-next.config.ts'), 'utf8')
  assert.match(cfg, /defineCloudflareConfig\(\s*\)/, '設了 incremental cache 之後，請檢討下面兩個測試是否還需要')
  assert.doesNotMatch(cfg, /incrementalCache/)
})

test('src/app 不得有 dynamicParams = false，也不得有沒說明理由的 generateStaticParams', () => {
  const hits = []
  for (const f of files(APP)) {
    const lines = readFileSync(f, 'utf8').split(/\r?\n/)
    lines.forEach((raw, i) => {
      const line = stripLineComments(raw)
      if (/dynamicParams\s*=\s*false/.test(line)) hits.push(`${rel(f)}:${i + 1} dynamicParams = false`)
      if (/generateStaticParams/.test(line) && !/deploy-safe:/.test(lines[i - 1] || '')) {
        hits.push(`${rel(f)}:${i + 1} generateStaticParams（前一行要有 // deploy-safe: 說明為什麼在 Worker 上沒問題）`)
      }
    })
  }
  assert.deepEqual(hits, [], '見 #479 與這個檔案開頭的說明')
})

test('教學章節頁 /guide/[slug]：不預先產生，未知章節交給 notFound()', () => {
  const src = readFileSync(join(APP, 'guide/[slug]/page.js'), 'utf8')
  const code = src.split(/\r?\n/).map(stripLineComments).join('\n')
  assert.doesNotMatch(code, /dynamicParams|generateStaticParams/)
  assert.match(code, /if \(!chapter\) notFound\(\)/)
})

test('GUIDE_SLUGS（next.config.mjs 用）與 GUIDE_CHAPTERS 的 slug 完全一致', async () => {
  const { GUIDE_SLUGS } = await import('../src/lib/shared/guideSlugs.mjs')
  const { GUIDE_CHAPTERS } = await import('../src/lib/shared/guideContent.js')
  assert.deepEqual([...GUIDE_SLUGS].sort(), GUIDE_CHAPTERS.map((c) => c.slug).sort(), '章節增減時，請同步 src/lib/shared/guideSlugs.mjs')
  assert.equal(new Set(GUIDE_SLUGS).size, GUIDE_SLUGS.length, 'slug 不可重複')
})

test('next.config.mjs 的 rewrite：已知章節放行、其他 /guide/<slug> 導向 /_not-found（真正的 404）', async () => {
  const { GUIDE_SLUGS } = await import('../src/lib/shared/guideSlugs.mjs')
  const config = (await import('../next.config.mjs')).default
  const rules = (await config.rewrites()).afterFiles
  assert.equal(rules.length, 1)
  const [rule] = rules
  assert.equal(rule.destination, '/_not-found')
  const m = /^\/guide\/:slug\((.+)\)$/.exec(rule.source)
  assert.ok(m, `source 格式不符：${rule.source}`)
  const re = new RegExp(`^${m[1]}$`)
  for (const s of GUIDE_SLUGS) assert.equal(re.test(s), false, `已知章節 ${s} 不該被導向 404`)
  for (const s of ['zzz', 'this-chapter-does-not-exist', `${GUIDE_SLUGS[0]}x`, `x${GUIDE_SLUGS[0]}`, GUIDE_SLUGS[0].toUpperCase(), '不存在']) {
    assert.equal(re.test(s), true, `${s} 應該被導向 404`)
  }
})

test('scripts/guide-smoke.mjs 只打 GET，並從 guideSlugs 取章節', () => {
  const src = readFileSync(join(ROOT, 'scripts/guide-smoke.mjs'), 'utf8')
  assert.doesNotMatch(src, /method:\s*['"](POST|PUT|PATCH|DELETE)/i)
  assert.match(src, /guideSlugs\.mjs/)
})
