import test from 'node:test'
import assert from 'node:assert/strict'
import { validateFeedback, validateReply, taiwanDayStartIso, FEEDBACK_DAILY_LIMIT, MAX_SUBJECT, MAX_BODY, MAX_REPLY } from '../src/lib/shared/feedback.js'
const { submit, listMine, listAll, reply, countToday } = await import('../src/lib/server/feedback.js')
const { ApiError } = await import('../src/lib/server/handler.js')

// 記憶體假資料庫：只實作 feedback.js 用到的查詢
function fakeDb({ tickets = [], managers = [], failInsert } = {}) {
  let seq = 0
  const db = { tickets, managers }
  const from = (t) => {
    const filters = []; let mode = 'select', head = false, patch, row, limitN = Infinity, order
    const q = {
      select(_c, o) { if (mode === 'select' || mode === 'insert' || mode === 'update') { head = !!o?.head; if (mode === 'select') mode = 'select' } return q },
      insert(r) { mode = 'insert'; row = r; return q },
      update(p) { mode = 'update'; patch = p; return q },
      eq(c, v) { filters.push((r) => r[c] === v); return q },
      in(c, vs) { filters.push((r) => vs.includes(r[c])); return q },
      gte(c, v) { filters.push((r) => new Date(r[c]) >= new Date(v)); return q },
      is(c, v) { filters.push((r) => (r[c] ?? null) === v); return q },
      not(c, _op, v) { filters.push((r) => (r[c] ?? null) !== v); return q },
      order(c, o) { order = [c, o.ascending]; return q },
      limit(n) { limitN = n; return q },
      single() { return q.then((r) => ({ data: r.data?.[0] ?? null, error: r.error })) },
      maybeSingle() { return q.then((r) => ({ data: r.data?.[0] ?? null, error: r.error })) },
      then(res, rej) {
        const rows = t === 'feedback_tickets' ? db.tickets : db.managers
        let out
        if (mode === 'insert') {
          if (failInsert) out = { data: null, error: { message: failInsert } }
          else { const r = { id: `t${++seq}`, created_at: new Date().toISOString(), reply: null, replied_at: null, ...row }; rows.push(r); out = { data: [r], error: null } }
        } else if (mode === 'update') {
          const hit = rows.filter((r) => filters.every((f) => f(r))); hit.forEach((r) => Object.assign(r, patch)); out = { data: hit, error: null }
        } else {
          let hit = rows.filter((r) => filters.every((f) => f(r)))
          if (order) hit = [...hit].sort((a, b) => (new Date(b[order[0]]) - new Date(a[order[0]])) * (order[1] ? -1 : 1))
          out = head ? { count: hit.length, data: null, error: null } : { data: hit.slice(0, limitN), error: null }
        }
        return Promise.resolve(out).then(res, rej)
      },
    }
    return q
  }
  return { from, db }
}
const T = (mgr, iso, extra = {}) => ({ id: `x${Math.random()}`, manager_id: mgr, subject: 's', body: 'b', created_at: iso, reply: null, ...extra })
const rejects = async (p, status, re) => { try { await p; assert.fail('應該丟錯') } catch (e) { assert.ok(e instanceof ApiError, String(e)); assert.equal(e.status, status); if (re) assert.match(e.message, re) } }

test('validateFeedback：去頭尾空白、空的、超長都擋', () => {
  assert.deepEqual(validateFeedback('  hi ', ' yo '), { ok: true, subject: 'hi', body: 'yo' })
  for (const [s, b] of [['', 'x'], ['x', ''], ['   ', 'x'], ['x', '\n\t '], [null, 'x'], ['x', undefined], [1, 2], [{}, []]]) assert.equal(validateFeedback(s, b).ok, false, JSON.stringify([s, b]))
  assert.equal(validateFeedback('a'.repeat(MAX_SUBJECT), 'b'.repeat(MAX_BODY)).ok, true)
  assert.match(validateFeedback('a'.repeat(MAX_SUBJECT + 1), 'b').error, /主旨/)
  assert.match(validateFeedback('a', 'b'.repeat(MAX_BODY + 1)).error, /內容/)
  assert.equal(validateFeedback(' '.repeat(MAX_SUBJECT + 5) + 'a', 'b').ok, true) // 長度以 trim 後計
})

test('validateReply', () => {
  assert.equal(validateReply('  ok ').reply, 'ok')
  for (const v of ['', '  ', null, undefined, 5]) assert.equal(validateReply(v).ok, false)
  assert.equal(validateReply('x'.repeat(MAX_REPLY + 1)).ok, false)
})

test('台灣日界線：UTC 15:59:59 還是當天、16:00:00 換日', () => {
  assert.equal(taiwanDayStartIso(new Date('2026-12-12T15:59:59Z')), '2026-12-11T16:00:00.000Z')
  assert.equal(taiwanDayStartIso(new Date('2026-12-12T16:00:00Z')), '2026-12-12T16:00:00.000Z')
  assert.equal(taiwanDayStartIso(new Date('2026-12-12T00:00:00Z')), '2026-12-11T16:00:00.000Z')
})

test('送出：寫入自己的 manager_id（不信任請求裡的），回傳 ticket', async () => {
  const { from, db } = fakeDb()
  const t = await submit({ from }, 'u1', { subject: ' 標題 ', body: '內容', manager_id: 'evil', replied_by: 'evil', reply: '偷回覆' })
  assert.equal(t.manager_id, 'u1'); assert.equal(t.subject, '標題'); assert.equal(db.tickets.length, 1)
  assert.equal(db.tickets[0].reply, null); assert.equal(db.tickets[0].replied_by, undefined)
})

test('送出：不合格的輸入 400，不寫入', async () => {
  const { from, db } = fakeDb()
  await rejects(submit({ from }, 'u1', { subject: '', body: 'x' }), 400)
  await rejects(submit({ from }, 'u1', null), 400)
  await rejects(submit({ from }, 'u1', { subject: 'a'.repeat(81), body: 'x' }), 400)
  assert.equal(db.tickets.length, 0)
})

test('每天最多 5 則：第 6 則 429，不寫入；邊界剛好 5 則可、第 5 則成功', async () => {
  const { from, db } = fakeDb()
  const now = new Date('2026-12-13T05:00:00Z')
  for (let i = 0; i < FEEDBACK_DAILY_LIMIT; i++) await submit({ from }, 'u1', { subject: `s${i}`, body: 'b' }, now)
  assert.equal(db.tickets.length, 5)
  await rejects(submit({ from }, 'u1', { subject: 'six', body: 'b' }, now), 429, /最多 5 則/)
  assert.equal(db.tickets.length, 5)
})

test('上限是「每個人」各算各的', async () => {
  const { from, db } = fakeDb({ tickets: Array.from({ length: 5 }, () => T('u1', new Date().toISOString())) })
  await rejects(submit({ from }, 'u1', { subject: 'a', body: 'b' }), 429)
  await submit({ from }, 'u2', { subject: 'a', body: 'b' })
  assert.equal(db.tickets.filter((t) => t.manager_id === 'u2').length, 1)
})

test('上限以台灣日期為準：前一天（台灣時間）送的不算今天', async () => {
  const now = new Date('2026-12-13T02:00:00Z') // 台灣 12/13 10:00
  const yesterday = Array.from({ length: 5 }, () => T('u1', '2026-12-12T15:59:00Z')) // 台灣 12/12 23:59
  const { from } = fakeDb({ tickets: yesterday })
  assert.equal(await countToday({ from }, 'u1', now), 0)
  await submit({ from }, 'u1', { subject: 'a', body: 'b' }, now)
  // 台灣 00:00 之後的都算今天
  const edge = fakeDb({ tickets: Array.from({ length: 5 }, () => T('u1', '2026-12-12T16:00:00Z')) })
  assert.equal(await countToday(edge, 'u1', now), 5)
})

test('資料庫觸發器擋下（同時送出的情況）→ 轉成 429 的友善訊息', async () => {
  const { from } = fakeDb({ failInsert: 'feedback_daily_limit' })
  await rejects(submit({ from }, 'u1', { subject: 'a', body: 'b' }), 429, /最多 5 則/)
})

test('其他資料庫錯誤原樣丟出（交給 withApi 轉 500）', async () => {
  const { from } = fakeDb({ failInsert: 'boom' })
  await assert.rejects(submit({ from }, 'u1', { subject: 'a', body: 'b' }), (e) => !(e instanceof ApiError) && e.message === 'boom')
})

test('listMine：只看到自己的，新到舊，剩餘次數正確', async () => {
  const now = new Date()
  const { from } = fakeDb({ tickets: [T('u1', new Date(now - 5000).toISOString(), { subject: 'old' }), T('u2', now.toISOString(), { subject: 'other' }), T('u1', now.toISOString(), { subject: 'new' })] })
  const r = await listMine({ from }, 'u1', now)
  assert.deepEqual(r.tickets.map((t) => t.subject), ['new', 'old'])
  assert.deepEqual([r.used_today, r.remaining_today, r.daily_limit], [2, 3, 5])
})

test('listAll：依狀態篩選、帶上玩家名稱', async () => {
  const { from } = fakeDb({
    tickets: [T('u1', '2026-12-01T00:00:00Z', { subject: 'a' }), T('u2', '2026-12-02T00:00:00Z', { subject: 'b', reply: 'done' })],
    managers: [{ manager_id: 'u1', name: '甲' }],
  })
  const all = await listAll({ from }); assert.deepEqual(all.map((t) => [t.subject, t.manager_name]), [['b', '（未知玩家）'], ['a', '甲']])
  assert.deepEqual((await listAll({ from }, { status: 'open' })).map((t) => t.subject), ['a'])
  assert.deepEqual((await listAll({ from }, { status: 'answered' })).map((t) => t.subject), ['b'])
})

test('reply：寫入回覆與回覆者；沒有這則 404；空回覆 400；可再次修改', async () => {
  const { from, db } = fakeDb({ tickets: [T('u1', '2026-12-01T00:00:00Z', { id: 'k1' })] })
  const r = await reply({ from }, 'admin1', { id: 'k1', reply: ' 好的 ' })
  assert.equal(r.reply, '好的'); assert.equal(db.tickets[0].replied_by, 'admin1'); assert.ok(db.tickets[0].replied_at)
  await reply({ from }, 'admin1', { id: 'k1', reply: '更新' }); assert.equal(db.tickets[0].reply, '更新')
  await rejects(reply({ from }, 'admin1', { id: 'nope', reply: 'x' }), 404)
  await rejects(reply({ from }, 'admin1', { id: 'k1', reply: '   ' }), 400)
  await rejects(reply({ from }, 'admin1', { reply: 'x' }), 400)
  await rejects(reply({ from }, 'admin1', null), 400)
  assert.equal(db.tickets[0].reply, '更新')
})
