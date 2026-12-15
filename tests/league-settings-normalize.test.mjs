import test from 'node:test'
import assert from 'node:assert/strict'
import { isYes, parseLimit, normalizeLeagueSettings } from '../src/lib/shared/leagueSettings.js'

test('isYes：Yes／yes／空白包住都算；No、null、其他一律 false', () => {
  for (const v of ['Yes', 'yes', ' YES ']) assert.equal(isYes(v), true, v)
  for (const v of ['No', 'no', '', null, undefined, 'true', 1]) assert.equal(isYes(v), false, String(v))
})

test('parseLimit：No limit／No maximum／空／非數字 → null；數字與數字字串 → 整數；0 照實回傳', () => {
  for (const v of ['No limit', 'No maximum', '', null, undefined, 'abc']) assert.equal(parseLimit(v), null, String(v))
  assert.equal(parseLimit('6'), 6)
  assert.equal(parseLimit(4), 4)
  assert.equal(parseLimit(' 3 '), 3)
  assert.equal(parseLimit('0'), 0)
  assert.equal(parseLimit(NaN), null)
})

test('normalizeLeagueSettings：只轉換列裡有的欄位', () => {
  assert.deepEqual(normalizeLeagueSettings(null), {})
  assert.deepEqual(normalizeLeagueSettings({ lock_eliminated_teams: 'Yes' }), { lockEliminatedTeams: true })
  assert.deepEqual(normalizeLeagueSettings({
    make_league_publicly_viewable: 'No', public_join_requires_approval: 'Yes', allow_injured_to_injury_slot: 'yes',
    foreigner_on_team_limit: '4', foreigner_active_limit: null, max_acquisitions_per_week: 'No maximum', roster_positions: { C: 1 },
  }), {
    isPublic: false, requiresJoinApproval: true, allowInjuredToInjurySlot: true,
    foreignerOnTeamLimit: 4, foreignerActiveLimit: null, maxAcquisitionsPerWeek: null,
  })
})
