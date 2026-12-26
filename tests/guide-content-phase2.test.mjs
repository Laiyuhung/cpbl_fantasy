import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// #418 使用教學第 2 期（章節 7–10：Waiver、交易、對戰與計分、排名與同分判定）。
// 結構、連結、公開路徑、「」引用的畫面文字由 tests/guide-content.test.mjs 對全部章節一起檢查；
// 這裡檢查「這四章寫的規則和數字」有沒有和程式、資料庫函式對得上（改了規則，這裡就會失敗，提醒回來改教學）。
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const num = (src, re) => Number(src.match(re)?.[1])

const { GUIDE_CHAPTERS, GUIDE_UPCOMING, getGuideChapter } = await import('../src/lib/shared/guideContent.js')
const { GUIDE_FACTS_P2, GUIDE_DEFAULTS_P2 } = await import('../src/lib/shared/guideContentPhase2.js')
const { WAIVER_FAIL_REASONS, waiverStatusText } = await import('../src/lib/shared/waiver.js')
const { tieBreakSteps, TIE_RECURSION } = await import('../src/lib/shared/tieBreakSteps.js')
const { CRON_JOB_INFO } = await import('../src/lib/shared/cronJobInfo.js')

const P2_SLUGS = ['waiver', 'trades', 'matchups', 'standings']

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

test('第 2 期四章接在第 1 期之後，目錄的「即將推出」不再列已經寫完的主題', () => {
  const slugs = GUIDE_CHAPTERS.map((c) => c.slug)
  assert.deepEqual(slugs.slice(6, 10), P2_SLUGS)
  assert.deepEqual(slugs.slice(0, 6), ['account', 'glossary', 'join-league', 'create-league', 'draft', 'roster'])
  assert.ok(!GUIDE_UPCOMING.some((t) => /Waiver|交易|對戰|排名/.test(t)), '已寫的主題不該還列在「即將推出」')
  assert.ok(!GUIDE_UPCOMING.includes('季後賽'), '第 3 期的章節寫完後，也不該還列在「即將推出」')
})

test('Waiver：時間與天數的規則和排程、資料庫函式、伺服器程式一致', () => {
  const F = GUIDE_FACTS_P2
  assert.equal(F.waiverCycleMinutes, num(read('supabase/migrations/20261213_run_waiver_cycle.sql'), /cron\.schedule\('waiver-cycle', '\*\/(\d+) \* \* \* \*'/))
  assert.equal(CRON_JOB_INFO['waiver-cycle'].when, `每 ${F.waiverCycleMinutes} 分鐘`)
  const cycle = read('supabase/migrations/20270136_waiver_trade_settlement.sql')
  assert.equal(F.waiverClearHour, num(cycle, /extract\(hour from now\(\) at time zone 'Asia\/Taipei'\) >= (\d+)/))
  // 解凍日 ＝ 釋出當天 ＋ Waiver 天數 ＋ 1：三條路徑（直接 Drop、加＋丟、Waiver 申請成功時的 Drop）一致
  assert.equal(F.waiverOffsetDays, num(read('src/lib/server/domains/roster/addDrop.js'), /waiverDays > 0 \? waiverDays \+ (\d+) : 0/))
  assert.equal(F.waiverOffsetDays, num(read('src/lib/server/domains/roster/service.js'), /waiverDays > 0 \? waiverDays \+ (\d+) : 0/))
  assert.equal(F.waiverOffsetDays, num(read('supabase/migrations/20270139_acquisition_window.sql'), /_today \+ \(_waiver_setting_days \+ (\d+)\)/))
  // 選秀後：沒被選走的球員全部進 Waiver，解凍日＝今天 ＋ 選秀後天數 ＋ 1
  assert.equal(F.waiverOffsetDays, num(read('supabase/migrations/20261206_draft_roster_layout.sql'), /\(NOW\(\) AT TIME ZONE 'Asia\/Taipei'\)::DATE \+ \(_unfreeze_days \+ (\d+)\)/))
})

test('Waiver：處理順序、成功後順位、重複申請、Drop 去向的說明和資料庫函式一致', () => {
  const sql = read('supabase/migrations/20270139_acquisition_window.sql')
  assert.match(sql, /ORDER BY wp\.league_id, wp\.rank ASC/, '依 Waiver 順位由小到大輪流')
  assert.match(sql, /ORDER BY personal_priority ASC/, '同一位玩家依自己的優先順序一筆一筆試')
  assert.match(sql, /EXIT; -- 🌟 關鍵公平機制/, '每位玩家每輪最多成功一筆')
  assert.match(sql, /COALESCE\(MAX\(rank\), 0\) \+ 1[\s\S]{0,200}UPDATE waiver_priority SET rank = _new_rank/, '成功後順位排到最後')
  assert.match(sql, /status = 'Fail \(Low Priority\)'[\s\S]{0,200}player_id = _rec\.player_id AND status = 'pending'/, '同一位球員其他申請失敗')
  assert.match(sql, /IF _waiver_setting_days > 0 THEN[\s\S]{0,300}status = 'Waiver'[\s\S]{0,200}DELETE FROM league_player_ownership/, '成功時指定 Drop 的球員：有 Waiver 天數進 Waiver、否則直接 FA')
  assert.match(sql, /transaction_type IN \('ADD', 'WAIVER ADD'\)/, '每週 Add 次數：直接加入與 Waiver 成功都算，Drop 與交易不算')
  // 初始順位：選秀第 1 輪順位倒序
  assert.match(read('supabase/migrations/20261206_draft_roster_layout.sql'), /ROW_NUMBER\(\) OVER \(ORDER BY dp\.pick_number DESC\)/)
  // 同日加入再 Drop、Waiver 天數 0：直接回 FA
  assert.match(read('src/lib/server/domains/roster/addDrop.js'), /if \(isSameDay \|\| waiverDays === 0\)/)
  assert.match(read('src/lib/server/domains/roster/service.js'), /acquiredStr === todayStr \|\| waiverDays === 0/)
})

test('Waiver：申請結果表涵蓋全部失敗原因（新增原因時要記得補教學）', () => {
  const text = allText('waiver')
  for (const status of Object.keys(WAIVER_FAIL_REASONS).map((k) => `Fail (${k})`)) {
    assert.ok(text.includes(waiverStatusText(status)), `教學沒有說明：${waiverStatusText(status)}`)
  }
  assert.ok(text.includes(waiverStatusText('Success')) && text.includes(waiverStatusText('pending')))
})

test('交易：期限、否決門檻、可見時間、取消原因和程式、資料庫函式一致', () => {
  const F = GUIDE_FACTS_P2
  assert.equal(F.tradeCycleMinutes, num(read('supabase/migrations/20261214_consolidate_cron_jobs.sql'), /cron\.schedule\('trade-cycle', '\*\/(\d+) \* \* \* \*'/))
  assert.equal(CRON_JOB_INFO['trade-cycle'].when, `每 ${F.tradeCycleMinutes} 分鐘`)
  const svc = read('src/lib/server/domains/trade/service.js')
  assert.equal(F.tradeHistoryHours, num(svc, /fortyEightHoursAgo = new Date\(Date\.now\(\) - (\d+) \* 60 \* 60 \* 1000\)/))
  assert.equal(F.maxTradePlayersPerSide, num(read('src/lib/shared/tradeValidation.js'), /MAX_TRADE_PLAYERS_PER_SIDE = (\d+)/))
  // 審核期＝對方接受後的「否決期限」天數（1–3 天）；不審核時沒有期限
  assert.match(svc, /daysMatch\[1\]\) \* 24/)
  assert.match(svc, /process_at: processAt/)
  // 否決門檻：聯盟投票時，否決票數 ≥ 聯盟成員數 × 比例
  const sql = read('supabase/migrations/20270136_waiver_trade_settlement.sql')
  assert.match(sql, /IF _trade\.trade_review = 'League votes' THEN[\s\S]{0,400}_total_members \* \(NULLIF/)
  assert.match(sql, /IF _veto_count >= _reject_threshold THEN[\s\S]{0,120}status = 'vetoed'/)
  // 交易的雙方不能否決自己的交易；管理員審核時只有管理員看得到否決鈕
  assert.match(read('src/lib/shared/tradeVeto.js'), /交易的雙方不能否決自己的交易/) // #452：否決規則搬到 tradeVeto.js
  assert.match(read('src/components/MyTradesModal.js'), /tradeReviewSetting === 'Commissioner reviews'\) \{\s*canVote = viewerRole === 'Commissioner'/)
  // 取消原因：畫面上的每一種「已取消：…」都要在教學的表格裡，資料庫也真的會寫這些狀態
  const modal = read('src/components/MyTradesModal.js')
  const labels = [...modal.matchAll(/'(?:cancelled|auto canceled) - [^']+': '(已取消：[^']+)'/g)].map((m) => m[1])
  assert.equal(labels.length, 4)
  const text = allText('trades')
  for (const l of labels) assert.ok(text.includes(l), `交易章沒有說明：${l}`)
  for (const st of ['cancelled - ownership changed', 'cancelled - Major on NA', 'cancelled - roster limit exceeded', 'auto canceled - deadline past', 'vetoed', 'processed']) {
    assert.ok(sql.includes(`'${st}'`), `process_accepted_trades 沒有 ${st}`)
  }
})

test('交易：管理員審核的否決規則（只有 Commissioner、立即取消、沒否決照常成立）和程式、資料庫函式一致（#452）', async () => {
  const { VETO_ROLES_BY_RULE, vetoPlan } = await import('../src/lib/shared/tradeVeto.js')
  // 只有 Commissioner 可否決，不含共同管理員；聯盟投票沒有角色限制
  assert.deepEqual(VETO_ROLES_BY_RULE['Commissioner reviews'], ['Commissioner'])
  assert.equal(VETO_ROLES_BY_RULE['League votes'], undefined)
  const base = { reviewRule: 'Commissioner reviews', userId: 'u', initiatorId: 'a', recipientId: 'b', votes: [] }
  assert.equal(vetoPlan({ ...base, role: 'Commissioner' }).mode, 'commissioner', '管理員否決＝立即取消')
  assert.equal(vetoPlan({ ...base, role: 'Co-Commissioner' }).error?.status, 403)
  assert.equal(vetoPlan({ ...base, reviewRule: 'League votes', role: 'Manager' }).mode, 'vote', '聯盟投票＝投一票等排程結算')
  assert.equal(vetoPlan({ ...base, reviewRule: 'No review', role: 'Commissioner' }).error?.status, 400, '不審核沒有否決功能')
  // 立即否決：條件式把 accepted 改成 vetoed；資料庫排程履行前會鎖住並重新確認仍是 accepted
  const repo = read('src/lib/server/domains/trade/repo.js')
  assert.match(repo, /status: 'vetoed'[\s\S]{0,200}\.eq\('status', 'accepted'\)/)
  assert.match(read('supabase/migrations/20270165_commissioner_veto.sql'), /status = 'accepted' FOR UPDATE/)
  // 畫面：管理員審核的確認視窗文字、否決鈕只給 Commissioner 看
  const modal = read('src/components/MyTradesModal.js')
  assert.ok(modal.includes('管理員否決後，這筆交易會立即取消。'))
  assert.ok(modal.includes("'確認否決'") && modal.includes("'投否決票'"))
  // 教學的說法
  const text = allText('trades')
  assert.ok(text.includes('不含共同管理員') && text.includes('立即取消') && text.includes('管理員沒有否決的話，審核期結束後的下一輪排程會照常成立'))
  assert.ok(text.includes('預計執行時間'), '預計執行時間是最早的時間')
  assert.ok(text.includes('管理員按了否決'), '已否決的兩種來源')
})

test('對戰與計分：排程時間、即時數據的更新頻率、權重範圍和來源一致', () => {
  const F = GUIDE_FACTS_P2
  assert.equal(CRON_JOB_INFO['matchup-rollover'].when, `每天 ${F.matchupRolloverTime}`)
  assert.equal(CRON_JOB_INFO['update-matchup-scores-job'].when, '每小時整點')
  const bar = read('src/components/BoxModeBar.js')
  assert.ok(bar.includes(`賽前 ${F.boxPollPre}／比賽中 ${F.boxPollLive}／賽後 ${F.boxPollPost}／暫停 ${F.boxPollStalled} 分鐘`), 'BoxModeBar 的更新頻率說明')
  assert.match(read('src/lib/shared/scoringTypes.js'), new RegExp(`可設 ${F.weightMin} 到 ${F.weightMax}`))
  assert.ok(GUIDE_DEFAULTS_P2.minInnings && Number(GUIDE_DEFAULTS_P2.minInnings) > 0)
  // 即時數據只有「今天落在這一週」才能用
  assert.ok(read('src/app/league/[leagueId]/matchups/page.js').includes('只有「今天落在這一週」才能使用即時數據。'))
})

test('排名：勝率、勝差的算法和資料庫、頁面一致；同分規則與戰績表說明視窗是同一份資料', () => {
  const sql = read('supabase/migrations/20270117_standings_tiebreak.sql')
  assert.match(sql, /\(COALESCE\(cr\.wins, 0::numeric\) \+ 0\.5 \* COALESCE\(cr\.ties, 0::bigint\)::numeric\) \/ \(/, '勝率＝（勝＋0.5×和）÷（勝＋敗＋和）')
  assert.match(sql, /WHEN \(COALESCE\(cr\.wins, 0::numeric\) \+ COALESCE\(cr\.losses, 0::numeric\) \+ COALESCE\(cr\.ties, 0::bigint\)::numeric\) = 0::numeric THEN 0\.000/)
  const page = read('src/app/league/[leagueId]/page.js')
  assert.match(page, /\(\(leaderRecord\.wins - parsed\.wins\) \+ \(parsed\.losses - leaderRecord\.losses\)\) \/ 2/, '勝差公式')
  // 同分規則：戰績表的說明視窗直接用共用資料，不另外抄一份
  const standings = read('src/components/overview/StandingsSection.js')
  assert.match(standings, /import \{ tieBreakSteps, TIE_RECURSION \} from '@\/lib\/shared\/tieBreakSteps'/)
  assert.doesNotMatch(standings, /function tieBreakSteps/, '戰績表不該自己再定義一份同分規則')
  const guide = allText('standings')
  for (const type of ['Head-to-Head', 'Head-to-Head One Win', 'Head-to-Head Fantasy Points']) {
    assert.equal(tieBreakSteps(type).length, 3)
  }
  for (const s of tieBreakSteps('Head-to-Head')) assert.ok(guide.includes(s.text), `教學少了：${s.text}`)
  assert.ok(guide.includes(TIE_RECURSION.lead) && guide.includes(TIE_RECURSION.example))
  // 資料庫排名真的是 對戰 → 上一週淨分 → 抽籤
  const iH2h = sql.indexOf('standings_tb_sides')
  assert.ok(iH2h > 0 && /tiebreak_lot/.test(sql), '資料庫用同一套規則（對戰、淨分、籤號）')
})
