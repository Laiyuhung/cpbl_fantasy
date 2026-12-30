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
//   2. 用子行程實跑 npm run rating:preseason 的同一組 node 參數（.env.local 是資料夾、沒有連線設定、沒有 pg），
//      斷言 stderr 只有固定訊息，而且不含本機絕對路徑（MODULE_TYPELESS_PACKAGE_JSON 警告）。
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
  return { opts, out, err, calls, everything: () => [...out, ...err].join('\n') }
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
  assert.equal(await runPreseasonEntry(h.opts), 2)
  assert.deepEqual(h.err, ['無法讀取 .env.local：路徑是資料夾（EISDIR）\n'])
  assert.deepEqual(h.out, [])
  assert.equal(h.calls.importPg, 0)
  assert.equal(h.calls.run.length, 0)
  assertClean(h.everything())
})

test('入口：沒有連線設定 → 只印「請設定 SUPABASE_DB_URL」、結束碼 2，不載入 pg', async () => {
  const h = harness({ files: { '.env': `OTHER=${FAKE_TOKEN}\n` } })
  assert.equal(await runPreseasonEntry(h.opts), 2)
  assert.deepEqual(h.err, [`${MISSING_DB_URL_MESSAGE}\n`])
  assert.equal(h.calls.importPg, 0)
  assert.equal(h.calls.run.length, 0)
  assertClean(h.everything())
})

test('入口：沒有 pg → 只印固定提示、結束碼 2；連線字串（從 .env.local 讀到的）不出現在任何輸出', async () => {
  const h = harness({ files: { '.env.local': `SUPABASE_DB_URL=${FAKE_URL}\n` }, importPg: () => Promise.reject(polluted({ code: 'ERR_MODULE_NOT_FOUND' })) })
  assert.equal(await runPreseasonEntry(h.opts), 2)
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
    assert.equal(await runPreseasonEntry(h.opts), 1)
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

function runEntryProcess({ files = {}, dirs = [], env = {}, hidePg = false }) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'zz-preseason-'))
  try {
    for (const d of dirs) fs.mkdirSync(path.join(cwd, d))
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, f), text)
    const [bin, ...args] = SCRIPT.split(' ')
    assert.equal(bin, 'node')
    const scriptArg = args.pop()
    const nodeArgs = [...args, ...(hidePg ? ['--import', pathToFileURL(path.join(ROOT, 'tests/hide-pg-loader.mjs')).href] : []), path.join(ROOT, scriptArg)]
    const childEnv = { ...process.env, ...env }
    for (const k of ['SUPABASE_DB_URL', 'NODE_OPTIONS', 'NODE_TEST_CONTEXT']) if (!(k in env)) delete childEnv[k]
    const r = spawnSync(process.execPath, nodeArgs, { cwd, env: childEnv, encoding: 'utf8', timeout: 30_000 })
    return { ...r, cwd }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
}

const assertNoLocalPaths = (text, cwd) => {
  for (const p of [ROOT, ROOT.replace(/[\\/]+$/, ''), cwd, os.homedir()]) assert.ok(!text.includes(p), `stderr 不可含本機路徑 ${p}：${text}`)
  assert.doesNotMatch(text, /MODULE_TYPELESS_PACKAGE_JSON|Warning|ExperimentalWarning/)
}

test('子行程：.env.local 是資料夾 → stderr 只有一行固定訊息、結束碼 2', () => {
  const r = runEntryProcess({ dirs: ['.env.local'] })
  assert.equal(r.status, 2, r.stderr)
  assert.equal(r.stderr, '無法讀取 .env.local：路徑是資料夾（EISDIR）\n')
  assert.equal(r.stdout, '')
  assertNoLocalPaths(r.stderr, r.cwd)
})

test('子行程：沒有連線設定 → stderr 只有「請設定 SUPABASE_DB_URL」、結束碼 2', () => {
  const r = runEntryProcess({ files: { '.env': `OTHER=${FAKE_TOKEN}\n` } })
  assert.equal(r.status, 2, r.stderr)
  assert.equal(r.stderr, `${MISSING_DB_URL_MESSAGE}\n`)
  assert.equal(r.stdout, '')
  assertNoLocalPaths(r.stderr, r.cwd)
})

test('子行程：沒有 pg（import 錯誤含虛構路徑與 token）→ stderr 只有固定提示、結束碼 2；.env.local 與環境變數的連線字串都不出現', () => {
  for (const setup of [{ files: { '.env.local': `SUPABASE_DB_URL=${FAKE_URL}\n` } }, { env: { SUPABASE_DB_URL: FAKE_URL } }]) {
    const r = runEntryProcess({ ...setup, hidePg: true })
    assert.equal(r.status, 2, r.stderr)
    assert.equal(r.stderr, `${MISSING_PG_MESSAGE}\n`)
    assert.equal(r.stdout, '')
    assertClean(r.stdout + r.stderr, '子行程')
    assertNoLocalPaths(r.stderr, r.cwd)
  }
})
