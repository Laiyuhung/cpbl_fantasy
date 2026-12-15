import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAcquisitionLimit, formatWeekRange } from '../src/lib/shared/acquisitions.js'
import { getLeagueWeek } from '../src/lib/server/leagueSchedule.js'
import { getAcquisitionUsage } from '../src/lib/server/acquisitions.js'

// 假資料庫：league_schedule 兩週、schedule_week 沒資料、transactions 一份清單
function fake({ weeks, txs = [], txError = null }) {
  const NF = { code: 'PGRST116', message: 'no rows' }
  return {
    from(table) {
      const f = {}
      const q = { table, f }
      const chain = new Proxy({}, { get: (_, k) => {
        if (k === 'then') {
          if (table === 'transactions') return (res) => res(txError ? { data: null, error: txError } : { data: txs, error: null })
          if (table === 'schedule_week' || table === 'schedule_date') return (res) => res({ data: [], error: null })
          return undefined
        }
        if (['eq', 'lte', 'gte', 'in', 'order', 'limit', 'select'].includes(k)) return (...a) => { if (['eq', 'lte', 'gte', 'in'].includes(k)) (f[k] ||= []).push(a); return chain }
        if (k === 'single' || k === 'maybeSingle') return () => {
          if (table === 'schedule_week') return Promise.resolve({ data: null, error: null })
          let rows = weeks
          for (const [c, v] of f.eq || []) rows = rows.filter((r) => r[c] === v)
          for (const [c, v] of f.lte || []) rows = rows.filter((r) => r[c] <= v)
          for (const [c, v] of f.gte || []) rows = rows.filter((r) => r[c] >= v)
          return Promise.resolve(rows[0] ? { data: rows[0], error: null } : { data: null, error: NF })
        }
        return undefined
      } })
      return chain
    },
  }
}
const weeks = [
  { league_id: 'L', week_number: 1, week_start: '2027-04-01', week_end: '2027-04-07', week_type: 'normal' },
  { league_id: 'L', week_number: 2, week_start: '2027-04-08', week_end: '2027-04-14', week_type: 'normal' },
]

test('parseAcquisitionLimit：數字、No maximum、空值', () => {
  assert.equal(parseAcquisitionLimit('6'), 6)
  assert.equal(parseAcquisitionLimit(' 3 '), 3)
  assert.equal(parseAcquisitionLimit('No maximum'), Infinity)
  assert.equal(parseAcquisitionLimit(null), Infinity)
  assert.equal(parseAcquisitionLimit(undefined), Infinity)
  assert.equal(parseAcquisitionLimit(''), Infinity)
})

test('formatWeekRange', () => {
  assert.equal(formatWeekRange('2027-04-01', '2027-04-07'), '4/1 - 4/7')
  assert.equal(formatWeekRange(null, '2027-04-07'), '')
})

test('getLeagueWeek：季前、週內、休賽期', async () => {
  const db = fake({ weeks })
  const pre = await getLeagueWeek(db, 'L', '2027-03-20')
  assert.equal(pre.isPreSeason, true); assert.equal(pre.row, null)
  const w2 = await getLeagueWeek(db, 'L', '2027-04-10')
  assert.equal(w2.weekNumber, 2); assert.equal(w2.start, '2027-04-08'); assert.equal(w2.isPreSeason, false)
  const off = await getLeagueWeek(db, 'L', '2027-09-01')
  assert.equal(off.isOffSeason, true); assert.equal(off.weekNumber, null); assert.equal(off.error, null)
})

test('getAcquisitionUsage：季前無上限、休賽期 0、週內算次數', async () => {
  const txs = [{ manager_id: 'm1' }, { manager_id: 'm1' }, { manager_id: 'm2' }]
  const db = fake({ weeks, txs })
  const base = { leagueId: 'L', managerIds: ['m1', 'm2'], maxAcquisitionsPerWeek: '3' }
  const pre = await getAcquisitionUsage(db, { ...base, date: '2027-03-20' })
  assert.equal(pre.limit, Infinity); assert.equal(pre.range, 'Pre-season'); assert.equal(pre.usage.m1, 0)
  const off = await getAcquisitionUsage(db, { ...base, date: '2027-09-01' })
  assert.equal(off.limit, 0); assert.equal(off.range, 'Off-season')
  const w = await getAcquisitionUsage(db, { ...base, date: '2027-04-02' })
  assert.equal(w.limit, 3); assert.equal(w.usage.m1, 2); assert.equal(w.usage.m2, 1)
  assert.equal(w.remaining('m1'), 1); assert.equal(w.range, '4/1 - 4/7')
  const unl = await getAcquisitionUsage(db, { ...base, maxAcquisitionsPerWeek: 'No maximum', date: '2027-04-02' })
  assert.equal(unl.limit, Infinity); assert.equal(unl.remaining('m1'), Infinity)
})

test('getAcquisitionUsage：次數查詢失敗，預設當 0、strict 則丟出', async () => {
  const db = fake({ weeks, txError: new Error('boom') })
  const args = { leagueId: 'L', managerIds: ['m1'], maxAcquisitionsPerWeek: '3', date: '2027-04-02' }
  const quiet = await getAcquisitionUsage(db, args)
  assert.equal(quiet.usage.m1, 0)
  await assert.rejects(() => getAcquisitionUsage(db, { ...args, strict: true }), /boom/)
})
