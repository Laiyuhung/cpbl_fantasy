import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// #418 使用教學第 3 期（章節 11–15：季後賽、歷史賽季與紀錄、通知、常見問題、聯盟經理專區）。
// 結構、連結（含 #段落）、公開路徑、「」引用的畫面文字由 tests/guide-content.test.mjs 對全部章節一起檢查；
// 這裡檢查「這五章寫的規則和數字」有沒有和程式、資料庫函式對得上（改了規則，這裡就會失敗，提醒回來改教學）。
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const { GUIDE_CHAPTERS, GUIDE_UPCOMING, getGuideChapter } = await import('../src/lib/shared/guideContent.js')
const { GUIDE_FACTS_P3, POST_DRAFT_LOCKED_FIELDS } = await import('../src/lib/shared/guideContentPhase3.js')
const { DRAFT_ORDER_LOCKED_KEYS } = await import('../src/lib/shared/leagueSettingsLock.js')
const { NOTIFICATION_KINDS } = await import('../src/lib/shared/notificationKinds.js')
const { SETTING_OPTIONS, defaultSettings } = await import('../src/lib/shared/leagueSettingsSchema.js')
const { playoffConfigText } = await import('../src/lib/shared/playoffConfigText.js')
const { CRON_JOB_INFO } = await import('../src/lib/shared/cronJobInfo.js')
const tt = await import('../src/lib/shared/teamTransfer.js')

const P3_SLUGS = ['playoffs', 'history', 'notifications', 'faq', 'commissioner']

function* texts(chapter) {
  for (const s of chapter.sections) {
    yield s.heading
    for (const b of s.blocks) {
      switch (b.t) {
        case 'p': case 'note': yield b.text; break
        case 'steps': case 'list': yield* b.items; break
        case 'table': yield* b.head; yield* b.rows.flat(); break
        case 'links': for (const i of b.items) yield i.label; break
        default: break
      }
    }
  }
}
const allText = (slug) => [...texts(getGuideChapter(slug))].join('\n')

test('第 3 期五章接在第 2 期之後（第 11–15 章），後面還有第 4 期的積分與等級，共 16 章，目錄沒有「即將推出」', () => {
  const slugs = GUIDE_CHAPTERS.map((c) => c.slug)
  assert.deepEqual(slugs.slice(10, 15), P3_SLUGS)
  assert.equal(slugs.length, 16)
  assert.deepEqual(GUIDE_UPCOMING, [])
  const page = read('src/app/guide/page.js')
  assert.match(page, /GUIDE_UPCOMING\.length > 0 &&/, '沒有即將推出的章節時，目錄頁不顯示那個區塊')
})

test('季後賽：規模選項、預設值、重新排種與平手規則和設定資料一致', () => {
  const text = allText('playoffs')
  for (const raw of SETTING_OPTIONS['Playoffs']) assert.ok(text.includes(playoffConfigText(raw)), `規模選項 ${raw} 要寫在教學裡`)
  assert.deepEqual(SETTING_OPTIONS['Playoff/ranking Tie-Breaker'], ['Higher seed wins', 'Head-to-head'])
  assert.deepEqual(SETTING_OPTIONS['Playoff Reseeding'], ['Yes', 'No'])
  assert.deepEqual(SETTING_OPTIONS['Lock Eliminated Teams'], ['Yes', 'No'])
  const labels = read('src/components/leagueForm/labels.js')
  assert.match(labels, /'Higher seed wins': '種子較高者勝'/)
  assert.match(labels, /'Head-to-head': '直接對戰成績'/)
  for (const t of ['季後賽規模', '同分排名規則', '季後賽重新排種', '鎖定已淘汰隊伍']) assert.ok(labels.includes(t), `${t} 要存在於 labels.js`)
  const d = defaultSettings().playoffs
  assert.equal(d['Playoffs'], '4 teams - 2 weeks')
  assert.equal(d['Playoff/ranking Tie-Breaker'], 'Higher seed wins')
  assert.equal(d['Playoff Reseeding'], 'Yes')
  assert.equal(d['Lock Eliminated Teams'], 'Yes')
})

test('季後賽：賽制、種子、輪空與平手的說明和資料庫函式一致', () => {
  const sql = read('supabase/migrations/20261221_playoff_engine.sql')
  // 季後賽只有冠軍路線，輸一場掉進排名賽；其餘隊伍打排名賽
  assert.match(sql, /只要輸一場就掉進排名賽/)
  // 標準對戰表與重新排種
  assert.match(sql, /1v8、4v5、2v7、3v6/)
  assert.match(sql, /組內種子最高 vs 最低、次高 vs 次低（輪空的永遠是最高種子）/)
  // 平手：Higher seed wins / Head-to-head，仍平手就種子高的贏
  assert.match(sql, /Head-to-head 比例行賽對戰勝場，仍平手就種子高的贏/)
  // 種子在例行賽全部定案後才定
  assert.match(sql, /regular season not over/)
  assert.match(sql, /regular season not finalized/)
  // 週數不夠打完：依例行賽種子決定名次
  assert.match(sql, /沒打完的組依例行賽種子決定名次/)
  // 對戰圖上的場次名稱
  assert.match(sql, /'冠軍賽'/)
  assert.match(sql, /排名賽 · 季軍賽（第3、4名）/)
  assert.match(sql, /排名賽 · 第%s、%s名/)
  // 無季後賽的聯盟：例行賽排名就是最終排名，聯盟結束
  assert.match(read('supabase/migrations/20261224_no_playoffs_finish.sql'), /例行賽全部定案後，直接以例行賽排名寫最終排名/)
  // 6 隊晉級時種子 1、2 輪空：以標準對戰表補到 8 的空位（7、8 是空位）
  assert.match(sql, /補到 2 的次方 pp/)
  const bracket = read('src/components/overview/PlayoffBracket.js')
  for (const t of ['輪空', '重新排種', '固定種子', '預測種子（依即時戰績，例行賽結束後定案）', '平手判定', '未開始', '進行中', '結算中']) assert.ok(bracket.includes(t), `對戰圖裡要有「${t}」`)
  assert.ok(read('src/components/overview/StandingsSection.js').includes('已確定晉級季後賽'))
})

test('季後賽：種子檢查頻率與排程一致（playoff-cycle 每 2 小時）', () => {
  const F = GUIDE_FACTS_P3
  assert.equal(F.playoffCycleHours, Number(read('supabase/migrations/20261221_playoff_engine.sql').match(/cron\.schedule\('playoff-cycle', '5 \*\/(\d+) \* \* \*/)?.[1]))
  assert.equal(CRON_JOB_INFO['playoff-cycle'].when, `每 ${F.playoffCycleHours} 小時（:05）`)
})

test('季後賽：淘汰鎖定的說明和程式一致（Add／Drop、Waiver、提出與回應交易會被擋；換陣容不擋）', () => {
  const standings = read('src/lib/server/domains/standings/service.js')
  assert.match(standings, /這支隊伍已被淘汰，不能進行異動/)
  const addDrop = read('src/lib/server/domains/roster/addDrop.js')
  assert.match(addDrop, /checkEliminatedStatus/)
  const rosterSvc = read('src/lib/server/domains/roster/service.js')
  assert.equal((rosterSvc.match(/checkEliminatedStatus\(/g) || []).length, 2, '丟人（dropPlayer）與 Waiver 申請各檢查一次')
  const trade = read('src/lib/server/domains/trade/service.js')
  assert.match(trade, /交易發起人的隊伍已被淘汰/)
  assert.match(trade, /交易對象的隊伍已被淘汰/)
  // 提案（proposeTrade）與回應（respondToTrade）都檢查淘汰（教學：提出與回應交易都會被擋）；陣容換位（moveRoster）不檢查
  const propose = trade.slice(trade.indexOf('export async function proposeTrade'), trade.indexOf('export async function respondToTrade'))
  assert.match(propose, /checkEliminatedStatus\(leagueId, userId\)/)
  assert.match(propose, /checkEliminatedStatus\(leagueId, recipientId\)/)
  assert.match(propose, /交易發起人的隊伍已被淘汰/)
  assert.match(propose, /交易對象的隊伍已被淘汰/)
  const ch = getGuideChapter('playoffs')
  const text = JSON.stringify(ch)
  assert.match(text, /提出交易、回應交易（接受、拒絕、取消）也都會被擋下/)
  assert.match(text, /換先發、板凳（移動陣容）不受影響/)
  assert.match(read('src/components/leagueForm/labels.js'), /'Lock Eliminated Teams': \{[^}]*Add、Drop、申請 Waiver，也不能提出或回應交易/)
  assert.doesNotMatch(read('src/components/leagueForm/labels.js'), /被淘汰的隊伍不能再異動陣容/)
  const move = rosterSvc.slice(rosterSvc.indexOf('export async function moveRoster'), rosterSvc.indexOf('export async function dropPlayer'))
  assert.doesNotMatch(move, /checkEliminatedStatus/)
  assert.match(read('src/lib/shared/waiver.js'), /Fail \(Eliminated\)/)
})

test('通知：種類表直接取自 notificationKinds.js，且說明保留天數與排程一致', () => {
  const ch = getGuideChapter('notifications')
  const table = ch.sections[0].blocks.find((b) => b.t === 'table')
  const kinds = NOTIFICATION_KINDS.filter((k) => k.pref)
  assert.equal(table.rows.length, kinds.length)
  kinds.forEach((k, i) => assert.deepEqual(table.rows[i], [`${k.icon} ${k.label}`, k.guideDesc]))
  assert.equal(GUIDE_FACTS_P3.notificationRetentionDays, Number(read('supabase/migrations/20270103_notifications.sql').match(/cron\.schedule\('notifications-purge'[^\n]*interval '(\d+) days'/)?.[1]))
  assert.match(CRON_JOB_INFO['notifications-purge'].what, new RegExp(`${GUIDE_FACTS_P3.notificationRetentionDays} 天前`))
  // 系統通知沒有個別開關
  assert.equal(NOTIFICATION_KINDS.find((k) => k.id === 'system').pref, false)
  const page = read('src/app/notifications/page.js')
  for (const t of ['要收哪些通知', '靜音某個聯盟', '手機／電腦推播', '全部標為已讀', '清除已讀', '送一則測試通知', '全部裝置的推播總開關', '裝置沒有收到']) assert.ok(page.includes(t), `通知頁要有「${t}」`)
})

test('歷史賽季與紀錄：分頁名稱與紀錄頁的表格名稱和程式一致', () => {
  const hist = read('src/app/history/[leagueId]/page.js')
  for (const t of ['戰績', '每週對戰', '季後賽', '異動', '選秀', '設定', '歷年排名']) assert.ok(hist.includes(`label: '${t}'`), `歷史頁分頁「${t}」`)
  const book = read('src/app/league/[leagueId]/record_book/page.js')
  for (const t of ['數據估計排名', '球季累計・打擊', '球季累計・投球', '各項目勝負紀錄・打擊', '各項目勝負紀錄・投球', '歷史最佳／最差・打擊', '歷史最佳／最差・投球']) assert.ok(book.includes(t), `紀錄頁表格「${t}」`)
  assert.match(book, /completedWeeks\.length > 0 && \(/, '歷史最佳／最差只在有已結束的週次時顯示')
  const overview = read('src/app/history/page.js')
  for (const t of ['我的歷年成績', '冠軍', '最佳名次', '累計戰績', '賽季數']) assert.ok(overview.includes(t), `歷史總覽「${t}」`)
  assert.ok(read('src/components/Navbar.js').includes("label: '紀錄'"))
})

test('常見問題：引用的畫面訊息確實存在於原始碼', () => {
  const addDrop = read('src/lib/server/domains/roster/addDrop.js')
  for (const t of ['球員總數已超過上限', '先發人數已超過上限', '外籍球員名單人數已超過上限', '外籍球員先發人數已超過上限', '本週異動次數已達上限']) assert.ok(addDrop.includes(t), `Add 訊息「${t}」`)
  const move = read('src/lib/server/domains/roster/service.js')
  for (const t of ['不能修改過去日期的陣容', '比賽開打後，不能移動先發球員', '比賽開打後，不能把板凳球員換上先發', '不能移到 NA', '這個位置已滿，請選擇要交換的球員', '陣容剛剛有變動，請重新整理後再試一次']) assert.ok(move.includes(t), `換陣容訊息「${t}」`)
  const modal = read('src/app/league/[leagueId]/roster/MoveModal.js')
  for (const t of ['超過 Active 名單人數上限', '超過外籍球員 Active 上限']) assert.ok(modal.includes(t), `MoveModal 訊息「${t}」`)
  // 球員總數＝所有格位加總；Active 名單＝除了 NA／MINOR／IL／DL 以外的格位（板凳算 Active）
  assert.match(addDrop, /const isInactiveOrNA = \(pos\) => \['NA', 'MINOR', 'IL', 'DL'\]\.includes/)
  // 「未上場」「二軍」標示
  const players = read('src/app/league/[leagueId]/players/page.js')
  assert.match(players, /dnpIds\.has\(id\) \? '未上場' : minorIds\.has\(id\) \? '二軍' : null/)
  assert.ok(read('src/lib/shared/rosterSlots.js').includes('放在 NA 的球員不佔 Active 名單名額，數據也不列入計分'))
})

test('常見問題：選秀每 10 秒推進一次，和排程一致', () => {
  assert.equal(GUIDE_FACTS_P3.draftTickSeconds, Number(read('supabase/migrations/20261118_draft_realtime_and_autopick.sql').match(/cron\.schedule\('draft-tick', '(\d+) seconds?'/)?.[1]))
  assert.equal(CRON_JOB_INFO['draft-tick'].when, `每 ${GUIDE_FACTS_P3.draftTickSeconds} 秒`)
  assert.ok(read('src/app/league/[leagueId]/draft/page.js').includes('選秀室尚未開放'))
})

test('聯盟經理專區：選秀後鎖定的欄位與編輯設定頁、伺服器共用同一份清單，名稱與 labels.js 一致', () => {
  const page = read('src/app/league/[leagueId]/edit_league_settings/page.js')
  assert.equal(POST_DRAFT_LOCKED_FIELDS.length, 16)
  const labels = read('src/components/leagueForm/labels.js')
  for (const f of POST_DRAFT_LOCKED_FIELDS) {
    const re = new RegExp(`'${f.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}': \\{ label: '([^']+)'`)
    assert.equal(labels.match(re)?.[1], f.label, `${f.key} 的畫面名稱`)
  }
  // 選秀順序一旦產生，選秀方式、選秀時間、每次選秀時限與順位方式鎖定（規則在共用的 leagueSettingsLock.js；選秀方式 #503 P2 加入）
  assert.deepEqual([...DRAFT_ORDER_LOCKED_KEYS].sort(), ['Draft Order Type', 'Draft Type', 'Live Draft Pick Time', 'Live Draft Time'])
  assert.ok(read('src/lib/shared/guideContentPhase3.js').includes('「選秀方式」「選秀時間」「每次選秀時限」與「選秀順位方式」也會鎖定'))
  // 編輯頁與伺服器都用 shared/leagueSettingsLock.js 的同一份規則（不再各寫一份）
  assert.match(page, /isSettingLocked\(\{ status, hasDraftOrder, hasOfflineDraft, key \}\)/) // hasOfflineDraft：手動登錄已開始（#503 P4）
  assert.doesNotMatch(page, /postDraftRestrictedFields/)
  // 賽季中（含季後賽、已結束）只能改名稱，伺服器端也擋
  const route = read('src/app/api/league-settings/route.js')
  assert.match(route, /賽季進行中（或已結束）的聯盟只允許修改名稱/)
  assert.match(route, /\['in season', 'in-season', 'playoffs', 'post-season', 'finished'\]\.includes\(statusRow\?\.status\)/)
  // 選秀後與選秀順序產生後的鎖定欄位，伺服器逐欄擋（#459），教學也這麼說
  assert.match(route, /lockedSettingViolations\(/)
  const guide = read('src/lib/shared/guideContentPhase3.js')
  assert.ok(guide.includes('（伺服器也會擋）') && guide.includes('伺服器也會擋（只送出沒改動的值不受影響）'))
  // 籤表剛產生（player_id 還全是空的）就算「選秀順序已產生」（#469），教學也這麼說
  assert.ok(guide.includes('選秀順序一旦產生（不用等到開始選秀）'))
})

test('聯盟經理專區：鎖定隊伍、移出成員、角色調整的規則和程式一致', () => {
  const standings = read('src/lib/server/domains/standings/service.js')
  assert.match(standings, /只有選秀前（pre-draft）才能鎖定或解除鎖定隊伍/)
  const settingsPage = read('src/app/league/[leagueId]/league_settings/page.js')
  assert.match(settingsPage, /成員人數需要是偶數才能鎖定/)
  assert.match(settingsPage, /leagueStatus === 'pre-draft' && !hasDraftOrder/, '鎖定隊伍按鈕只在選秀前、而且還沒產生選秀順序時出現')
  assert.match(settingsPage, /canLeaveLeague\(\{ leagueStatus, isFinalized \}\) && \(/, '刪除／退出聯盟按鈕的條件與伺服器共用 memberRemoval.js 的 canLeaveLeague（選秀前且未鎖定，#474）')
  assert.match(settingsPage, /showLeaveLeagueHint\(\{ leagueStatus, isFinalized, role: currentUserRole \}\)/, '選秀後非管理員看到「不能退出」說明，而不是找不到按鈕')
  assert.match(settingsPage, /setShowDeleteMemberModal/)
  for (const t of ['管理權限', '鎖定隊伍', '產生選秀順序', '編輯設定', '將成員移出聯盟']) assert.ok(settingsPage.includes(t), `聯盟設定頁要有「${t}」`)
  // 確認視窗的說明來自共用字串（memberRemoval.js）；不要再寫回「刪除隊伍與相關資料」這類實際不會發生的後果（#460）
  assert.ok(settingsPage.includes('REMOVE_MEMBER_CONSEQUENCES') && settingsPage.includes('REMOVE_MEMBER_REINVITE_NOTE'))
  assert.match(settingsPage, /const canRemoveMember = canRemoveMemberNow\(\{ leagueStatus, isFinalized \}\)/, '移出成員鈕的條件與伺服器共用 memberRemoval.js 的 canRemoveMember（選秀前且未鎖定，說明才能寫「選秀前還沒有陣容與對戰資料」）')
  assert.ok(!/刪除他的隊伍|從所有賽程與對戰中移除/.test(settingsPage), '確認視窗不能再說會刪除隊伍或賽程')
  const removal = read('src/lib/shared/memberRemoval.js')
  assert.ok(removal.includes('立刻把成員移出聯盟') && removal.includes('只移除他的成員資格') && removal.includes('如果再次受邀，這位成員可以重新加入聯盟'))
  assert.ok(!/刪除他的隊伍|從所有賽程與對戰中移除/.test(removal), '共用說明不能再說會刪除隊伍或賽程')
  const guide = read('src/lib/shared/guideContentPhase3.js')
  assert.ok(!/移出會立刻刪除他的隊伍|把他從所有賽程與對戰中移除/.test(guide), '教學不能再說移出會刪除隊伍或賽程')
  assert.ok(guide.includes('只有選秀前、而且隊伍名單還沒鎖定時') && guide.includes('只會移除他的成員資格'), '教學要說明移出只限選秀前且只移除成員資格')
  assert.ok(guide.includes('選秀開始以後，不論是自己退出或被移出成員都不行') && guide.includes('只能請管理員把他的隊伍移轉給別人'), '教學要說明選秀後不能退出也不能移出，離開只能靠隊伍移轉（#474）')
  // 「隊伍移轉」段：規則對照原始碼（選秀後離開聯盟的唯一途徑，#474）
  const commissioner = getGuideChapter('commissioner')
  assert.ok(commissioner.sections.some((x) => x.id === 'transfer'), '聯盟經理專區要有 transfer 段（畫面的說明連結 /guide/commissioner#transfer 指向它）')
  assert.match(settingsPage, /href=\{LEAVE_LEAGUE_GUIDE_HREF\}/, '選秀後的說明連結要用 LEAVE_LEAGUE_GUIDE_HREF')
  assert.ok(removal.includes("'/guide/commissioner#transfer'"), '選秀後的說明要連到教學的隊伍移轉段')
  const transferText = commissioner.sections.find((x) => x.id === 'transfer').blocks.flatMap((b) => b.items || [b.text]).join('\n')
  const adminLeague = read('src/lib/server/domains/adminLeague/service.js')
  assert.ok(adminLeague.includes('只有聯盟的管理員或共同管理員可以執行這個操作') && transferText.includes('聯盟管理員與共同管理員'), '誰能移轉：聯盟管理員與共同管理員')
  assert.ok(adminLeague.includes('管理員不能被移轉') && transferText.includes('管理員自己的隊伍不能移轉'), '管理員自己的隊伍不能移轉')
  assert.ok(adminLeague.includes('只有聯盟管理員可以移轉副管理員的隊伍') && transferText.includes('共同管理員的隊伍只有管理員能移轉'), '共同管理員的隊伍只有管理員能移轉')
  assert.ok(adminLeague.includes('新玩家已經是這個聯盟的成員') && transferText.includes('不是這個聯盟的成員'), '接手者不能已是成員')
  assert.match(read('src/lib/server/domains/membership/service.js'), /export const TRANSFER_REQUEST_DAYS = 7\b/)
  assert.ok(transferText.includes('7 天內有效'), '請求有效天數要和 TRANSFER_REQUEST_DAYS 一致')
  for (const label of ['送出接手請求', '接受並接手隊伍', '婉拒']) assert.ok(settingsPage.includes(label) || read('src/app/transfer/[requestId]/page.js').includes(label), `畫面要有「${label}」`)
  // 移轉在「選秀進行中」不能做（#477／#478），其他狀態都可以：教學寫的被擋狀態必須等於 teamTransfer.js 實際擋的狀態
  assert.equal(tt.TRANSFER_BLOCKED_STATUS, 'drafting now')
  const allStatuses = ['pre-draft', 'drafting now', 'post-draft & pre-season', 'in season', 'playoffs', 'finished']
  const blocked = allStatuses.filter((st) => tt.transferBlock({ leagueStatus: st }))
  assert.deepEqual(blocked, ['drafting now'], '只有選秀進行中會被擋（其他狀態都可以移轉）')
  assert.ok(transferText.includes('選秀進行中不能移轉'), '教學要寫選秀進行中不能移轉')
  assert.ok(transferText.includes('選秀前、選秀後（開季前）、賽季中、季後賽都可以移轉'), '教學要寫其餘狀態都可以移轉')
  assert.ok(!transferText.includes('沒有聯盟狀態的限制'), '教學不能再寫移轉沒有聯盟狀態的限制')
  assert.ok(!/選秀進行中[^。]*都可以。/.test(transferText.replace('選秀前、選秀後（開季前）、賽季中、季後賽都可以移轉', '')), '教學不能再說選秀進行中也可以移轉')
  // 教學引用的訊息與三個入口：接受端的訊息要真的存在，伺服器三個入口都呼叫同一個檢查
  assert.ok(transferText.includes(tt.TRANSFER_ACCEPT_DURING_DRAFT_ERROR), '教學引用的接受端訊息要等於 teamTransfer.js 的字串')
  const membershipSrc = read('src/lib/server/domains/membership/service.js')
  assert.equal((membershipSrc.match(/await assertTransferAllowed\(/g) || []).length, 3, '送出請求、接受請求、直接移轉三個入口都要檢查')
  assert.match(membershipSrc, /assertTransferAllowed\(r\.league_id, \{ forRecipient: true \}\)/, '接受請求時要重新檢查，且用接手者看得懂的訊息')
  assert.ok(read('src/app/transfer/[requestId]/page.js').includes('接受並接手隊伍'), '接手請求頁要有「接受並接手隊伍」')
  // 資料庫函式本身沒有聯盟狀態檢查（維護者決定先不加；教學不能寫成資料庫也會擋）
  for (const f of ['supabase/migrations/20270127_transfer_league_manager.sql', 'supabase/migrations/20270155_league_transfer_requests.sql']) {
    assert.ok(!/league_statuses/.test(read(f)), `${f} 不看聯盟狀態（檢查在應用層）`)
  }
  const m = read('src/lib/server/domains/membership/service.js')
  assert.match(m, /只有管理員可以移除共同管理員/)
  assert.match(m, /管理員不能退出聯盟，如要結束請刪除整個聯盟/)
  assert.match(m, /不能修改自己的角色/)
  assert.match(m, /不能變更管理員的角色/)
  assert.match(m, /只有管理員可以調整共同管理員的角色/)
  assert.match(m, /無法指定為管理員：每個聯盟只有一位管理員|每個聯盟只能有一位管理員/)
  assert.ok(read('src/components/overview/JoinRequestsPanel.js').includes('加入審核'))
  assert.ok(read('src/components/leagueForm/labels.js').includes("hint: '邀請連結裡的邀請碼每天（台灣日期）自動更新一次"))
})
