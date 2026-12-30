import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { safeErrorSummary, formatSafeError, describeSafe, safeCode, KNOWN_SUMMARIES, GENERIC_SUMMARY, GENERIC_CONNECT_SUMMARY } from '../scripts/lib/rating-safe-error.mjs'
import { evaluateChecks, renderReport, exitCodeOf } from '../scripts/lib/rating-preseason-core.mjs'
import { collectFacts } from '../scripts/lib/rating-preseason-facts.mjs'
import { runPreseasonCheck, installSafeProcessHandlers } from '../scripts/lib/rating-preseason-run.mjs'

// #521（必修）：啟用前檢查的錯誤摘要不能洩漏敏感資訊。
//   以前只取錯誤訊息第一行、截斷到 200 字元，連線字串、密碼、短 SQL 仍會原樣進 queryErrors 與報告（stdout、stderr、--out 檔）。
//   現在只輸出「內建說明（固定格式的錯誤代碼）」。這個檔案用**完全虛構**的敏感資料驗證每一條輸出路徑。

// ───────── 虛構的敏感資料（不是任何真實帳號、密碼或金鑰）─────────
const FAKE_URL = 'postgresql://fakeuser:fakepass123@db.example.invalid:5432/postgres'
const FAKE_SQL = "select name, decrypted_secret from vault.decrypted_secrets where name = 'ZZ_FAKE_SQL_MARKER'"
const FAKE_TOKEN = 'ZZ_FAKE_TOKEN_123'
const FAKE_PASSWORD = 'hunter2-fake'
const FAKE_JWT = 'eyJFAKEHEADER.eyJFAKEPAYLOAD.FAKESIGNATURE'
const FAKE_PATH = '/Users/FAKE_USER_HOME/secret-project/report.md'
const SECRETS = ['fakeuser', 'fakepass123', 'db.example.invalid', FAKE_TOKEN, FAKE_PASSWORD, FAKE_JWT, 'eyJFAKE', 'FAKE_USER_HOME', 'ZZ_FAKE_SQL_MARKER', 'select name, decrypted_secret', 'postgresql://', 'postgres://']
const leaks = (text) => SECRETS.filter((x) => String(text).includes(x))
const assertClean = (text, label = '') => assert.deepEqual(leaks(text), [], `${label}輸出不可含敏感原文：${String(text).slice(0, 300)}`)

/** 每一種「錯誤物件」都塞滿敏感資料：message、detail、hint、query、where、stack、cause 全都有 */
const polluted = (props = {}, message = `connect failed: ${FAKE_URL} password=${FAKE_PASSWORD}`) => Object.assign(new Error(message), {
  detail: `Key (password)=(${FAKE_PASSWORD}) ${FAKE_URL}`,
  hint: `use token=${FAKE_TOKEN}`,
  query: FAKE_SQL,
  where: `PL/pgSQL function f() ${FAKE_SQL}`,
  internalQuery: FAKE_SQL,
  stack: `Error: x\n    at ${FAKE_PATH}:1:1\n    at ${FAKE_URL}`,
  cause: new Error(`${FAKE_JWT}`),
  ...props,
})

// ───────── safeErrorSummary：分類正確、摘要只來自內建清單 ─────────
test('SQLSTATE 與 Node 錯誤代碼都有可辨識的安全說明（權限不足、物件不存在、逾時、認證、連線…）', () => {
  const cases = [
    ['42501', '權限不足'], ['42P01', '資料表或檢視不存在'], ['42883', '函式不存在'], ['42703', '欄位不存在'], ['3F000', 'schema 不存在'],
    ['57014', '查詢逾時或被取消'], ['28P01', '認證失敗（帳號或密碼不正確）'], ['28000', '認證失敗'], ['25006', '唯讀交易中不允許寫入'],
    ['25P02', '交易已中止（前一個查詢失敗）'], ['08006', '連線失敗'], ['08001', '連線失敗'], ['53200', '資源不足'], ['53300', '連線數已滿'],
    ['42601', '語法或物件錯誤'], ['22P02', '資料格式錯誤'], ['XX000', '資料庫內部錯誤'], ['P0001', '資料庫函式錯誤'],
    ['ECONNREFUSED', '連線被拒絕'], ['ENOTFOUND', '找不到主機（網址或網路有問題）'], ['ETIMEDOUT', '連線逾時'], ['ECONNRESET', '連線被中斷'],
    ['DEPTH_ZERO_SELF_SIGNED_CERT', '憑證驗證失敗'], ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', '憑證驗證失敗'], ['ERR_TLS_CERT_ALTNAME_INVALID', '憑證驗證失敗'],
  ]
  for (const [code, summary] of cases) {
    const r = safeErrorSummary(Object.assign(new Error(FAKE_URL), { code }))
    assert.equal(r.code, code)
    assert.equal(r.summary, summary, code)
    assert.ok(KNOWN_SUMMARIES.has(r.summary), '摘要一定來自內建清單')
    assertClean(JSON.stringify(r), code)
  }
})

test('正常的權限不足錯誤（42501）仍有可辨識的安全說明；受 RLS 擋住時說得更具體', () => {
  assert.equal(formatSafeError(Object.assign(new Error('permission denied for table manager_ratings'), { code: '42501' })), '權限不足（42501）')
  assert.equal(formatSafeError(Object.assign(new Error('query would be affected by row-level security policy for table "manager_ratings"'), { code: '42501' })), '受列級安全（RLS）限制，無法讀取（42501）')
  assert.equal(formatSafeError(Object.assign(new Error('relation "public.manager_ratings" does not exist'), { code: '42P01' })), '資料表或檢視不存在（42P01）')
})

test('沒有代碼時，只用訊息「分類」（絕不輸出訊息）：逾時、連線中斷、認證、權限、不存在；其餘是通用說明', () => {
  const noCode = (message) => safeErrorSummary(new Error(message)).summary
  assert.equal(noCode(`Connection terminated unexpectedly ${FAKE_URL}`), '連線中斷')
  assert.equal(noCode(`timeout expired for ${FAKE_URL}`), '連線或查詢逾時')
  assert.equal(noCode(`password authentication failed for user "fakeuser" ${FAKE_PASSWORD}`), '認證失敗')
  assert.equal(noCode(`permission denied for table x ${FAKE_TOKEN}`), '權限不足')
  assert.equal(noCode(`function public.f() does not exist ${FAKE_SQL}`), '物件不存在')
  assert.equal(noCode(`invalid input: token=${FAKE_TOKEN} password=${FAKE_PASSWORD}`), GENERIC_SUMMARY)
  for (const m of [`${FAKE_URL}`, FAKE_SQL, `${FAKE_JWT}`]) assertClean(JSON.stringify(safeErrorSummary(new Error(m))), 'noCode')
})

test('代碼只接受白名單：已知的 SQLSTATE（完整代碼或已知類別）與 Node／TLS 代碼清單；其他字串（例如被塞進去的 token、密碼）不會被當成代碼輸出', () => {
  // #528：以前只看格式，任何 E 開頭 3～30 字的大寫字串、任何 5 碼大寫英數都會被當成代碼原樣輸出
  const shapedLikeCodes = ['EXAMPLE_SECRET_KEY_123', 'ESECRETTOKEN', 'E_ZZ_FAKE_TOKEN', 'ERR_ZZ_FAKE_SECRET', 'ERR_SOMETHING_NEW', 'ABCDE', 'ZZ999', 'SK123', '99ZZZ', 'AB000']
  for (const bad of [`password=${FAKE_PASSWORD}`, FAKE_TOKEN, FAKE_JWT, FAKE_URL, 'a long message with spaces', '', 'lower5', 'ABCDEFGH123456789012345678901234567890XYZ', null, undefined, 12345, {}, [], ...shapedLikeCodes, 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(safeCode(bad), null, String(bad))
    const r = safeErrorSummary(Object.assign(new Error('x'), { code: bad }))
    assert.equal(r.code, null)
    assertClean(JSON.stringify(r))
  }
  for (const bad of shapedLikeCodes) {
    assert.equal(formatSafeError(Object.assign(new Error('x'), { code: bad })), GENERIC_SUMMARY, `${bad} 不可出現在輸出`)
    assert.equal(describeSafe({ code: bad, summary: '權限不足' }), '權限不足', `${bad} 不可出現在報告`)
  }
  for (const good of ['42501', '3F000', 'XX000', 'P0001', '08006', '22P02', '53200', 'ECONNREFUSED', 'EPIPE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'DEPTH_ZERO_SELF_SIGNED_CERT']) assert.equal(safeCode(good), good)
  // 真實存在、但類別不在清單裡的 SQLSTATE 也不輸出代碼（說明改用通用說明）；要顯示就把類別加進 BY_CLASS
  assert.equal(safeCode('55P03'), null)
  assert.equal(formatSafeError(Object.assign(new Error('lock not available'), { code: '55P03' })), GENERIC_SUMMARY)
})

test('SQLSTATE 類別白名單固定是這 13 類（逐類用代表性代碼驗證）；其他 1283 種兩碼前綴一律不輸出代碼', () => {
  // 預期清單寫死在測試裡，不從被測模組動態讀取：類別被誤刪或誤加都會失敗（Codex 審查 #529 建議 3）
  const EXPECTED_CLASSES = {
    '08': '連線失敗', '22': '資料格式錯誤', '23': '資料約束錯誤', '25': '交易狀態錯誤', '28': '認證失敗', '40': '交易衝突（可重試）',
    '42': '語法或物件錯誤', '53': '資源不足', '54': '超出資料庫限制', '57': '操作被中止或資料庫無法使用', '58': '系統錯誤',
    XX: '資料庫內部錯誤', P0: '資料庫函式錯誤',
  }
  assert.equal(Object.keys(EXPECTED_CLASSES).length, 13)
  for (const [cls, summary] of Object.entries(EXPECTED_CLASSES)) {
    const code = `${cls}ZZZ` // 不在 BY_SQLSTATE 裡的代表性代碼，只能靠類別辨識
    assert.equal(safeCode(code), code, cls)
    assert.deepEqual(safeErrorSummary(Object.assign(new Error('x'), { code })), { code, summary }, cls)
    assert.equal(describeSafe({ code, summary }), `${summary}（${code}）`, cls)
  }
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const accepted = []
  for (const a of chars) for (const b of chars) if (safeCode(`${a}${b}ZZZ`)) accepted.push(`${a}${b}`)
  assert.deepEqual(accepted.sort(), Object.keys(EXPECTED_CLASSES).sort(), '只有這 13 類會被當成代碼')
})

test('白名單內的每個代碼都有內建說明（不會出現「有代碼但用通用說明」）', () => {
  const src = fs.readFileSync(new URL('../scripts/lib/rating-safe-error.mjs', import.meta.url), 'utf8')
  const block = (name) => src.slice(src.indexOf(`const ${name} = {`), src.indexOf('}', src.indexOf(`const ${name} = {`)))
  const keys = (name) => [...block(name).matchAll(/^\s+'?([0-9A-Z_]+)'?:/gm)].map((m) => m[1])
  const nodeCodes = keys('BY_NODE')
  const sqlCodes = keys('BY_SQLSTATE')
  assert.ok(nodeCodes.length >= 15 && sqlCodes.length >= 10)
  for (const code of [...nodeCodes, ...sqlCodes]) {
    assert.equal(safeCode(code), code, code)
    const { summary } = safeErrorSummary(Object.assign(new Error('x'), { code }))
    assert.notEqual(summary, GENERIC_SUMMARY, code)
    assert.ok(KNOWN_SUMMARIES.has(summary), code)
  }
})

test('未知錯誤用安全的通用說明：沒有 message、字串、數字、null、物件，或塞滿敏感資料的錯誤', () => {
  for (const e of [null, undefined, 'a plain string with ' + FAKE_PASSWORD, 42, {}, { message: FAKE_URL }, new Error(''), polluted({ code: undefined }, `weird ${FAKE_TOKEN}`)]) {
    const r = safeErrorSummary(e)
    assert.equal(r.summary, GENERIC_SUMMARY)
    assertClean(JSON.stringify(r))
    assertClean(formatSafeError(e))
  }
  assert.equal(safeErrorSummary(new Error('x'), { fallback: GENERIC_CONNECT_SUMMARY }).summary, GENERIC_CONNECT_SUMMARY)
})

test('塞滿敏感資料的錯誤物件（message、detail、hint、query、where、stack、cause）：任何代碼下都不輸出任何一項', () => {
  for (const code of ['42501', '42P01', '57014', '28P01', '08006', '53300', '25006', 'ECONNREFUSED', 'ENOTFOUND', 'XX000', undefined, 'not a code']) {
    const e = polluted({ code })
    const out = JSON.stringify([safeErrorSummary(e), formatSafeError(e), describeSafe(safeErrorSummary(e))])
    assertClean(out, `code=${code}：`)
  }
})

test('多行錯誤訊息：只用於分類，不輸出任何一行', () => {
  const e = Object.assign(new Error(`first line is harmless\nsecond line ${FAKE_URL}\nthird ${FAKE_SQL}\nfourth ${FAKE_TOKEN}`), { code: '28P01' })
  const out = formatSafeError(e)
  assert.equal(out, '認證失敗（帳號或密碼不正確）（28P01）')
  assert.ok(!out.includes('first line'))
  assertClean(out)
})

test('describeSafe 不信任傳進來的資料：不在內建清單的說明、不合格式的代碼、多出來的 message 欄位全部忽略', () => {
  assert.equal(describeSafe({ id: 'x', code: '42501', summary: '權限不足' }), '權限不足（42501）')
  assert.equal(describeSafe({ id: 'x', code: null, summary: '權限不足' }), '權限不足')
  const hostile = describeSafe({ id: 'x', code: FAKE_TOKEN, summary: `${FAKE_URL} ${FAKE_PASSWORD}`, message: FAKE_SQL })
  assert.equal(hostile, GENERIC_SUMMARY)
  assertClean(hostile)
  assert.equal(describeSafe(null), GENERIC_SUMMARY)
  assert.equal(describeSafe({ message: FAKE_URL }), GENERIC_SUMMARY, '舊格式（只有 message）也不輸出')
})

// ───────── collectFacts → evaluateChecks → renderReport 的整條路 ─────────
/** 假的資料庫：所有存在檢查成功（物件都不存在也無妨），指定的查詢丟出塞滿敏感資料的錯誤 */
function dbFailing(match, error) {
  return async (sql) => {
    if (/^(savepoint|release savepoint|rollback to savepoint) /.test(sql)) return []
    if (match.test(sql)) throw error
    if (/to_regclass|to_regprocedure/.test(sql)) return [{ e: true }]
    if (/^select to_char\(\(now\(\)/.test(sql)) return [{ today: '2026-12-29' }]
    return []
  }
}

test('短 SQL（長度小於 200 字元）、連線網址、token、密碼的錯誤：queryErrors、檢查結果與最終報告都不含原文', async () => {
  assert.ok(FAKE_SQL.length < 200, '測試的 SQL 確實是短 SQL（舊版只截斷 200 字元，擋不住）')
  const errors = [
    polluted({ code: '42501' }, `permission denied for table decrypted_secrets: ${FAKE_SQL}`),
    polluted({ code: '08006' }, `${FAKE_URL} terminated`),
    polluted({}, `invalid token=${FAKE_TOKEN} password=${FAKE_PASSWORD} jwt ${FAKE_JWT}`),
    polluted({ code: '28P01' }, `line1\nline2 ${FAKE_URL}\nline3 ${FAKE_SQL}`),
    polluted({ code: '57014' }, `canceling statement due to statement timeout ${FAKE_SQL}`),
  ]
  const targets = [/from vault\.secrets/, /from public\.cron_business_runs/, /from public\.manager_ratings/, /from cron\.job/, /from public\.test_league/]
  for (const [i, error] of errors.entries()) {
    for (const match of targets) {
      const q = dbFailing(match, error)
      const facts = await collectFacts(q)
      assertClean(JSON.stringify(facts), `case ${i} facts `)
      const checks = evaluateChecks(facts, { seasonStart: '2027-01-01', epoch: '2027-01-01' })
      assertClean(JSON.stringify(checks), `case ${i} checks `)
      const report = renderReport(checks, { today: facts.today })
      assertClean(report, `case ${i} report `)
      assert.equal(exitCodeOf(checks), 1, '查詢失敗仍是未通過（結束碼 1）')
    }
  }
})

test('queryErrors 只有 { id, code, summary }，沒有原始訊息；id 與代碼可定位問題；rollback 到 savepoint 後其他查詢照常', async () => {
  const q = dbFailing(/from vault\.secrets/, polluted({ code: '42501' }))
  const facts = await collectFacts(q)
  assert.equal(facts.queryErrors.length, 1)
  assert.deepEqual(Object.keys(facts.queryErrors[0]).sort(), ['code', 'id', 'summary'])
  assert.equal(facts.queryErrors[0].id, 'vault')
  assert.equal(facts.queryErrors[0].code, '42501')
  assert.equal(facts.queryErrors[0].summary, '權限不足')
  assert.equal(facts.today, '2026-12-29')
  const checks = evaluateChecks(facts, { seasonStart: '2027-01-01', epoch: '2027-01-01' })
  assert.match(checks.find((c) => c.id === 'queries').detail, /vault：權限不足（42501）/)
  assert.match(checks.find((c) => c.id === 'vault').detail, /無法確認（權限不足或查詢失敗：權限不足（42501））/)
})

test('舊格式的 queryErrors（只有 message、或 id 含敏感字元）餵給報告：完全忽略 message，id 不合格式換成 ?', () => {
  const facts = {
    today: '2026-12-29', exists: {}, migrations: [], tables: {}, historyColumns: [], rls: {}, publicGrants: 0,
    funcPriv: { applyReplay: {}, tick: {}, triggerFn: {} }, cron: null, triggerExists: true, ratingEnabled: null, testLeagueCount: 0,
    historyBeforeEpoch: 0, ratingsCount: 0, historyCount: 0, ratingsSum: 0, vault: {}, viewColumns: [], recentRuns: { n: 0, failed: 0, last: null },
    queryErrors: [
      { id: 'vault', message: `${FAKE_URL} ${FAKE_PASSWORD}` },
      { id: `evil ${FAKE_TOKEN}`, code: FAKE_TOKEN, summary: FAKE_SQL, message: FAKE_SQL },
    ],
  }
  const checks = evaluateChecks(facts, { seasonStart: '2027-01-01', epoch: '2027-01-01' })
  const report = renderReport(checks, { today: facts.today })
  assertClean(JSON.stringify(checks))
  assertClean(report)
  assert.match(report, new RegExp(GENERIC_SUMMARY.replace(/[()（）]/g, '\\$&')))
})

// ───────── 入口流程（runPreseasonCheck）：連線、交易設定、蒐集、寫報告檔、最外層 ─────────
function harness({ connectError = null, failOn = null, failWith = null, endError = null, writeFileError = null, exists = true } = {}) {
  const out = []
  const err = []
  const files = {}
  const calls = []
  const createClient = () => ({
    connect: async () => { calls.push('connect'); if (connectError) throw connectError },
    query: async (sql) => {
      calls.push(sql)
      if (failOn && failOn.test(sql)) throw failWith
      if (/to_regclass|to_regprocedure/.test(sql)) return { rows: [{ e: exists }] }
      if (/^select to_char\(\(now\(\)/.test(sql)) return { rows: [{ today: '2026-12-29' }] }
      return { rows: [] }
    },
    end: async () => { calls.push('end'); if (endError) throw endError },
  })
  const run = (outPath = null) => runPreseasonCheck({
    createClient, outPath,
    writeOut: (t) => out.push(t), writeErr: (t) => err.push(t),
    writeFile: (path, text) => { if (writeFileError) throw writeFileError; files[path] = text },
    evalOptions: { seasonStart: '2027-01-01', epoch: '2027-01-01' },
  })
  return { run, out, err, files, calls }
}
// 輸出的全部：stdout、stderr、報告檔（h.calls 是腳本「送出」的 SQL，不是輸出，不掃）
const everything = (h) => [...h.out, ...h.err, ...Object.values(h.files)].join('\n')

test('connect 失敗（錯誤訊息含連線網址、密碼、token）：結束碼 2，stderr 只有安全說明，沒有任何敏感原文，沒有報告', async () => {
  const h = harness({ connectError: polluted({ code: 'ECONNREFUSED' }) })
  assert.equal(await h.run(), 2)
  assert.equal(h.out.length, 0)
  assert.equal(h.err.join(''), '無法連線資料庫：連線被拒絕（ECONNREFUSED）\n')
  assertClean(everything(h))
  assert.ok(!h.calls.some((c) => /^(begin|select|set)/.test(c)), '連線失敗就不執行任何查詢')
})

test('connect 失敗（未知錯誤）：用通用的連線失敗說明，不輸出訊息', async () => {
  const h = harness({ connectError: new Error(`getaddrinfo failed for ${FAKE_URL} ${FAKE_TOKEN}`) })
  assert.equal(await h.run(), 2)
  assert.equal(h.err.join(''), `無法連線資料庫：${GENERIC_CONNECT_SUMMARY}\n`)
  assertClean(everything(h))
})

test('SESSION_SETUP 失敗（begin、statement_timeout、row_security 任一句）：結束碼 2，只輸出安全說明，仍然 rollback 與 end', async () => {
  for (const failOn of [/^begin read only/, /statement_timeout/, /row_security/]) {
    const h = harness({ failOn, failWith: polluted({ code: '25006' }, `cannot execute in a read-only transaction: ${FAKE_SQL} ${FAKE_URL}`) })
    assert.equal(await h.run(), 2, String(failOn))
    assert.equal(h.err.join(''), '檢查中斷：唯讀交易中不允許寫入（25006）\n')
    assert.equal(h.out.length, 0)
    assertClean(everything(h), `${failOn} `)
    assert.ok(h.calls.includes('rollback'), '失敗也 rollback')
    assert.equal(h.calls.at(-1), 'end', '失敗也關閉連線')
  }
})

test('collectFacts 中某個查詢失敗（訊息含 token、連線網址、短 SQL）：報告照樣完整輸出且不含敏感原文，結束碼 1', async () => {
  const h = harness({ failOn: /select to_char\(\(now\(\)/, failWith: polluted({}, `boom ${FAKE_TOKEN} ${FAKE_URL} ${FAKE_SQL}`) })
  assert.equal(await h.run(), 1)
  const report = h.out.join('')
  assert.match(report, /# 積分系統啟用前檢查/)
  assert.match(report, /queries|檢查用的查詢都成功執行/)
  assert.match(report, /today：查詢失敗（未知錯誤）/)
  assertClean(everything(h))
  assert.equal(h.err.length, 0)
})

test('--out 報告檔：內容不含敏感原文；寫檔失敗（訊息含檔案路徑）時 stderr 只有安全說明、沒有路徑，結束碼 2', async () => {
  const ok = harness({ failOn: /from public\.manager_ratings/, failWith: polluted({ code: '42501' }) })
  assert.equal(await ok.run('report.md'), 1)
  assert.deepEqual(Object.keys(ok.files), ['report.md'])
  assert.equal(ok.out.length, 0)
  assertClean(ok.files['report.md'], '報告檔 ')
  const bad = harness({ writeFileError: Object.assign(new Error(`EACCES: permission denied, open '${FAKE_PATH}'`), { code: 'EACCES', path: FAKE_PATH }) })
  assert.equal(await bad.run(FAKE_PATH), 2)
  assert.equal(bad.err.join(''), '無法寫入報告檔：沒有權限讀寫檔案（EACCES）\n')
  assertClean(everything(bad), '寫檔失敗 ')
  assert.ok(bad.calls.includes('rollback') && bad.calls.at(-1) === 'end')
})

test('rollback 或 end 本身失敗（訊息含敏感資料）：不輸出任何東西，不改變結束碼', async () => {
  const h = harness({ endError: polluted({ code: 'ECONNRESET' }) })
  assert.equal(await h.run(), 1, '沒有查到任何東西，物件都「存在」但資料為空，仍有未通過項目')
  assertClean(everything(h))
  const h2 = harness({ failOn: /^rollback$/, failWith: polluted({ code: '25P02' }) })
  const code = await h2.run()
  assert.ok(code === 0 || code === 1)
  assertClean(everything(h2))
})

test('最外層防線：未處理的例外與 rejection 只輸出安全說明並以結束碼 2 離開', () => {
  const handlers = {}
  const exits = []
  const errs = []
  installSafeProcessHandlers({ on: (name, fn) => { handlers[name] = fn }, exit: (c) => exits.push(c) }, (t) => errs.push(t))
  assert.deepEqual(Object.keys(handlers).sort(), ['uncaughtException', 'unhandledRejection'])
  handlers.uncaughtException(polluted({ code: '08006' }))
  handlers.unhandledRejection(polluted({}))
  assert.deepEqual(exits, [2, 2])
  assert.equal(errs[0], '檢查失敗：連線失敗（08006）\n')
  assert.equal(errs[1], `檢查失敗：${GENERIC_SUMMARY}\n`)
  assertClean(errs.join('\n'))
})

// ───────── 原始碼守門：輸出路徑不能再碰原始錯誤訊息 ─────────
test('原始碼守門：只有 rating-safe-error.mjs 可以讀 error.message／stack／detail／hint／query；其他檢查腳本不可以', () => {
  const strip = (src) => src.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const f of ['scripts/rating-preseason-check.mjs', 'scripts/lib/rating-preseason-entry.mjs', 'scripts/lib/rating-preseason-run.mjs', 'scripts/lib/rating-preseason-facts.mjs', 'scripts/lib/rating-preseason-core.mjs']) {
    const code = strip(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'))
    assert.doesNotMatch(code, /\b(e|ex|err|error|cause)\??\.(message|stack|detail|hint|where|query|internalQuery|cause)\b/, `${f} 不可輸出原始錯誤欄位`)
    assert.doesNotMatch(code, /console\.\w+\([^)]*(\berr\b|\be\b|\berror\b)[^)]*\)/, `${f} 不可直接印錯誤物件`)
    assert.doesNotMatch(code, /String\((e|err|error)\)/, `${f} 不可把錯誤轉成字串輸出`)
  }
  const safe = strip(fs.readFileSync(new URL('../scripts/lib/rating-safe-error.mjs', import.meta.url), 'utf8'))
  assert.match(safe, /err\?\.message/, '訊息只在安全摘要模組內用來分類')
  assert.doesNotMatch(safe, /summary:\s*text|summary:\s*err|summary:\s*e\b/, '摘要不可直接用訊息')
})
