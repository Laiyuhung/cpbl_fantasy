import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadEnvFiles, loadPg, runPreseasonEntry, ENV_FILES, MISSING_DB_URL_MESSAGE, MISSING_PG_MESSAGE } from '../scripts/lib/rating-preseason-entry.mjs'

// #528 第 2、3 項：啟用前檢查的入口（讀 .env 檔、載入 pg）以前只靠原始碼的正規式守門，
//   換個變數名稱（catch (loadErr) { console.error(..., loadErr) }）或印 reason.message 都驗不出來。
//   現在入口流程抽成 scripts/lib/rating-preseason-entry.mjs，這裡用「行為」驗證：
//   1. 注入假的檔案系統、假的 import，每一條錯誤路徑的輸出都逐字比對（只有固定訊息＋安全摘要）；
//   2. 用子行程實跑 npm run rating:preseason 的同一組 node 參數（.env.local／.env 是資料夾、沒有連線設定、只有小寫的連線設定、
//      沒有 pg、假的 pg 連線被拒或查詢失敗、未處理的例外），斷言 stderr 逐字相同、stdout 是空的，而且不含本機絕對路徑。
//      子行程一律掛 tests/pg-stub-loader.mjs（pg 換成假的模組），環境變數不分大小寫排除連線設定，所以不可能真的連到資料庫。
//   3. 執行入口流程時攔截直接寫到 process.stderr／console 的輸出，並以原始碼守門確認入口先裝好最外層防線（Codex 審查 #529）。
// 敏感資料全部是虛構的。

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const FAKE_URL = 'postgresql://fakeuser:fakepass123@db.example.invalid:5432/postgres'
const FAKE_TOKEN = 'ZZ_FAKE_TOKEN_123'
const FAKE_PATH = '/Users/FAKE_USER_HOME/secret-project/.env.local'
const SECRETS = ['fakeuser', 'fakepass123', 'db.example.invalid', 'postgresql://', FAKE_TOKEN, 'FAKE_USER_HOME', 'secret-project']
const assertClean = (text, label = '') => assert.deepEqual(SECRETS.filter((x) => String(text).includes(x)), [], `${label}輸出不可含敏感原文：${String(text).slice(0, 300)}`)
const polluted = (props = {}) => Object.assign(new Error(`EISDIR: illegal operation on a directory, read ${FAKE_PATH} ${FAKE_URL} ${FAKE_TOKEN}`), {
  path: FAKE_PATH,
  stack: `Error: x\n    at ${FAKE_PATH}:1:1`,
  cause: new Error(FAKE_URL),
  ...props,
})

/** 假的檔案系統：files 的值是字串（檔案內容）或 Error（讀取時丟出） */
const fakeFs = (files, { existsThrows } = {}) => ({
  exists: (f) => { if (existsThrows) throw existsThrows; return Object.hasOwn(files, f) },
  readText: (f) => { const v = files[f]; if (v instanceof Error) throw v; return v },
})

/** 收集輸出、記錄有沒有呼叫 import 與 run */
function harness({ files = {}, env = {}, importPg, run, argv = ['node', 'scripts/rating-preseason-check.mjs'], existsThrows } = {}) {
  const out = []
  const err = []
  const calls = { importPg: 0, run: [] }
  const opts = {
    env,
    argv,
    ...fakeFs(files, { existsThrows }),
    importPg: async () => { calls.importPg += 1; return importPg ? importPg() : { default: { Client: class {} } } },
    writeOut: (t) => out.push(t),
    writeErr: (t) => err.push(t),
    writeFile: () => { throw new Error('不該寫檔') },
    evalOptions: { seasonStart: '2027-03-01', epoch: '2026-01-01' },
    run: async (o) => { calls.run.push(o); return run ? run(o) : 0 },
  }
  /**
   * 執行入口流程，同時攔截「繞過注入函式、直接寫到 process.stderr 或 console」的輸出（Codex 審查 #529 建議 1）。
   * process.stdout 不攔：node --test 的子行程用 stdout 回報結果；直接寫 stdout 的情況由子行程測試（stdout 必須是空的）與原始碼守門把關。
   */
  const entry = async () => {
    const direct = []
    const origErr = process.stderr.write
    const origConsole = {}
    process.stderr.write = (chunk, ...rest) => { direct.push(String(chunk)); return typeof rest.at(-1) === 'function' ? (rest.at(-1)(), true) : true }
    for (const k of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir']) {
      origConsole[k] = console[k]
      console[k] = (...a) => { direct.push(a.map(String).join(' ')) }
    }
    try {
      return await runPreseasonEntry(opts)
    } finally {
      process.stderr.write = origErr
      Object.assign(console, origConsole)
      assert.deepEqual(direct, [], '入口流程不可繞過注入的 writeOut／writeErr 直接輸出')
    }
  }
  return { opts, out, err, calls, entry, everything: () => [...out, ...err].join('\n') }
}

// ───────── loadEnvFiles ─────────
test('loadEnvFiles：依序讀 .env.local、.env；已有的環境變數不覆蓋；支援 CRLF 與引號', () => {
  assert.deepEqual(ENV_FILES, ['.env.local', '.env'])
  const env = { KEEP: 'from-env' }
  const r = loadEnvFiles({
    ...fakeFs({ '.env.local': 'SUPABASE_DB_URL="x-local"\r\nKEEP=from-file\r\n# comment\r\nlower=ignored\r\n', '.env': "SUPABASE_DB_URL=x-env\nOTHER='q'\n" }),
    env,
  })
  assert.deepEqual(r, { ok: true })
  assert.deepEqual(env, { KEEP: 'from-env', SUPABASE_DB_URL: 'x-local', OTHER: 'q' })
})

test('loadEnvFiles：讀檔失敗只回「無法讀取 <固定檔名>：內建說明（代碼）」，不帶錯誤訊息、絕對路徑或檔案內容', () => {
  const cases = [
    [{ '.env.local': polluted({ code: 'EISDIR' }) }, undefined, '無法讀取 .env.local：路徑是資料夾（EISDIR）'],
    [{ '.env.local': polluted({ code: 'EACCES' }) }, undefined, '無法讀取 .env.local：沒有權限讀寫檔案（EACCES）'],
    [{ '.env.local': 'A=1', '.env': polluted({ code: undefined }) }, undefined, '無法讀取 .env：檔案操作失敗（未知錯誤）'],
    [{ '.env.local': polluted({ code: FAKE_TOKEN }) }, undefined, '無法讀取 .env.local：檔案操作失敗（未知錯誤）'],
    [{}, polluted({ code: 'EACCES' }), '無法讀取 .env.local：沒有權限讀寫檔案（EACCES）'],
  ]
  for (const [files, existsThrows, expected] of cases) {
    const r = loadEnvFiles({ ...fakeFs(files, { existsThrows }), env: {} })
    assert.deepEqual(r, { ok: false, message: expected })
    assertClean(r.message)
  }
})

// ───────── loadPg ─────────
test('loadPg：載入失敗（找不到套件、模組壞掉、沒有 Client）只回固定提示，不轉述 import 的錯誤', async () => {
  const failures = [
    () => Promise.reject(polluted({ code: 'ERR_MODULE_NOT_FOUND' })),
    () => { throw polluted({ code: 'ERR_MODULE_NOT_FOUND' }) },
    () => Promise.resolve({ default: {} }),
    () => Promise.resolve(null),
    () => Promise.reject(FAKE_URL),
  ]
  for (const importPg of failures) {
    const r = await loadPg(importPg)
    assert.deepEqual(r, { ok: false, message: MISSING_PG_MESSAGE })
  }
  assertClean(MISSING_PG_MESSAGE)
  class Client {}
  assert.equal((await loadPg(async () => ({ default: { Client } }))).pg.Client, Client)
  assert.equal((await loadPg(async () => ({ Client }))).pg.Client, Client, '沒有 default 匯出也可以')
})

// ───────── runPreseasonEntry：每條路徑的完整輸出 ─────────
test('入口：.env.local 讀不到 → 只印一行固定訊息、結束碼 2，不載入 pg、不連線', async () => {
  const h = harness({ files: { '.env.local': polluted({ code: 'EISDIR' }) }, env: { SUPABASE_DB_URL: FAKE_URL } })
  assert.equal(await h.entry(), 2)
  assert.deepEqual(h.err, ['無法讀取 .env.local：路徑是資料夾（EISDIR）\n'])
  assert.deepEqual(h.out, [])
  assert.equal(h.calls.importPg, 0)
  assert.equal(h.calls.run.length, 0)
  assertClean(h.everything())
})

test('入口：沒有連線設定 → 只印「請設定 SUPABASE_DB_URL」、結束碼 2，不載入 pg', async () => {
  const h = harness({ files: { '.env': `OTHER=${FAKE_TOKEN}\n` } })
  assert.equal(await h.entry(), 2)
  assert.deepEqual(h.err, [`${MISSING_DB_URL_MESSAGE}\n`])
  assert.equal(h.calls.importPg, 0)
  assert.equal(h.calls.run.length, 0)
  assertClean(h.everything())
})

test('入口：沒有 pg → 只印固定提示、結束碼 2；連線字串（從 .env.local 讀到的）不出現在任何輸出', async () => {
  const h = harness({ files: { '.env.local': `SUPABASE_DB_URL=${FAKE_URL}\n` }, importPg: () => Promise.reject(polluted({ code: 'ERR_MODULE_NOT_FOUND' })) })
  assert.equal(await h.entry(), 2)
  assert.deepEqual(h.err, [`${MISSING_PG_MESSAGE}\n`])
  assert.equal(h.calls.importPg, 1)
  assert.equal(h.calls.run.length, 0)
  assertClean(h.everything())
})

test('入口：一切就緒 → 交給 runPreseasonCheck；連線字串只在 createClient 閉包裡；--out 與結束碼照傳', async () => {
  const made = []
  class Client { constructor(cfg) { made.push(cfg) } }
  for (const [argv, outPath] of [[['node', 's.mjs'], null], [['node', 's.mjs', '--out', 'report.md'], 'report.md'], [['node', 's.mjs', '--out'], null]]) {
    const h = harness({ env: { SUPABASE_DB_URL: FAKE_URL }, importPg: async () => ({ default: { Client } }), argv, run: () => 1 })
    assert.equal(await h.entry(), 1)
    assert.equal(h.calls.run.length, 1)
    const o = h.calls.run[0]
    assert.equal(o.outPath, outPath)
    assert.deepEqual(o.evalOptions, h.opts.evalOptions)
    assertClean(JSON.stringify({ ...o, createClient: undefined }), '傳給 run 的參數（閉包以外）')
    o.createClient()
    assert.equal(made.at(-1).connectionString, FAKE_URL)
    assert.deepEqual(h.err, [])
  }
})

// ───────── 子行程：用 npm run rating:preseason 的同一組參數實跑入口腳本 ─────────
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const SCRIPT = pkg.scripts['rating:preseason']

test('package.json 有 rating:preseason 指令，帶 --no-warnings；文件只教這個指令', () => {
  assert.equal(SCRIPT, 'node --no-warnings scripts/rating-preseason-check.mjs')
  const docs = ['README.md', ...fs.readdirSync(path.join(ROOT, 'docs'), { recursive: true }).filter((f) => String(f).endsWith('.md')).map((f) => path.join('docs', String(f)))]
  const bare = docs.filter((f) => /node (?!--no-warnings)[^\n`]*scripts\/rating-preseason-check\.mjs/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')))
  assert.deepEqual(bare, [], '文件不要教直接 node 執行（會印出含絕對路徑的警告）')
  assert.match(fs.readFileSync(path.join(ROOT, 'docs/rating-monitoring.md'), 'utf8'), /npm run rating:preseason/)
})

/**
 * 子行程的環境變數：先「不分大小寫」排除繼承來的 SUPABASE_DB_URL、NODE_OPTIONS、NODE_TEST_CONTEXT，再加上測試明確指定的值。
 * Windows 的環境變數名稱不分大小寫，但 { ...process.env } 展開後是普通物件，只刪 'SUPABASE_DB_URL' 會漏掉
 * 'supabase_db_url'、'Supabase_Db_Url'，子行程仍讀得到，可能真的連到資料庫（Codex 審查 #529 必修）。
 */
const CHILD_ENV_EXCLUDED = ['SUPABASE_DB_URL', 'NODE_OPTIONS', 'NODE_TEST_CONTEXT']
function buildChildEnv(parentEnv, overrides = {}) {
  const excluded = new Set(CHILD_ENV_EXCLUDED)
  const out = Object.fromEntries(Object.entries(parentEnv).filter(([key]) => !excluded.has(key.toUpperCase())))
  return Object.assign(out, overrides)
}

test('子行程環境變數：不分大小寫排除連線設定與 Node 選項，只留下測試明確指定的值', () => {
  const parent = {
    PATH: '/usr/bin', Path: 'C:\\Windows',
    SUPABASE_DB_URL: FAKE_URL, supabase_db_url: FAKE_URL, Supabase_Db_Url: FAKE_URL, SUPABASE_db_URL: FAKE_URL,
    NODE_OPTIONS: '--require x', node_options: '--require x', Node_Test_Context: 'child', node_test_context: 'child',
  }
  const env = buildChildEnv(parent)
  assert.deepEqual(Object.keys(env).sort(), ['PATH', 'Path'])
  assertClean(JSON.stringify(env), '繼承的環境變數')
  // 測試明確指定的值才會出現
  assert.deepEqual(buildChildEnv(parent, { SUPABASE_DB_URL: 'x', ZZ_PG_STUB: 'refuse' }), { PATH: '/usr/bin', Path: 'C:\\Windows', SUPABASE_DB_URL: 'x', ZZ_PG_STUB: 'refuse' })
  // 不會改到傳進來的物件
  assert.equal(parent.supabase_db_url, FAKE_URL)
})

/**
 * 用 npm run rating:preseason 的同一組 node 參數在暫存資料夾實跑入口腳本。
 * 一律掛 tests/pg-stub-loader.mjs：pg 換成假的模組（預設「找不到 pg」），所以任何子行程都不可能真的連線。
 */
/**
 * extraArgs：接在腳本後面的參數；可以是函式 (cwd) => string[]，用來產生暫存資料夾裡的路徑（例如 --out）。
 * afterRun：子行程結束後、刪暫存資料夾之前呼叫 (cwd)，用來檢查有沒有寫出檔案（#531）。
 * prefix：暫存資料夾名稱的開頭（可以含空白，驗證路徑有空白時的行為）。
 */
function runEntryProcess({ files = {}, dirs = [], env = {}, parentEnv = process.env, pgStub = 'missing', extraArgs = [], afterRun, prefix = 'zz-preseason-' }) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  try {
    for (const d of dirs) fs.mkdirSync(path.join(cwd, d))
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, f), text)
    const [bin, ...args] = SCRIPT.split(' ')
    assert.equal(bin, 'node')
    const scriptArg = args.pop()
    const tail = typeof extraArgs === 'function' ? extraArgs(cwd) : extraArgs
    const nodeArgs = [...args, '--import', pathToFileURL(path.join(ROOT, 'tests/pg-stub-loader.mjs')).href, path.join(ROOT, scriptArg), ...tail]
    const childEnv = buildChildEnv(parentEnv, { ...env, ZZ_PG_STUB: pgStub })
    const r = spawnSync(process.execPath, nodeArgs, { cwd, env: childEnv, encoding: 'utf8', timeout: 30_000 })
    const result = { ...r, cwd }
    if (afterRun) afterRun(cwd, result)
    return result
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
}

const assertNoLocalPaths = (text, cwd) => {
  for (const p of [ROOT, ROOT.replace(/[\\/]+$/, ''), cwd, os.homedir()]) assert.ok(!text.includes(p), `stderr 不可含本機路徑 ${p}：${text}`)
  assert.doesNotMatch(text, /MODULE_TYPELESS_PACKAGE_JSON|Warning|ExperimentalWarning/)
}

/** 子行程的完整輸出：結束碼、stderr 逐字相同、stdout 是空的、不含敏感原文與本機路徑 */
function assertExactFailure(r, expectedStderr, label = '') {
  assert.equal(r.error, undefined, `${label}子行程沒有逾時或無法啟動`)
  assert.equal(r.status, 2, `${label}${r.stderr}`)
  assert.equal(r.stderr, expectedStderr, label)
  assert.equal(r.stdout, '', label)
  assertClean(r.stdout + r.stderr, `${label}子行程`)
  assertNoLocalPaths(r.stderr, r.cwd)
}

test('子行程：.env.local 是資料夾 → stderr 只有一行固定訊息、結束碼 2', () => {
  assertExactFailure(runEntryProcess({ dirs: ['.env.local'] }), '無法讀取 .env.local：路徑是資料夾（EISDIR）\n')
})

test('子行程：.env.local 正常、.env 是資料夾 → stderr 只有「無法讀取 .env」一行（第二個檔案的錯誤路徑也逐字比對）', () => {
  assertExactFailure(runEntryProcess({ files: { '.env.local': `OTHER=${FAKE_TOKEN}\n` }, dirs: ['.env'] }), '無法讀取 .env：路徑是資料夾（EISDIR）\n')
})

test('子行程：沒有連線設定 → stderr 只有「請設定 SUPABASE_DB_URL」、結束碼 2', () => {
  assertExactFailure(runEntryProcess({ files: { '.env': `OTHER=${FAKE_TOKEN}\n` } }), `${MISSING_DB_URL_MESSAGE}\n`)
})

test('子行程：父行程只有小寫或混合大小寫的 supabase_db_url（Windows 上與 SUPABASE_DB_URL 是同一個變數）→ 子行程看不到，只印「請設定 SUPABASE_DB_URL」', () => {
  for (const key of ['supabase_db_url', 'Supabase_Db_Url', 'SUPABASE_db_URL']) {
    const parentEnv = { ...buildChildEnv(process.env), [key]: FAKE_URL }
    assertExactFailure(runEntryProcess({ parentEnv, pgStub: 'refuse' }), `${MISSING_DB_URL_MESSAGE}\n`, `${key}：`)
  }
})

test('子行程：沒有 pg（import 錯誤含虛構路徑與 token）→ stderr 只有固定提示、結束碼 2；.env.local 與環境變數的連線字串都不出現', () => {
  for (const setup of [{ files: { '.env.local': `SUPABASE_DB_URL=${FAKE_URL}\n` } }, { env: { SUPABASE_DB_URL: FAKE_URL } }]) {
    assertExactFailure(runEntryProcess({ ...setup, pgStub: 'missing' }), `${MISSING_PG_MESSAGE}\n`)
  }
})

test('子行程：pg 載入成功（假的 Client）但連線被拒、或第一個查詢失敗 → stderr 只有安全摘要；連線字串不出現在任何輸出', () => {
  const cases = [
    ['refuse', '無法連線資料庫：連線被拒絕（ECONNREFUSED）\n'],
    ['query', '檢查中斷：資料庫內部錯誤（XX000）\n'],
  ]
  for (const [pgStub, expected] of cases) {
    assertExactFailure(runEntryProcess({ files: { '.env.local': `SUPABASE_DB_URL=${FAKE_URL}\n` }, pgStub }), expected, `${pgStub}：`)
    assertExactFailure(runEntryProcess({ env: { SUPABASE_DB_URL: FAKE_URL }, pgStub }), expected, `${pgStub}（環境變數）：`)
  }
})

test('子行程：帶 --out（含空白的暫存路徑，絕對與相對兩種寫法），連線被拒或第一個查詢失敗 → stderr 只有安全摘要、stdout 是空的、結束碼 2，而且沒有寫出報告檔（#531）', () => {
  const cases = [
    ['refuse', '無法連線資料庫：連線被拒絕（ECONNREFUSED）\n'],
    ['query', '檢查中斷：資料庫內部錯誤（XX000）\n'],
  ]
  const outDir = 'out dir'
  const outName = 'fake report.md'
  for (const [pgStub, expected] of cases) {
    for (const [style, outArg] of [['絕對路徑', (cwd) => path.join(cwd, outDir, outName)], ['相對路徑', () => path.join(outDir, outName)]]) {
      for (const setup of [{ files: { '.env.local': `SUPABASE_DB_URL=${FAKE_URL}\n` } }, { env: { SUPABASE_DB_URL: FAKE_URL } }]) {
        const label = `${pgStub}／${style}／${setup.files ? '.env.local' : '環境變數'}：`
        let written = null
        const r = runEntryProcess({
          ...setup,
          dirs: [outDir],
          pgStub,
          prefix: 'zz preseason out ',
          extraArgs: (cwd) => ['--out', outArg(cwd)],
          afterRun: (cwd) => { written = fs.readdirSync(path.join(cwd, outDir)) },
        })
        assert.ok(r.cwd.includes(' '), '暫存路徑含空白')
        assertExactFailure(r, expected, label)
        assert.deepEqual(written, [], `${label}沒有寫出報告檔`)
      }
    }
  }
})

test('子行程：連線途中發生未處理的例外 → 最外層防線只印「檢查失敗：安全摘要」、結束碼 2（入口必須先裝好 handler）', () => {
  assertExactFailure(runEntryProcess({ env: { SUPABASE_DB_URL: FAKE_URL }, pgStub: 'uncaught' }), '檢查失敗：連線被中斷（ECONNRESET）\n')
})

// ───────── 原始碼守門：入口不能繞過注入的輸出函式 ─────────
const stripComments = (src) => src.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')

test('原始碼守門：入口模組不直接碰 process 與 console；入口腳本只把 process.stdout／stderr 包成注入的輸出函式', () => {
  const lib = stripComments(fs.readFileSync(path.join(ROOT, 'scripts/lib/rating-preseason-entry.mjs'), 'utf8'))
  assert.doesNotMatch(lib, /\bprocess\b/, '入口模組不可直接讀寫 process（環境變數、輸出都由呼叫端注入）')
  assert.doesNotMatch(lib, /\bconsole\b/, '入口模組不可用 console')
  const entry = stripComments(fs.readFileSync(path.join(ROOT, 'scripts/rating-preseason-check.mjs'), 'utf8'))
  assert.doesNotMatch(entry, /\bconsole\b/, '入口腳本不可用 console')
  const writes = entry.match(/process\.std(out|err)\.write\([^)]*\)/g) || []
  assert.deepEqual([...new Set(writes)].sort(), ['process.stderr.write(text)', 'process.stdout.write(text)'], '只能把注入函式收到的 text 原樣寫出')
  assert.equal(entry.match(/process\.std(out|err)\.write\(/g).length, writes.length)
})

test('原始碼守門：入口腳本在呼叫 runPreseasonEntry 之前先 installSafeProcessHandlers(process, …)', () => {
  const entry = stripComments(fs.readFileSync(path.join(ROOT, 'scripts/rating-preseason-check.mjs'), 'utf8'))
  const install = entry.search(/^installSafeProcessHandlers\(process, /m)
  const run = entry.search(/await runPreseasonEntry\(/)
  assert.ok(install >= 0, '入口要在最上層呼叫 installSafeProcessHandlers(process, …)')
  assert.ok(run > install, '必須先裝最外層防線，再開始入口流程')
})
