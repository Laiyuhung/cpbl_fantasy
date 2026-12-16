import test from 'node:test'
import assert from 'node:assert/strict'

const { runTransTick, monthsToFetch } = await import('../src/lib/server/domains/adminCpbl/cpblTransSync.js')

// 每月 1～2 日會連上個月一起抓：用時間預算 1ms 時，第二個月份不再開始
test('升降登錄：時間預算用完就不再開始下一個月份，已抓到的照常處理（#232）', async () => {
  const now = new Date('2026-12-01T04:00:00Z') // 台灣 12/1 → 要抓 11 月與 12 月
  assert.equal(monthsToFetch(now).length, 2)
  const fetched = []
  const tbl = (data) => ({ data, error: null })
  const from = () => {
    const b = new Proxy({}, { get: (_, k) => {
      if (k === 'then') return (r, j) => Promise.resolve(tbl([{ key: 'x' }])).then(r, j)
      if (k === 'maybeSingle') return async () => ({ data: null, error: null })
      if (k === 'insert') return async () => ({ error: null })
      return () => b
    } })
    return b
  }
  const rpc = async () => ({ data: {}, error: null }) // #117：本月用量改由資料庫函式加總
  const res = await runTransTick({ from, rpc }, { now, force: true, trigger: 'manual', budgetMs: 1, apply: false, fetchHtml: async (y, m) => { fetched.push(`${y}-${m}`); await new Promise((r) => setTimeout(r, 15)); return '<table></table>' } })
  assert.deepEqual(fetched, ['2026-11'])
  assert.match(res.message, /時間預算用完/)
})
