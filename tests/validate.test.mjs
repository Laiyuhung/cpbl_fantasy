import test from 'node:test'
import assert from 'node:assert/strict'
import { parseObject, parseQuery, leagueIdFromQuery, leagueIdFromBody } from '../src/lib/server/validate.js'

const U = '2018564f-6226-4828-8832-e9ff96beacc7'
const err = (fn) => { try { fn() } catch (e) { return { status: e.status, message: e.message } } return null }

test('缺少必要欄位 → 400「缺少{label}」；空字串與 null 也算缺少', () => {
  assert.deepEqual(err(() => parseObject({}, { league_id: { type: 'uuid', label: '聯盟編號' } })), { status: 400, message: '缺少聯盟編號' })
  assert.equal(err(() => parseObject({ a: '  ' }, { a: {} })).message, '缺少a')
  assert.equal(err(() => parseObject({ a: null }, { a: {} })).status, 400)
})

test('uuid：格式不對 400；正確則 trim 後回傳', () => {
  assert.equal(err(() => parseObject({ id: 'abc' }, { id: { type: 'uuid', label: '編號' } })).message, '編號格式不正確')
  assert.equal(parseObject({ id: ` ${U} ` }, { id: { type: 'uuid' } }).id, U)
})

test('int：字串數字可轉；小數、非數字、超出範圍 400', () => {
  const s = { n: { type: 'int', min: 1, max: 10 } }
  assert.equal(parseObject({ n: '5' }, s).n, 5)
  assert.equal(parseObject({ n: 10 }, s).n, 10)
  for (const bad of ['1.5', 'abc', 0, 11, '1e3', true]) assert.equal(err(() => parseObject({ n: bad }, s))?.status, 400, String(bad))
})

test('date：只收真實存在的 YYYY-MM-DD', () => {
  const s = { d: { type: 'date' } }
  assert.equal(parseObject({ d: '2027-03-01' }, s).d, '2027-03-01')
  for (const bad of ['2027-02-30', '2027/03/01', 'x', 20270301]) assert.equal(err(() => parseObject({ d: bad }, s))?.status, 400, String(bad))
})

test('enum／array／string 長度', () => {
  assert.equal(parseObject({ a: 'accept' }, { a: { type: 'enum', oneOf: ['accept', 'reject'] } }).a, 'accept')
  assert.equal(err(() => parseObject({ a: 'x' }, { a: { type: 'enum', oneOf: ['accept'], label: '動作' } })).message, '動作格式不正確')
  assert.equal(parseObject({ p: [] }, { p: { type: 'array' } }).p.length, 0, '空陣列不算缺少')
  assert.equal(err(() => parseObject({ p: [1, 2, 3] }, { p: { type: 'array', max: 2 } }))?.status, 400)
  assert.equal(err(() => parseObject({ p: 'x' }, { p: { type: 'array' } }))?.status, 400)
  assert.equal(err(() => parseObject({ s: 'x'.repeat(11) }, { s: { max: 10 } }))?.status, 400)
})

test('required:false：缺少時用 default；有值仍然驗證', () => {
  const s = { w: { type: 'string', required: false, default: '2027 Season' } }
  assert.equal(parseObject({}, s).w, '2027 Season')
  assert.equal(parseObject({ w: 'Last 7 days' }, s).w, 'Last 7 days')
  assert.equal(parseObject({}, { x: { required: false } }).x, undefined)
})

test('只回傳規格裡的欄位（多餘欄位丟掉）；body 不是物件也不會炸', () => {
  assert.deepEqual(parseObject({ a: '1', evil: 'x' }, { a: {} }), { a: '1' })
  assert.equal(err(() => parseObject(null, { a: {} })).status, 400)
  assert.equal(err(() => parseObject('str', { a: {} })).status, 400)
})

test('parseQuery：從網址讀取', () => {
  assert.deepEqual(parseQuery(`http://x/api?league_id=${U}&n=3`, { league_id: { type: 'uuid' }, n: { type: 'int' } }), { league_id: U, n: 3 })
  assert.equal(err(() => parseQuery('http://x/api?n=3', { league_id: { type: 'uuid', label: '聯盟編號' } })).message, '缺少聯盟編號')
})

test('missing／invalid：沿用 route 原本的中文訊息', () => {
  const s = { id: { type: 'uuid', label: '球員編號', missing: '缺少必要欄位', invalid: '找不到這位球員' } }
  assert.deepEqual(err(() => parseObject({}, s)), { status: 400, message: '缺少必要欄位' })
  assert.deepEqual(err(() => parseObject({ id: 'abc' }, s)), { status: 400, message: '找不到這位球員' })
})

test('leagueIdFromQuery／leagueIdFromBody：取聯盟編號並驗證 UUID；body 讀過後 handler 仍可再讀', async () => {
  const errAsync = async (fn) => { try { await fn() } catch (e) { return { status: e.status, message: e.message } } return null }
  assert.equal(leagueIdFromQuery()(new Request(`http://x/api?league_id=${U}`)), U)
  assert.deepEqual(err(() => leagueIdFromQuery()(new Request('http://x/api?league_id=abc'))), { status: 400, message: '聯盟編號格式不正確' })
  assert.deepEqual(err(() => leagueIdFromQuery('league_id', { missing: '缺少必要欄位' })(new Request('http://x/api'))), { status: 400, message: '缺少必要欄位' })
  const req = new Request('http://x/api', { method: 'POST', body: JSON.stringify({ league_id: U, a: 1 }) })
  assert.equal(await leagueIdFromBody()(req), U)
  const { readJsonBody } = await import('../src/lib/server/handler.js')
  assert.deepEqual(await readJsonBody(req), { league_id: U, a: 1 })
  assert.deepEqual(await errAsync(() => leagueIdFromBody()(new Request('http://x/api', { method: 'POST', body: '{x' }))), { status: 400, message: '請求內容格式不正確' })
})
