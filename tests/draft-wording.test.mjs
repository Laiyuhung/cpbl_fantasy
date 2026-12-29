import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// #519：選秀順位方式的用字與說明。全站只用「S型」（前後不加空格，不寫「蛇形」「蛇行」「S 型」）；
// 說明不能誤導：手動產生與選秀開始前 12 小時系統自動產生，第 1 輪都是隨機排列，並照聯盟的選秀順位方式（#511、#525）。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(js|mjs)$/.test(name)) out.push(full)
  }
  return out
}

test('全站（src）的 S型 前後不加空格：不出現「依 S型」「S型 之後」「S 型」', () => {
  const bad = []
  for (const file of walk(path.join(ROOT, 'src'))) {
    const text = readFileSync(file, 'utf8')
    if (/[一-鿿）」，、；：。] S型|S型 [一-鿿（「，、；：。]|S 型/.test(text)) bad.push(path.relative(ROOT, file))
  }
  assert.deepEqual(bad, [])
})

test('調整順位提示（DraftOrderEditor）寫「依S型連動」，沒有多餘的空格', () => {
  const editor = read('src/components/league/DraftOrderEditor.js')
  assert.match(editor, /其他輪會依S型連動/)
  assert.doesNotMatch(editor, /依 S型/)
})

test('產生選秀順序的說明：順序方式沒有重複的「（順序）」括號', () => {
  const page = read('src/app/league/[leagueId]/league_settings/page.js')
  assert.doesNotMatch(page, /每一輪都照同一個順序（順序）/)
  assert.match(page, /第 1 輪的順位隨機決定，之後每一輪都照同一個順序。/)
})

test('盟主決定尚未產生順序時的說明不誤導：手動產生與自動產生的第 1 輪都先隨機排列，不再寫依加入先後（#511、#525）', () => {
  const page = read('src/app/league/[leagueId]/league_settings/page.js')
  assert.doesNotMatch(page, /先隨機產生第 1 輪的順位/)
  assert.match(page, /按「產生選秀順序」時，第 1 輪會先隨機排列（預設S型），產生後盟主可以自己調整第 1 輪的順序，之後各輪依S型。/)
  assert.doesNotMatch(page, /第 1 輪依加入先後/)
  const guide = read('src/lib/shared/guideContent.js')
  assert.match(guide, /按下時系統會把成員隨機排出第 1 輪的順位（選秀開始前 12 小時由系統自動產生的，第 1 輪也是隨機的，見下方說明）/)
  assert.match(guide, /自動產生會照聯盟設定的選秀順位方式/)
  assert.doesNotMatch(guide, /依加入聯盟的先後排列/)
  assert.doesNotMatch(guide, /第 1 輪依加入先後/)
})

test('產生順序 route 的註解不再寫「隨機蛇形順位」，改成依聯盟的選秀順位方式', () => {
  const route = read('src/app/api/league/[leagueId]/draft/init/route.js')
  assert.doesNotMatch(route, /隨機蛇形/)
  assert.match(route, /依聯盟的選秀順位方式（S型／順序／盟主決定）產生/)
})
