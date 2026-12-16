import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { claimDailyEmailQuota, MAX_DAILY_EMAILS } from '../src/lib/server/emailRateLimit.js'

function fakeSupabase(rpcResult) {
  const calls = { rpc: [], update: [] }
  return {
    calls,
    rpc: async (name, args) => { calls.rpc.push({ name, args }); return rpcResult },
    from: (table) => ({
      update: (values) => ({
        eq: async (col, val) => { calls.update.push({ table, values, col, val }); return { error: null } },
      }),
    }),
  }
}

test('claimDailyEmailQuota：資料庫扣到額度才回傳 true', async () => {
  const ok = fakeSupabase({ data: 3, error: null })
  assert.equal(await claimDailyEmailQuota(ok, 'm1', 3), true)
  assert.deepEqual(ok.calls.rpc[0], { name: 'claim_daily_email_quota', args: { p_manager_id: 'm1', p_max: MAX_DAILY_EMAILS } })
  assert.equal(ok.calls.update.length, 0)

  const full = fakeSupabase({ data: null, error: null })
  assert.equal(await claimDailyEmailQuota(full, 'm1', 6), false)
  assert.equal(full.calls.update.length, 0)
})

test('claimDailyEmailQuota：migration 還沒跑（找不到函式）時退回先讀再寫，寄信不中斷', async () => {
  for (const code of ['PGRST202', '42883']) {
    const sb = fakeSupabase({ data: null, error: { code, message: 'missing' } })
    assert.equal(await claimDailyEmailQuota(sb, 'm2', 2), true)
    assert.equal(sb.calls.update.length, 1)
    assert.equal(sb.calls.update[0].values.verification_email_sent_count, 2)
    assert.equal(sb.calls.update[0].col, 'manager_id')
  }
})

test('claimDailyEmailQuota：其他錯誤往外丟，不寄信', async () => {
  const sb = fakeSupabase({ data: null, error: { code: '500', message: 'boom' } })
  await assert.rejects(() => claimDailyEmailQuota(sb, 'm3', 1))
  assert.equal(sb.calls.update.length, 0)
})

test('寄信的三支 API 都先原子地扣額度，不再自己寫回次數', () => {
  for (const f of ['forgot-password', 'resend-verification', 'register']) {
    const src = readFileSync(new URL(`../src/app/api/${f}/route.js`, import.meta.url), 'utf8')
    assert.match(src, /claimDailyEmailQuota\(/, f)
    assert.doesNotMatch(src, /verification_email_sent_count:\s*quota\.nextCount/, f)
  }
})

test('migration 20270156：函式只給 service_role，且有登記', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20270156_email_quota_claim.sql', import.meta.url), 'utf8')
  assert.match(sql, /security definer/i)
  assert.match(sql, /set search_path = public, pg_temp/)
  assert.match(sql, /revoke all on function public\.claim_daily_email_quota\(uuid, int\) from public, anon, authenticated/)
  assert.match(sql, /grant execute on function public\.claim_daily_email_quota\(uuid, int\) to service_role/)
  assert.match(sql, /values \('20270156_email_quota_claim'\)/)
})
