// #503／#511 手動登錄選秀 P5：編輯器的純函式（offlineDraftEditor.js）與畫面接線（登錄頁、預覽送出、表單、概覽與設定頁入口）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gridFromEntries, entriesFromGrid, sameEntries, ownerMap, teamSummaries, violationsByCell, searchPlayers } from '../src/lib/shared/offlineDraftEditor.js'
import { validateOfflineDraft } from '../src/lib/shared/offlineDraftRules.js'

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b'
const members = [{ managerId: A, nickname: 'ZZ 甲' }, { managerId: B, nickname: 'ZZ 乙' }]
const P = (n) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`

// ── 純函式 ──

test('格子 ↔ 草稿內容：依成員與第幾位排序、空格不送、超出範圍不放進格子；來回轉換不變', () => {
  const entries = [{ managerId: B, slot: 2, playerId: P(2) }, { managerId: A, slot: 1, playerId: P(1) }, { managerId: A, slot: 9, playerId: P(9) }]
  const grid = gridFromEntries(entries, members, 3)
  assert.deepEqual(grid, { [A]: [P(1), null, null], [B]: [null, P(2), null] })
  assert.deepEqual(entriesFromGrid(grid, members), [{ managerId: A, slot: 1, playerId: P(1) }, { managerId: B, slot: 2, playerId: P(2) }])
  assert.deepEqual(gridFromEntries(entriesFromGrid(grid, members), members, 3), grid)
  assert.deepEqual(gridFromEntries([], members, 2), { [A]: [null, null], [B]: [null, null] })
})

test('sameEntries：不看順序、大小寫；多一筆或換位置就不同（決定「有沒有尚未儲存的變更」）', () => {
  const a = [{ managerId: A, slot: 1, playerId: P(1) }, { managerId: B, slot: 1, playerId: P(2) }]
  assert.equal(sameEntries(a, [...a].reverse()), true)
  assert.equal(sameEntries(a, [{ ...a[0], managerId: A.toUpperCase() }, a[1]]), true)
  assert.equal(sameEntries(a, [a[0]]), false)
  assert.equal(sameEntries(a, [{ ...a[0], slot: 2 }, a[1]]), false)
  assert.equal(sameEntries([], []), true)
})

test('ownerMap、teamSummaries：誰登錄了哪位球員（重複時取第一隊，與 R4 相同）、每隊人數與外籍數', () => {
  const grid = { [A]: [P(1), P(2), null], [B]: [P(2), P(3), null] }
  const owners = ownerMap(grid, members)
  assert.equal(owners.get(P(2)), A)
  assert.equal(owners.get(P(3)), B)
  const players = { [P(1)]: { identity: 'foreigner' }, [P(2)]: { identity: 'local' }, [P(3)]: { identity: 'foreigner' } }
  assert.deepEqual(teamSummaries(grid, members, players), { [A]: { count: 2, foreign: 1 }, [B]: { count: 2, foreign: 1 } })
})

test('violationsByCell：違規對應到格子、隊伍或其他；與規則模組的輸出接得起來', () => {
  const entries = [{ managerId: A, slot: 1, playerId: P(1) }, { managerId: B, slot: 1, playerId: P(1) }, { managerId: A, slot: 2, playerId: P(5) }]
  const players = { [P(1)]: { available: true, identity: 'foreigner' } }
  const v = validateOfflineDraft({ rounds: 2, members, entries, players, limits: { foreignerActive: 0, foreignerOnTeam: null }, mode: 'draft' })
  const by = violationsByCell(v)
  assert.deepEqual(by.cells[`${B}:1`], ['這位球員已登錄在 ZZ 甲'])
  assert.deepEqual(by.cells[`${A}:2`], ['這位球員目前不可選'])
  assert.ok(by.teams[A][0].includes('外籍球員已達上限（0）'))
  assert.deepEqual(by.other, [])
  assert.deepEqual(violationsByCell([{ code: 'X', managerId: null, slot: null, message: 'm' }]).other, ['m'])
})

test('searchPlayers：姓名或球隊搜尋、不分大小寫、已登錄的排後面、有數量上限', () => {
  const players = [{ player_id: P(1), name: 'ZZ Alpha', team: '統一獅' }, { player_id: P(2), name: 'ZZ Beta', team: '味全龍' }, { player_id: P(3), name: 'ZZ alpine', team: '味全龍' }]
  assert.deepEqual(searchPlayers(players, 'alp').map((p) => p.player_id), [P(1), P(3)])
  assert.deepEqual(searchPlayers(players, '味全').map((p) => p.player_id), [P(2), P(3)])
  assert.deepEqual(searchPlayers(players, 'zz', { owners: new Map([[P(1), A]]) }).map((p) => p.player_id), [P(2), P(3), P(1)])
  assert.equal(searchPlayers(players, '', { limit: 2 }).length, 2)
})

// ── 畫面接線（靜態）──

test('登錄頁：/draft 依選秀方式切換——手動登錄顯示 OfflineDraftPage，其他照舊是即時選秀室（讀取失敗也照舊）', () => {
  const page = read('src/app/league/[leagueId]/draft/page.js')
  assert.match(page, /function LiveDraftRoom\(\) \{/)
  assert.match(page, /export default function DraftPage\(\) \{[\s\S]*getOfflineDraft\(leagueId\)[\s\S]*d\?\.draftType === 'Manual Entry' \? 'manual' : 'live'[\s\S]*\.catch\(\(\) => \{ if \(active\) setMode\('live'\); \}\)/)
  assert.match(page, /mode === 'manual' \? <OfflineDraftPage leagueId=\{leagueId\} \/> : <LiveDraftRoom \/>/)
  assert.equal((page.match(/export default/g) || []).length, 1)
})

test('登錄編輯器：即時檢查、違規不能存、衝突重新載入、送出要先儲存並勾選確認、離開提醒、成員看不到內容', () => {
  const src = read('src/components/offlineDraft/OfflineDraftPage.js')
  assert.match(src, /validateOfflineDraft\(\{ rounds: info\.rounds, members, entries, players: players4rules, limits, mode: 'draft' \}\)/)
  assert.match(src, /mode: 'submit'/)
  assert.match(src, /disabled=\{!dirty \|\| localViolations\.length > 0 \|\| Boolean\(busy\)\} onClick=\{onSave\}/)
  assert.match(src, /disabled=\{dirty \|\| Boolean\(busy\) \|\| info\.pastHardStop\} onClick=\{\(\) => setShowPreview\(true\)\}/)
  assert.match(src, /disabled=\{!understood \|\| submitViolations\.length > 0 \|\| busy === 'submit'\} onClick=\{onSubmit\}/)
  assert.match(src, /我了解送出後無法修改/)
  assert.match(src, /code === 'REVISION_CONFLICT' \|\| code === 'DRAFT_REPLACED'/)
  assert.match(src, /code === 'VIOLATIONS'/)
  assert.match(src, /addEventListener\('beforeunload'/)
  assert.match(src, /if \(!info\.isAdmin\) \{/)
  assert.match(src, /ConfirmDialog open=\{confirmDiscard\}/)
  // 不自動儲存（設計文件 2.12）
  assert.doesNotMatch(src, /setInterval|autosave/i)
})

test('表單：選秀方式開放手動登錄；登錄期限是日期欄位並即時檢查；順位方式手動登錄也顯示；送出前檢查期限', () => {
  const sections = read('src/components/leagueForm/LeagueSettingsSections.js')
  assert.match(sections, /if \(key === 'Manual Draft Deadline'\) \{[\s\S]*?manualDeadlineError[\s\S]*?type="date"/)
  for (const f of ['src/components/leagueForm/CreateLeagueForm.js', 'src/app/league/[leagueId]/edit_league_settings/page.js']) {
    const src = read(f)
    assert.match(src, /key === 'Draft Order Type' && !\['Live Draft', 'Manual Entry'\]\.includes\(settings\.general\['Draft Type'\]\)/, f)
    assert.match(src, /settings\.general\['Draft Type'\] === 'Manual Entry'\) \{[\s\S]*?manualDeadlineError\(/, f)
  }
  // 編輯頁：期限與它的依據沒改動就不重新檢查（與伺服器相同）
  assert.match(read('src/app/league/[leagueId]/edit_league_settings/page.js'), /setOriginalManualBasis\(/)
})

test('概覽頁與設定頁：手動登錄聯盟顯示登錄狀態卡；設定頁的選秀管理只在登錄中出現（不給產生順序按鈕）', () => {
  const overview = read('src/app/league/[leagueId]/page.js')
  assert.match(overview, /leagueSettings\?\.draft_type === 'Manual Entry' && leagueStatus === 'pre-draft' && <OfflineDraftPanel leagueId=\{leagueId\} \/>/)
  const settings = read('src/app/league/[leagueId]/league_settings/page.js')
  assert.match(settings, /leagueSettings\.draft_type === 'Manual Entry' && <OfflineDraftPanel leagueId=\{leagueId\} \/>/)
  assert.match(settings, /\(hasDraftOrder && leagueSettings\.draft_type === 'Manual Entry'\)/)
  const panel = read('src/components/offlineDraft/OfflineDraftPanel.js')
  assert.match(panel, /info\.draftType !== 'Manual Entry'\) return null/)
  assert.doesNotMatch(panel, /entries/, '狀態卡不顯示草稿內容')
})
