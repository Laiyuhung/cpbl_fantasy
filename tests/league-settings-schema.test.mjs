import test from 'node:test'
import assert from 'node:assert/strict'
import { formToRow, rowToForm, LEAGUE_SETTINGS_FIELDS, ALLOW_DIRECT_TO_NA_KEY, toTaiwanIso } from '../src/lib/shared/leagueSettingsSchema.js'
import { mapRowToFormSettings } from '../src/lib/shared/leagueFormMap.js'

const form = () => ({
  general: { 'League Name': 'L', 'Draft Type': 'Live Draft', 'Live Draft Pick Time': '60 Seconds', 'Live Draft Time': '2027-03-01T20:30', 'Max Teams': '8', 'Scoring Type': 'Head-to-Head' },
  acquisitions: { 'Trade Deadline': 'No trade deadline', 'Max Acquisitions per Week': '6' },
  waivers: { 'Waiver Players Time': '2 days', [ALLOW_DIRECT_TO_NA_KEY]: 'Yes', 'Post Draft Waiver Time': '1 day' },
  trading: { 'Trade Review': 'Commissioner', 'Trade Reject Time': '2 days', 'Trade Reject percentage needed': '50' },
  roster: { 'Min Innings pitched per team per week': '30', 'Foreigner On Team Limit': 'No limit', 'Foreigner Active Limit': '2', 'Roster Positions': { SP: 2, C: 1 } },
  scoring: { 'Start Scoring On': '2027.3.25', 'Batter Stat Categories': ['HR'], 'Pitcher Stat Categories': ['K'] },
  playoffs: { 'Playoffs': '4 teams - 2 weeks', 'Playoffs start': '2027.8.30', 'Playoff/ranking Tie-Breaker': 'Higher seed wins', 'Playoff Reseeding': 'Yes', 'Lock Eliminated Teams': 'Yes' },
  league: { 'Make League Publicly Viewable': 'No', 'Public Join Approval': 'Yes', 'Invite Permissions': 'Commissioner Only' },
})

test('formToRow：欄位對照與轉換', () => {
  const r = formToRow(form())
  assert.equal(r.league_name, 'L'); assert.equal(r.max_teams, 8)
  assert.equal(r.live_draft_time, '2027-03-01T12:30:00.000Z') // 台灣 20:30 = UTC 12:30
  assert.equal(r.foreigner_on_team_limit, null); assert.equal(r.foreigner_active_limit, 2)
  assert.equal(r.allow_injured_to_injury_slot, 'Yes'); assert.equal(r.public_join_requires_approval, 'Yes')
  assert.deepEqual(Object.keys(r.roster_positions), ['C', 'SP']) // 依固定順序排列
})

test('formToRow：非網路選秀、不評審、沒季後賽時，相關欄位是 null', () => {
  const f = form()
  f.general['Draft Type'] = 'Snake Draft'; f.trading['Trade Review'] = 'No review'; f.playoffs['Playoffs'] = 'No playoffs'
  const r = formToRow(f)
  for (const k of ['live_draft_pick_time', 'live_draft_time', 'trade_reject_time', 'trade_reject_percentage', 'playoffs_start', 'playoff_reseeding', 'lock_eliminated_teams']) assert.equal(r[k], null, k)
  f.league['Public Join Approval'] = 'whatever'
  assert.equal(formToRow(f).public_join_requires_approval, 'No')
})

test('rowToForm：空欄位用預設、選秀時間清空、日期用預設、No limit', () => {
  const base = form()
  const row = { ...formToRow(form()), league_name: null, foreigner_on_team_limit: null, max_teams: 10 }
  const out = rowToForm(row, base)
  assert.equal(out.general['League Name'], 'L') // 空 → 預設
  assert.equal(out.general['Max Teams'], '10')
  assert.equal(out.general['Live Draft Time'], '')
  assert.equal(out.scoring['Start Scoring On'], base.scoring['Start Scoring On'])
  assert.equal(out.playoffs['Playoffs start'], base.playoffs['Playoffs start'])
  assert.equal(out.roster['Foreigner On Team Limit'], 'No limit')
  assert.equal(mapRowToFormSettings(row, base).general['Max Teams'], '10')
})

test('每個欄位都有 section／label／column，column 不重複；toTaiwanIso 壞格式回 null', () => {
  const cols = LEAGUE_SETTINGS_FIELDS.map((f) => f.column)
  assert.equal(new Set(cols).size, cols.length)
  for (const f of LEAGUE_SETTINGS_FIELDS) assert.ok(f.section && f.label && f.column && f.toDb)
  assert.equal(toTaiwanIso(''), null); assert.equal(toTaiwanIso('2027-03-01'), null)
})

import { defaultSettings, SETTING_OPTIONS } from '../src/lib/shared/leagueSettingsSchema.js'

test('defaultSettings 與 SETTING_OPTIONS：每個設定都有選項、預設值在選項內（日期型除外）、不寫死年份', () => {
  const d = defaultSettings({ startScoring: '2027.3.25', playoffsStart: '2027.8.30' })
  assert.equal(d.scoring['Start Scoring On'], '2027.3.25')
  const free = ['Live Draft Time', 'Roster Positions'] // 不是下拉：時間選擇器、各守位格數
  for (const f of LEAGUE_SETTINGS_FIELDS) if (!free.includes(f.label)) assert.ok(f.label in SETTING_OPTIONS, `${f.label} 沒有選項`)
  for (const [section, labels] of Object.entries(d)) {
    for (const [label, value] of Object.entries(labels)) {
      const opts = SETTING_OPTIONS[label]
      if (!opts?.length || typeof value !== 'string' || !value) continue
      assert.ok(opts.includes(value), `${section}.${label} 預設值 ${value} 不在選項內`)
    }
  }
  assert.ok(!JSON.stringify(SETTING_OPTIONS).includes('2026'))
  assert.deepEqual(Object.keys(d.roster['Roster Positions']), ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util', 'SP', 'RP', 'P', 'BN', 'NA'])
})

test('rowToForm keepDates：編輯頁沿用資料庫日期與選秀時間；續開不沿用', () => {
  const base = defaultSettings({ startScoring: 'B1', playoffsStart: 'B2' })
  const row = { ...formToRow({ ...form() }), start_scoring_on: '2027.3.25', playoffs_start: '2027.8.30' }
  const edit = rowToForm(row, base, { keepDates: true, liveDraftTime: '2027-03-01T20:30' })
  assert.equal(edit.scoring['Start Scoring On'], '2027.3.25'); assert.equal(edit.playoffs['Playoffs start'], '2027.8.30'); assert.equal(edit.general['Live Draft Time'], '2027-03-01T20:30')
  const renew = rowToForm(row, base)
  assert.equal(renew.scoring['Start Scoring On'], 'B1'); assert.equal(renew.general['Live Draft Time'], '')
})
