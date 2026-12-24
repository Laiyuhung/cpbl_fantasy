import test from 'node:test'
import assert from 'node:assert/strict'
import { cronJobStatus, cronOverall, criticalCronSnapshot, CRITICAL_CRON_NAMES } from '../src/lib/shared/cronHealth.js'

test('停用的排程不論紀錄都是 disabled', () => {
  assert.equal(cronJobStatus({ active: false, last_status: 'failed', last_success_at: null }), 'disabled')
})

test('最近一次執行失敗 → failing', () => {
  assert.equal(cronJobStatus({ active: true, last_status: 'failed', last_success_at: '2027-01-01T00:00:00Z' }), 'failing')
})

test('pg_cron 顯示成功，但 SQL 包裝函式回 ok:false → failing', () => {
  const job = { active: true, last_status: 'succeeded', last_success_at: '2027-01-01T00:00:00Z', business_last_ok: false }
  assert.equal(cronJobStatus(job), 'failing')
  assert.equal(cronOverall([job]), 'degraded')
})

test('SQL 包裝函式後來成功 → 恢復正常；停用仍優先顯示 disabled', () => {
  const job = { active: true, last_status: 'succeeded', last_success_at: '2027-01-02T00:00:00Z', business_last_ok: true }
  assert.equal(cronJobStatus(job), 'ok')
  assert.equal(cronJobStatus({ ...job, active: false, business_last_ok: false }), 'disabled')
})

test('失敗之後又成功了（最近一次是 succeeded）→ ok', () => {
  assert.equal(cronJobStatus({ active: true, last_status: 'succeeded', last_success_at: '2027-01-01T00:00:00Z' }), 'ok')
})

test('沒有任何成功紀錄 → stale', () => {
  assert.equal(cronJobStatus({ active: true, last_status: null, last_success_at: null }), 'stale')
})

test('整體：只有 failing 會是 degraded，stale 不會（避免監控誤報）', () => {
  const ok = { active: true, last_status: 'succeeded', last_success_at: 'x' }
  const stale = { active: true, last_status: null, last_success_at: null }
  const failing = { active: true, last_status: 'failed', last_success_at: 'x' }
  assert.equal(cronOverall([ok, stale]), 'ok')
  assert.equal(cronOverall([ok, failing]), 'degraded')
  assert.equal(cronOverall([]), 'ok')
})

test('公開快照列出每個關鍵排程的最後成功時間，缺少的排程明確標 missing', () => {
  const date = '2027-01-02T00:00:00Z'
  const snapshot = criticalCronSnapshot([{ jobname: 'cpbl-live-tick', active: true, last_status: 'succeeded', last_success_at: date }])
  assert.equal(snapshot.length, CRITICAL_CRON_NAMES.length)
  assert.deepEqual(snapshot[0], { jobname: 'cpbl-live-tick', status: 'ok', last_success_at: date })
  assert.deepEqual(snapshot.find((j) => j.jobname === 'matchup-rollover'), { jobname: 'matchup-rollover', status: 'missing', last_success_at: null })
  assert.equal(Object.hasOwn(snapshot[0], 'business_last_error'), false)
})

test('排程說明：關鍵排程都有說明，分組合法，沒登記的排程回 null', async () => {
  const { cronJobInfo, CRON_JOB_INFO, CRON_GROUPS } = await import('../src/lib/shared/cronJobInfo.js')
  const groups = new Set(CRON_GROUPS.map((g) => g.key))
  for (const name of CRITICAL_CRON_NAMES) assert.ok(cronJobInfo(name), `${name} 缺說明`)
  for (const [name, info] of Object.entries(CRON_JOB_INFO)) {
    assert.ok(groups.has(info.group), `${name} 的分組不存在`)
    for (const k of ['title', 'when', 'what', 'ifFails']) assert.ok(info[k], `${name} 缺 ${k}`)
  }
  assert.equal(cronJobInfo('no-such-job'), null)
  assert.equal(cronJobInfo('toString'), null)
})
