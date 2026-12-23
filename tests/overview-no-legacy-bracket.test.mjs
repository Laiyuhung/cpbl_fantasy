// 聯盟總覽不再出現舊版對戰圖（PlayoffTreeDiagram）：新版對戰圖（PlayoffBracket，資料來自 playoff_plan）是總覽唯一的季後賽對戰圖；
// 舊版的和歷史賽季頁的季後賽分頁是同一份資料，總覽不該再重複出現。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const page = readFileSync(new URL('../src/app/league/[leagueId]/page.js', import.meta.url), 'utf8')

test('總覽頁沒有舊版對戰圖元件或它的資料抓取', () => {
  assert.ok(!page.includes('PlayoffTreeDiagram'), '不能再有 PlayoffTreeDiagram')
  assert.ok(!page.includes('getPlayoffMatchups'), '舊版對戰圖專用的 playoff-matchups 抓取也一併移除')
  assert.ok(!page.includes('playoffBrackets'), '不再依 league_playoff_bracket 的舊資料決定要不要畫對戰圖')
})

test('總覽的季後賽對戰圖只由新版 PlayoffBracket 渲染，且只在 newBracket 成立時顯示', () => {
  assert.match(page, /showBracket && newBracket && <PlayoffBracket plan=\{playoffPlan\}/)
  assert.ok(!/showBracket && !newBracket/.test(page), '不能有「沒有新版就退回舊版」的分支')
  assert.match(page, /leagueStatus === 'finished' && newBracket/, '已結束的聯盟也只看新版（舊聯盟請到歷史賽季）')
})
