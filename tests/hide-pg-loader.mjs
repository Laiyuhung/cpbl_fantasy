// 測試用（#528）：讓子行程「找不到 pg」。用法：node --import ./tests/hide-pg-loader.mjs scripts/rating-preseason-check.mjs
// 丟出的錯誤故意塞了虛構的路徑與 token，驗證入口腳本不會把 import 的錯誤訊息轉述出去。
import { register } from 'node:module'

const hook = `
export async function resolve(specifier, context, next) {
  if (specifier === 'pg' || specifier.startsWith('pg/')) {
    const e = new Error("Cannot find package 'pg' imported from /Users/FAKE_USER_HOME/secret-project/x.mjs ZZ_FAKE_TOKEN_123")
    e.code = 'ERR_MODULE_NOT_FOUND'
    throw e
  }
  return next(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(hook)}`)
