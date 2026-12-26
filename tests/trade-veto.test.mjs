import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope } from './fake-postgrest.mjs'
import { vetoPlan } from '../src/lib/shared/tradeVeto.js'

// #452：「管理員審核」模式的交易否決——只有 Commissioner（不含 Co-Commissioner）可以否決，一否決就立即取消；
// 「聯盟投票」與「不審核」不變。
const db = installFakeDb()
after(() => db.restore())
const { vetoTrade } = await import('../src/lib/server/domains/trade/index.js')
const { commissionerVeto } = await import('../src/lib/server/domains/trade/repo.js')

const A = '00000000-0000-4000-8000-00000000000a' // 發起人
const B = '00000000-0000-4000-8000-00000000000b' // 接收人
const C = '00000000-0000-4000-8000-00000000000c' // Commissioner
const D = '00000000-0000-4000-8000-00000000000d' // Co-Commissioner
const E = '00000000-0000-4000-8000-00000000000e' // 一般成員
const L = '00000000-0000-4000-8000-0000000000aa'
const T = 'trade-1'
const plan = (over) => vetoPlan({ reviewRule: 'Commissioner reviews', role: 'Commissioner', userId: C, initiatorId: A, recipientId: B, votes: [], ...over })

test('vetoPlan：管理員審核 → 只有 Commissioner 可否決（立即否決）；Co-Commissioner、一般成員 403', () => {
  assert.deepEqual(plan({}), { mode: 'commissioner' })
  for (const role of ['Co-Commissioner', 'member', undefined]) assert.equal(plan({ role }).error.status, 403, String(role))
  assert.match(plan({ role: 'Co-Commissioner' }).error.message, /只有管理員/)
})

test('vetoPlan：聯盟投票 → 任何成員投一票（不分角色）；不審核 → 400', () => {
  for (const role of ['Commissioner', 'Co-Commissioner', 'member']) assert.deepEqual(plan({ reviewRule: 'League votes', role }), { mode: 'vote' }, role)
  assert.equal(plan({ reviewRule: 'No review' }).error.status, 400)
})

test('vetoPlan：交易當事人不能否決；已經投過不能再投', () => {
  for (const userId of [A, B]) {
    assert.equal(plan({ userId }).error.status, 403, '管理員審核')
    assert.equal(plan({ reviewRule: 'League votes', userId, role: 'member' }).error.status, 403, '聯盟投票')
  }
  assert.equal(plan({ votes: [C] }).error.status, 400)
  assert.equal(plan({ reviewRule: 'League votes', role: 'member', userId: E, votes: [E] }).error.status, 400)
})

// ── 條件式更新：只有還是 accepted 才改成 vetoed ──
function fakeClient(initial) {
  const row = { id: T, status: initial, veto_votes: [] }
  return {
    row,
    from: () => {
      let patch; const filters = []
      const q = {
        update(p) { patch = p; return q },
        eq(c, v) { filters.push([c, v]); return q },
        select() { return q },
        then(res, rej) {
          const hit = filters.every(([c, v]) => row[c] === v)
          if (hit) Object.assign(row, patch)
          return Promise.resolve({ data: hit ? [{ id: row.id }] : [], error: null }).then(res, rej)
        },
      }
      return q
    },
  }
}

test('commissionerVeto：accepted → vetoed 並記下票；其他狀態（已成立、已取消、已被否決）一律 false 且不改動', async () => {
  const ok = fakeClient('accepted')
  assert.equal(await commissionerVeto(T, C, [], { client: ok }), true)
  assert.equal(ok.row.status, 'vetoed')
  assert.deepEqual(ok.row.veto_votes, [C])
  for (const s of ['processed', 'vetoed', 'cancelled', 'pending', 'rejected', 'cancelled - ownership changed']) {
    const c = fakeClient(s)
    assert.equal(await commissionerVeto(T, C, [], { client: c }), false, s)
    assert.equal(c.row.status, s, `${s} 不能被改動`)
    assert.deepEqual(c.row.veto_votes, [], s)
  }
})

test('commissionerVeto：票不重複、保留原本的票；資料庫錯誤原樣丟出', async () => {
  const c = fakeClient('accepted')
  await commissionerVeto(T, C, [D, C], { client: c })
  assert.deepEqual(c.row.veto_votes, [D, C])
  const bad = { from: () => { const q = { update: () => q, eq: () => q, select: () => q, then: (r) => Promise.resolve({ data: null, error: new Error('db down') }).then(r) }; return q } }
  await assert.rejects(commissionerVeto(T, C, [], { client: bad }), /db down/)
})

// ── vetoTrade 整合（假 PostgREST）──
function setup({ review = 'Commissioner reviews', status = 'accepted', votes = [], snapshot = review, writeRows } = {}) {
  db.calls.length = 0
  db.writeRows = writeRows
  db.tables = {
    pending_trade: [{ id: T, league_id: L, status, veto_votes: votes, initiator_manager_id: A, recipient_manager_id: B, trade_review: snapshot }],
    league_settings: [{ league_id: L, trade_review: review, trade_end_date: 'No trade deadline' }],
    league_members: [{ league_id: L, manager_id: C, role: 'Commissioner' }, { league_id: L, manager_id: D, role: 'Co-Commissioner' }, { league_id: L, manager_id: E, role: 'member' }],
  }
}
const run = (userId) => requestScope(() => vetoTrade(userId, { tradeId: T }))
const patches = () => db.calls.filter((c) => c.table === 'pending_trade' && c.method === 'PATCH')

test('vetoTrade：管理員審核＋Commissioner → 立即把交易改成 vetoed（只改 accepted 的）', async () => {
  setup({ writeRows: { pending_trade: [{ id: T }] } })
  const out = await run(C)
  assert.equal(out.status, 'vetoed')
  const [p] = patches()
  assert.equal(p.body.status, 'vetoed')
  assert.deepEqual(p.body.veto_votes, [C])
  assert.ok(p.params.some(([k, v]) => k === 'status' && v === 'eq.accepted'), '必須帶 status = accepted 條件')
  assert.equal(db.calls.some((c) => c.table === 'trade_add_veto'), false, '不走投票 RPC')
})

test('vetoTrade：管理員審核＋Co-Commissioner／一般成員 → 403，什麼都不寫', async () => {
  for (const u of [D, E]) {
    setup()
    await assert.rejects(run(u), (e) => e.status === 403 && /只有管理員/.test(e.message), u)
    assert.equal(patches().length, 0)
    assert.equal(db.calls.some((c) => c.table === 'trade_add_veto'), false)
  }
})

test('vetoTrade：交易已被處理（update 沒改到列）→ 409', async () => {
  setup({ writeRows: { pending_trade: [] } })
  await assert.rejects(run(C), (e) => e.status === 409)
})

test('vetoTrade：不是 accepted 的交易（已成立、已否決…）→ 400，不寫入', async () => {
  for (const status of ['processed', 'vetoed', 'pending']) {
    setup({ status })
    await assert.rejects(run(C), (e) => e.status === 400, status)
    assert.equal(patches().length, 0)
  }
})

test('vetoTrade：聯盟投票的行為不變——走投票 RPC，不會立即否決，一般成員也能投', async () => {
  setup({ review: 'League votes' })
  db.rpc.trade_add_veto = async () => [E]
  const out = await run(E)
  assert.deepEqual(out, { veto_votes: [E] })
  assert.equal(db.calls.some((c) => c.table === 'trade_add_veto'), true)
  assert.equal(patches().length, 0, '聯盟投票不直接改狀態')
  delete db.rpc.trade_add_veto
})

test('vetoTrade：不審核 → 400；以交易被接受當下記下的審核方式為準（聯盟設定後來改了也一樣）', async () => {
  setup({ review: 'No review', snapshot: 'No review' })
  await assert.rejects(run(C), (e) => e.status === 400)
  setup({ review: 'League votes', snapshot: 'Commissioner reviews', writeRows: { pending_trade: [{ id: T }] } })
  assert.equal((await run(C)).status, 'vetoed') // 快照是管理員審核 → 立即否決
  setup({ review: 'Commissioner reviews', snapshot: 'League votes' })
  db.rpc.trade_add_veto = async () => [D]
  assert.deepEqual(await run(D), { veto_votes: [D] }) // 快照是聯盟投票 → 任何人可投票
  delete db.rpc.trade_add_veto
})

// ── 資料庫：排程履行前要重新確認狀態（migration）──
test('migration 20270165：process_accepted_trades 履行前先鎖住交易並確認仍是 accepted；其餘與 20270136 的版本一致', () => {
  const read = (f) => readFileSync(new URL(`../supabase/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const body = (s) => { const i = s.indexOf('CREATE OR REPLACE FUNCTION public.process_accepted_trades()'); return s.slice(i, s.indexOf('END;$function$', i) + 'END;$function$'.length) }
  const mig = body(read('migrations/20270165_commissioner_veto.sql'))
  const prev = body(read('migrations/20270136_waiver_trade_settlement.sql'))
  const lock = "PERFORM 1 FROM public.pending_trade WHERE id = _trade.id AND status = 'accepted' FOR UPDATE;"
  assert.ok(mig.includes(lock))
  // 鎖在兩把玩家陣容鎖「之後」、核對持有列「之前」
  assert.ok(mig.indexOf("'roster:' || _trade.league_id::text || ':' || GREATEST") < mig.indexOf(lock))
  assert.ok(mig.indexOf(lock) < mig.indexOf('FOR UPDATE;\n\n            -- 【第二道防線'))
  // 拿掉新增的那一段後，必須與前一版完全相同
  const stripped = mig.replace(/ {12}-- #452[\s\S]*?CONTINUE;\n {12}END IF;\n\n/, '')
  assert.equal(stripped, prev)
  const rb = read('rollbacks/rollback_commissioner_veto.sql')
  assert.equal(body(rb), prev, '還原檔是 20270136 的版本')
  assert.match(rb, /delete from public\.schema_migrations where version = '20270165_commissioner_veto'/)
  assert.match(read('migrations/20270165_commissioner_veto.sql'), /insert into public\.schema_migrations \(version\) values \('20270165_commissioner_veto'\)/)
})
