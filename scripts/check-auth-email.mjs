// #178 正式站檢查：忘記密碼／重寄驗證信的「回應時間一致」與「每個 IP 寄信頻率限制」。
//
// 誰會收到信：
//   * 預設只用不存在的信箱（cpbl-check-亂數@example.invalid），網站找不到帳號就直接回中性訊息，不寄任何信。
//   * 加 --email 你的信箱 時，會對「忘記密碼」送 1 次這個信箱：如果它有註冊，這個信箱會收到 1 封重設密碼信
//     （舊密碼不會變，不理它就好；也會用掉這個帳號當天 5 封寄信額度中的 1 封）。只填你自己的信箱。
//   * 加 --rate-limit 時，會再用不存在的信箱一直送到被擋為止（最多 12 次），同樣不寄信。
//
// 副作用：每次請求都會在資料庫的登入／寄信頻率紀錄留一筆（以你的 IP 為準，1 小時後失效）。
//   同一個 IP 每小時最多 10 次（兩支 API 合計）；跑 --rate-limit 之後，這個 IP 會被鎖 1 小時，
//   這段時間從同一個網路（例如家裡的 Wi-Fi）按「忘記密碼」或「重寄驗證信」都會看到「操作太頻繁」。
//
// 用法：
//   node scripts/check-auth-email.mjs --base https://cpbl-fantasy.cpblfantasy.workers.dev
//   node scripts/check-auth-email.mjs --base https://… --email 你的信箱          另外量「帳號存在」的回應時間
//   node scripts/check-auth-email.mjs --base https://… --rate-limit              另外確認第 11 次會被擋
//   不給 --rate-limit 時總共最多送 9 次，不會觸發鎖定。

const args = process.argv.slice(2)
const argOf = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null }
const BASE = (argOf('--base') || '').replace(/\/+$/, '')
const REAL_EMAIL = argOf('--email')
const CHECK_RATE = args.includes('--rate-limit')
const ROUNDS = 4 // 每支 API 用不存在信箱量幾次

if (!/^https?:\/\//.test(BASE)) {
  console.error('請用 --base 指定網站網址，例如 --base https://cpbl-fantasy.cpblfantasy.workers.dev')
  process.exit(2)
}

const randomEmail = () => `cpbl-check-${Math.random().toString(36).slice(2, 10)}@example.invalid`
let sent = 0

async function post(path, email) {
  sent++
  const t0 = performance.now()
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  const body = await res.json().catch(() => ({}))
  return { status: res.status, ms: Math.round(performance.now() - t0), body }
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2) }
let problems = 0
const fail = (msg) => { problems++; console.log(`✗ ${msg}`) }
const ok = (msg) => console.log(`✓ ${msg}`)

console.log(`網站：${BASE}`)
console.log(REAL_EMAIL ? `會收到信的只有：${REAL_EMAIL}（最多 1 封重設密碼信，只在它有註冊時）` : '這次不會寄出任何信（只用不存在的信箱）')
console.log('')

// 1. 不存在的信箱：兩支 API 都要回中性訊息（200），不能透露沒有這個帳號
const timings = {}
const neutral = {}
for (const path of ['/api/forgot-password', '/api/resend-verification']) {
  const rows = []
  for (let i = 0; i < ROUNDS; i++) rows.push(await post(path, randomEmail()))
  const limited = rows.find((r) => r.status === 429)
  if (limited) { fail(`${path} 在第 ${rows.indexOf(limited) + 1} 次就回 429：這個 IP 一小時內已經送過太多次，請 1 小時後再跑`); process.exit(1) }
  const bad = rows.find((r) => r.status !== 200)
  if (bad) fail(`${path} 不存在的信箱回 ${bad.status}：${JSON.stringify(bad.body)}`)
  else ok(`${path} 不存在的信箱回中性訊息：「${rows[0].body.message}」`)
  timings[path] = rows.map((r) => r.ms)
  neutral[path] = JSON.stringify(rows[0].body)
  console.log(`  回應時間（毫秒）：${rows.map((r) => r.ms).join('、')}，中位數 ${median(rows.map((r) => r.ms))}`)
}

// 2. 帳號存在（選用）：回應內容要和不存在時一樣，時間不能明顯比較久（寄信在背景做）
if (REAL_EMAIL) {
  const r = await post('/api/forgot-password', REAL_EMAIL)
  const base = median(timings['/api/forgot-password'])
  if (r.status !== 200) fail(`/api/forgot-password 你的信箱回 ${r.status}：${JSON.stringify(r.body)}`)
  else if (JSON.stringify(r.body) !== neutral['/api/forgot-password']) fail(`/api/forgot-password 你的信箱回應內容和不存在時不同：${JSON.stringify(r.body)}`)
  else ok('/api/forgot-password 你的信箱回應內容和不存在時完全相同')
  console.log(`  回應時間：${r.ms} 毫秒（不存在信箱的中位數 ${base} 毫秒，差 ${r.ms - base} 毫秒）`)
  // 網路本身就會有幾十到一兩百毫秒的起伏；寄信若還在回應路徑上，通常會慢 500 毫秒以上
  if (r.ms - base > 500) fail('帳號存在時明顯比較慢，可能還在等資料庫更新或寄信（#178 想避免的情況），建議多跑幾次確認')
  else ok('帳號存在與不存在的回應時間沒有明顯差距')
}

// 3. 頻率限制（選用）：同一個 IP 一小時第 11 次要回 429
if (CHECK_RATE) {
  let blockedAt = null
  while (sent < 12) {
    const r = await post('/api/forgot-password', randomEmail())
    if (r.status === 429) { blockedAt = sent; break }
  }
  if (blockedAt === null) fail('送了 12 次都沒有被擋：每個 IP 每小時 10 次的寄信限制沒有作用')
  else if (blockedAt < 11) ok(`第 ${blockedAt} 次被擋（這個 IP 這一小時之前已經送過幾次，限制有作用）`)
  else ok(`第 ${blockedAt} 次回 429「操作太頻繁」：每個 IP 每小時 10 次的限制有作用；這個 IP 現在鎖 1 小時`)
}

console.log('')
console.log(`總共送出 ${sent} 次請求。${problems ? `有 ${problems} 項需要看一下。` : '全部符合。'}`)
process.exit(problems ? 1 : 0)
