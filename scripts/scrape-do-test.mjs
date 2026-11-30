// 測試：透過 Scrape.do 能不能順利取得中職官網的比賽資料，並比較「機房 IP（1 credit）」與「台灣家用 IP（10 credits）」。
//   node --no-warnings scripts/scrape-do-test.mjs                 預設：先測機房（2 種），都不行才測家用
//   node --no-warnings scripts/scrape-do-test.mjs --mode dc       只測機房 IP（最多 4 credits）
//   node --no-warnings scripts/scrape-do-test.mjs --mode resi     只測家用 IP（最多 20 credits）
//   node --no-warnings scripts/scrape-do-test.mjs --game A-308    換一場比賽測（預設春訓 #1）
// 需要 .env.local 有 SCRAPE_DO_TOKEN=（Scrape.do 後台複製的 API token）。腳本不會印出 token，也不會印出比賽內容。
// 每個測試方式：步驟 1 GET box 頁（有沒有被官網擋、有沒有拿到驗證 token）→ 通過才做步驟 2：同一個 sessionId POST /box/getlive 要資料。
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'

dotenv.config({ path: fileURLToPath(new URL('../.env.local', import.meta.url)), quiet: true })
const TOKEN = process.env.SCRAPE_DO_TOKEN
if (!TOKEN) { console.error('找不到 SCRAPE_DO_TOKEN：請在 .env.local 新增一行 SCRAPE_DO_TOKEN=你的token（Scrape.do 後台左下角「Your API Token」按複製）'); process.exit(1) }

const arg = (name, def) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : def)
const m = /^([A-Za-z])-(\d{1,4})$/.exec(arg('game', 'G-1'))
if (!m) { console.error('--game 格式例如 G-1、A-308、D-229'); process.exit(1) }
const mode = arg('mode', 'auto') // dc｜resi｜auto（先機房，不行再家用）
if (!['dc', 'resi', 'auto'].includes(mode)) { console.error('--mode 只能是 dc、resi、auto'); process.exit(1) }
const kindCode = m[1].toUpperCase(), gameNo = Number(m[2]), year = 2026
const ORIGIN = 'https://www.cpbl.com.tw'
const pageUrl = `${ORIGIN}/box?year=${year}&kindCode=${kindCode}&gameSno=${gameNo}`
let spent = 0, calls = 0, lastRemaining = null

async function viaScrapeDo(variant, session, { url, method = 'GET', body, headers, cookies }) {
  calls++
  const q = new URLSearchParams({ token: TOKEN, url, sessionId: String(session) })
  if (variant.super) q.set('super', 'true')
  if (variant.geo) q.set('geoCode', variant.geo)
  if (headers) q.set('customHeaders', 'True')
  if (cookies) q.set('setCookies', cookies)
  const res = await fetch(`https://api.scrape.do/?${q}`, { method, body, headers, signal: AbortSignal.timeout(90000) })
  const text = await res.text()
  const cost = Number(res.headers.get('scrape.do-request-cost')) || 0
  spent += cost
  lastRemaining = res.headers.get('scrape.do-remaining-credits') ?? lastRemaining
  return { res, text, status: res.status, cost, bytes: text.length }
}

async function runVariant(variant) {
  const session = Math.floor(Math.random() * 900000) + 1
  const out = { name: variant.name, step1: null, token: false, step2: null }
  console.log(`\n▶ ${variant.name}`)
  const s1 = await viaScrapeDo(variant, session, { url: pageUrl })
  const token = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(s1.text)?.[1]
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(s1.text)?.[1]?.trim()
  out.step1 = s1.status; out.token = !!token
  console.log(`   步驟 1 GET box 頁：HTTP ${s1.status}｜扣 ${s1.cost}｜${s1.bytes} 位元組｜標題：${title || '（沒有）'}｜拿到驗證 token：${token ? '是' : '否'}`)
  if (!token) { console.log(`   → 沒拿到 token。回應開頭：${s1.text.replace(/\s+/g, ' ').slice(0, 70)}`); return out }
  // Scrape.do 會替同一個 sessionId 自己保管官網發的 cookie，所以步驟 2 不用（也不能）再用 setCookies：
  // 它的 setCookies 參數不能跟 customHeaders 一起用，一起用會回 400（這是 2026-11-30 實測發現的）。
  const cookieHeader = s1.res.headers.get('scrape.do-cookies') // 只用來顯示「有沒有 cookie」
  const form = new URLSearchParams({ __RequestVerificationToken: token, GameSno: String(gameNo), KindCode: kindCode, Year: String(year), PrevOrNext: '', PresentStatus: '' }).toString()
  const s2 = await viaScrapeDo(variant, session, {
    url: `${ORIGIN}/box/getlive`, method: 'POST', body: form,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Referer: pageUrl, Origin: ORIGIN },
  })
  let success = null, logRows = 0
  try { const j = JSON.parse(s2.text); success = j.Success === true; logRows = JSON.parse(j.LiveLogJson || '[]').length } catch { /* 不是 JSON */ }
  out.step2 = success
  console.log(`   步驟 2 POST /box/getlive：HTTP ${s2.status}｜扣 ${s2.cost}｜${s2.bytes} 位元組｜官網回 Success：${success === null ? '（不是 JSON）' : success}${success ? `｜文字轉播 ${logRows} 筆` : ''}｜Scrape.do 有替這個 session 保管 cookie：${cookieHeader ? '是' : '否'}`)
  if (success === null) console.log('   回應開頭：' + s2.text.replace(/\s+/g, ' ').slice(0, 100))
  return out
}

const DC = [
  { name: '機房 IP（不指定地區）　　1 credit／請求', super: false, geo: null },
  { name: '機房 IP＋指定台灣 geoCode=tw　1 credit／請求', super: false, geo: 'tw' },
]
const RESI = [{ name: '台灣家用 IP（super＋geoCode=tw）　10 credits／請求', super: true, geo: 'tw' }]

console.log(`測試目標：${year} ${kindCode} #${gameNo}　模式：${mode === 'auto' ? '先機房、不行再家用' : mode === 'dc' ? '只測機房' : '只測家用'}`)
const results = []
if (mode !== 'resi') for (const v of DC) results.push(await runVariant(v))
const dcWorks = results.some((r) => r.step2 === true)
if (mode === 'resi' || (mode === 'auto' && !dcWorks)) for (const v of RESI) results.push(await runVariant(v))

console.log('\n══ 結論 ══')
for (const r of results) console.log(`${r.step2 === true ? '✅ 通' : r.token ? '⚠️ 頁面通、資料沒拿到' : '❌ 被擋'}　${r.name}（步驟 1：HTTP ${r.step1}${r.step2 === true ? '，步驟 2：成功' : ''}）`)
if (results.some((r) => r.step2 === true)) console.log('\n至少有一種方式能取得比賽資料。機房 IP 如果能通，額度是家用 IP 的 10 倍，優先用它。')
else console.log('\n沒有任何方式取得比賽資料。若全部是 404 NOT FOUND，代表官網連 Scrape.do 的 IP 也擋（見上方各方式的回應）。')
console.log(`共送出 ${calls} 個請求、約扣 ${spent} credits，帳戶剩餘 ${lastRemaining ?? '?'}。`)
