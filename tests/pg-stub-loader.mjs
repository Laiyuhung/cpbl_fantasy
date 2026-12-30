// 測試用（#528）：把子行程裡的 `import('pg')` 換成假的模組，完全不連網路。
//   用法：node --import ./tests/pg-stub-loader.mjs scripts/rating-preseason-check.mjs，以環境變數 ZZ_PG_STUB 選擇行為：
//   missing  ：載入 pg 就失敗（等同沒有安裝；錯誤訊息故意含虛構路徑、連線字串與 token）
//   refuse   ：pg 載入成功，connect() 丟出 ECONNREFUSED（訊息、detail、stack 都塞虛構的敏感資料）
//   query    ：connect() 成功，第一個查詢就丟出 XX000
//   uncaught ：connect() 永遠不回應，並在計時器裡丟出未處理的例外（驗證入口有先裝好最外層防線）
// 預設是 missing：任何不需要資料庫的子行程都不可能真的連線（Codex 審查 #529 必修項的防線之一）。
import { register } from 'node:module'

const fakePg = `
const mode = process.env.ZZ_PG_STUB || 'missing'
const secret = 'postgresql://fakeuser:fakepass123@db.example.invalid:5432/postgres ZZ_FAKE_TOKEN_123 /Users/FAKE_USER_HOME/secret-project'
const fail = (code) => Object.assign(new Error('stub failure ' + secret), { code, detail: secret, hint: secret, stack: 'Error: stub\\n    at ' + secret })
if (mode === 'missing') throw fail('ERR_MODULE_NOT_FOUND')
class Client {
  constructor(cfg) { this.cfg = cfg }
  async connect() {
    if (mode === 'refuse') throw fail('ECONNREFUSED')
    if (mode === 'uncaught') { setTimeout(() => { throw fail('ECONNRESET') }, 0); return new Promise(() => {}) }
  }
  async query() { throw fail('XX000') }
  async end() {}
}
export default { Client }
`

const hook = `
export async function resolve(specifier, context, next) {
  if (specifier === 'pg' || specifier.startsWith('pg/')) return { url: ${JSON.stringify(`data:text/javascript,${encodeURIComponent(fakePg)}`)}, shortCircuit: true }
  return next(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(hook)}`)
