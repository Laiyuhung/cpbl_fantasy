import 'server-only'
// 診斷：「這台伺服器」去打中職官網 box 頁，逐步回報看到什麼，用來判斷官網是不是擋了這個來源（IP／機房／地區）。
//   跟 cpblLive.js 抓資料的流程一模一樣（先 GET 頁面拿 cookie 與 token，再 POST /box/getlive），但每一步都記錄：
//   狀態碼、轉址位置、發了哪些 cookie、幾個重要的回應標頭、頁面 <title> 與前 200 字、本機出口 IP、部署平台的機房資訊（舊的 Vercel 環境變數；Cloudflare Workers 上看 cf-ray 標頭）。
//   不會回傳比賽數據本身，只回報「通不通」。總共約 6～8 個請求，所以不要連續狂按。
// 不使用 '@/' 別名。
const ORIGIN = 'https://www.cpbl.com.tw'
const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const KEEP_HEADERS = ['server', 'via', 'x-cache', 'x-request-id', 'content-type', 'content-length', 'age', 'cache-control', 'location', 'x-served-by', 'cf-ray', 'x-vercel-id']

async function timed(fetchImpl, url, init = {}, ms = 6000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  const started = Date.now()
  try { const res = await fetchImpl(url, { ...init, signal: ctrl.signal, cache: 'no-store' }); return { res, ms: Date.now() - started } }
  catch (e) { return { error: String(e?.cause?.code || e?.cause?.message || e?.message || e), ms: Date.now() - started } }
  finally { clearTimeout(t) }
}

async function describe(r) {
  if (r.error) return { error: r.error, ms: r.ms }
  const res = r.res
  const headers = {}
  for (const k of KEEP_HEADERS) { const v = res.headers.get(k); if (v) headers[k] = v.slice(0, 120) }
  const setCookie = (res.headers.getSetCookie?.() || []).map((c) => c.split('=')[0])
  let body = ''
  try { body = await res.text() } catch { /* 沒有內容 */ }
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(body)?.[1]?.trim() || null
  return { status: res.status, ms: r.ms, headers, setCookie, bytes: body.length, title, snippet: body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200), _body: body, _res: res }
}
const pub = ({ _body, _res, ...rest }) => rest

/**
 * @param {{season?:number, kindCode?:string, gameNo?:number, fetchImpl?:typeof fetch, env?:object}} p
 */
export async function probeCpbl({ season = 2026, kindCode = 'G', gameNo = 1, fetchImpl = fetch, env = process.env } = {}) {
  const out = {
    probedAt: new Date().toISOString(),
    runtime: { vercelRegion: env.VERCEL_REGION || null, vercelEnv: env.VERCEL_ENV || null, node: typeof process !== 'undefined' ? process.version : null },
    game: `${season}-${kindCode}-${gameNo}`,
    steps: [],
  }

  // 出口 IP（官網看到的就是這個）
  const ip = await timed(fetchImpl, 'https://api.ipify.org?format=json', {}, 4000)
  try { out.egressIp = ip.res ? (await ip.res.json()).ip : null; if (ip.error) out.egressIpError = ip.error } catch { out.egressIp = null }

  // 1. 首頁
  const home = await describe(await timed(fetchImpl, `${ORIGIN}/`, { redirect: 'manual', headers: { 'User-Agent': UA_CHROME, 'Accept-Language': 'zh-TW,zh;q=0.9' } }))
  out.steps.push({ step: '首頁 GET /', ...pub(home) })

  // 2. box 頁（跟 cpblLive.js 一樣：手動處理轉址、累積 cookie）
  const pageUrl = `${ORIGIN}/box?year=${season}&kindCode=${kindCode}&gameSno=${gameNo}`
  const jar = new Map()
  let url = pageUrl, last = null
  for (let hop = 1; hop <= 4; hop++) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const r = await timed(fetchImpl, url, { redirect: 'manual', headers: { 'User-Agent': UA_CHROME, 'Accept-Language': 'zh-TW,zh;q=0.9', ...(cookie ? { Cookie: cookie } : {}) } })
    const d = await describe(r)
    out.steps.push({ step: `box 頁 第 ${hop} 次 GET`, url: url.replace(ORIGIN, ''), sentCookies: [...jar.keys()], ...pub(d) })
    last = d
    if (d.error) break
    for (const c of d._res.headers.getSetCookie?.() || []) { const kv = c.split(';')[0]; const eq = kv.indexOf('='); if (eq > 0) jar.set(kv.slice(0, eq), kv.slice(eq + 1)) }
    if (d.status >= 300 && d.status < 400) { url = new URL(d._res.headers.get('location') || url, url).toString(); continue }
    break
  }

  // 3. 拿 token、要資料
  const token = last?._body ? /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(last._body)?.[1] : null
  out.tokenFound = !!token
  if (token) {
    const body = new URLSearchParams({ __RequestVerificationToken: token, GameSno: String(gameNo), KindCode: kindCode, Year: String(season), PrevOrNext: '', PresentStatus: '' })
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const d = await describe(await timed(fetchImpl, `${ORIGIN}/box/getlive`, { method: 'POST', headers: { 'User-Agent': UA_CHROME, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Referer: pageUrl, Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) }, body }))
    let success = null
    try { success = JSON.parse(d._body || 'null')?.Success ?? null } catch { /* 不是 JSON */ }
    out.steps.push({ step: 'box/getlive POST', ...pub({ ...d, snippet: success === null ? d.snippet : '（JSON 回應，內容省略）' }), success })
    out.getliveSuccess = success === true
  }

  // 4. 另外只看「換成最陽春的 User-Agent」會不會不一樣（判斷是不是擋 UA）
  const plain = await describe(await timed(fetchImpl, pageUrl, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0' } }))
  out.steps.push({ step: 'box 頁（最陽春 UA，只看第 1 次）', ...pub(plain) })

  const final = out.steps.filter((s) => s.step.startsWith('box 頁 第')).at(-1)
  out.verdict = out.getliveSuccess
    ? '通：這個來源可以正常向官網取得比賽數據'
    : !final || final.error ? `不通：連線失敗（${final?.error || '無回應'}）`
    : final.status === 404 || final.status === 403 ? `不通：官網對這個來源回 ${final.status}（很可能是 IP／機房／地區被擋）`
    : final.status >= 300 && final.status < 400 ? '不通：一直被轉址（可能被限流轉回首頁）'
    : !out.tokenFound ? `不通：頁面回 ${final.status} 但裡面沒有驗證 token（頁面內容不是預期的 box 頁）`
    : '不通：拿到 token 但要資料失敗'
  return out
}
