import test from 'node:test'
import assert from 'node:assert/strict'
import { cronJobStatus, cronOverall } from '../src/lib/shared/cronHealth.js'

test('停用的排程不論紀錄都是 disabled', () => {
  assert.equal(cronJobStatus({ active: false, last_status: 'failed', last_success_at: null }), 'disabled')
})

test('最近一次執行失敗 → failing', () => {
  assert.equal(cronJobStatus({ active: true, last_status: 'failed', last_success_at: '2027-01-01T00:00:00Z' }), 'failing')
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
