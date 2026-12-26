import test from 'node:test'
import assert from 'node:assert/strict'
import { playoffConfigText, parsePlayoffConfig } from '../src/lib/shared/playoffConfigText.js'
import { optionLabel } from '../src/components/leagueForm/labels.js'

// 季後賽賽制設定值轉中文（#402）：對戰圖右上角、歷史頁的「設定：…」與各設定頁共用。
test('各種賽制轉成「N 隊・M 週」', () => {
  assert.equal(playoffConfigText('4 teams - 2 weeks'), '4 隊・2 週')
  assert.equal(playoffConfigText('6 teams - 3 weeks'), '6 隊・3 週')
  assert.equal(playoffConfigText('8 teams - 3 weeks'), '8 隊・3 週')
})

test('單數（1 week）也看得懂', () => {
  assert.equal(playoffConfigText('2 teams - 1 week'), '2 隊・1 週')
})

test('No playoffs → 無季後賽', () => {
  assert.equal(playoffConfigText('No playoffs'), '無季後賽')
  assert.equal(playoffConfigText('  no  PLAYOFFS '), '無季後賽')
})

test('容忍大小寫與多餘空白', () => {
  assert.equal(playoffConfigText('  4 Teams  -  2 Weeks  '), '4 隊・2 週')
  assert.equal(playoffConfigText('4 TEAM - 2 WEEK'), '4 隊・2 週')
  assert.equal(playoffConfigText('4 teams-2 weeks'), '4 隊・2 週')
})

test('空值回空字串；看不懂的字串原樣回傳（不丟例外、不出現 undefined）', () => {
  for (const v of ['', '   ', null, undefined]) assert.equal(playoffConfigText(v), '')
  assert.equal(playoffConfigText('foo'), 'foo')
  assert.equal(playoffConfigText('4 teams'), '4 teams')
  assert.equal(playoffConfigText(42), '42')
})

test('parsePlayoffConfig：隊數與週數；不是這個格式回 null', () => {
  assert.deepEqual(parsePlayoffConfig('6 teams - 3 weeks'), { teams: 6, weeks: 3 })
  assert.equal(parsePlayoffConfig('No playoffs'), null)
  assert.equal(parsePlayoffConfig(null), null)
})

test('全站設定頁用的 optionLabel 結果不變（同一個格式）', () => {
  assert.equal(optionLabel('Playoffs', '4 teams - 2 weeks'), '4 隊・2 週')
  assert.equal(optionLabel('Playoffs', '2 teams - 1 week'), '2 隊・1 週')
  assert.equal(optionLabel('Playoffs', 'No playoffs'), '無季後賽')
  assert.equal(optionLabel('Playoffs', 'weird'), 'weird')
})
