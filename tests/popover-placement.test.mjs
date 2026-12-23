// 浮出視窗定位（placePopover）：視窗再矮、再窄、按鈕在邊緣，面板都完整落在視窗內；內容多時限制高度（由面板自己捲動）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { placePopover, POPOVER_MARGIN as M } from '../src/lib/client/popoverPlacement.js'

const rectAt = (x, y, w = 18, h = 18) => ({ left: x, right: x + w, top: y, bottom: y + h, width: w, height: h })
// 面板的實際邊界：往下開 top～top+maxHeight；往上開 bottom 距離視窗底部
const bounds = (pos, vh) => (pos.above ? { top: vh - pos.bottom - pos.maxHeight, bottom: vh - pos.bottom } : { top: pos.top, bottom: pos.top + pos.maxHeight })
const insideViewport = (pos, vw, vh) => {
  const b = bounds(pos, vh)
  return pos.left >= M && pos.left + pos.width <= vw - M && b.top >= M - 0.001 && b.bottom <= vh - M + 0.001
}

test('一般桌面：置中在按鈕下方、寬 288、往下開', () => {
  const pos = placePopover({ rect: rectAt(500, 300), viewportW: 1440, viewportH: 900 })
  assert.equal(pos.above, false); assert.equal(pos.width, 288)
  assert.equal(pos.left, 500 + 9 - 144); assert.equal(pos.top, 318 + 8)
  assert.ok(insideViewport(pos, 1440, 900))
})

test('按鈕在視窗右邊緣／左邊緣：水平位置夾在視窗內', () => {
  const right = placePopover({ rect: rectAt(1425, 300), viewportW: 1440, viewportH: 900 })
  assert.equal(right.left, 1440 - 288 - M)
  const left = placePopover({ rect: rectAt(2, 300), viewportW: 1440, viewportH: 900 })
  assert.equal(left.left, M)
})

test('極窄視窗（260）：面板寬度縮到視窗內，left 不會是負的', () => {
  const pos = placePopover({ rect: rectAt(150, 300), viewportW: 260, viewportH: 640 })
  assert.equal(pos.width, 260 - 2 * M)
  assert.ok(pos.left >= M)
  assert.ok(insideViewport(pos, 260, 640))
  const tiny = placePopover({ rect: rectAt(10, 100), viewportW: 120, viewportH: 600 })
  assert.ok(tiny.left >= M && tiny.width >= 120 - 0) // 再窄也不會出現負的 left
})

test('下方空間不夠、上方比較寬 → 往上開，而且高度限制在上方可用空間內', () => {
  const pos = placePopover({ rect: rectAt(300, 700), viewportW: 800, viewportH: 800 })
  assert.equal(pos.above, true)
  assert.ok(pos.maxHeight <= 700 - 8 - M)
  assert.ok(insideViewport(pos, 800, 800))
})

test('矮視窗（高 260、按鈕在中間）：高度被限制，面板上下緣都在視窗內（不再被切掉）', () => {
  for (const y of [20, 120, 200]) {
    const pos = placePopover({ rect: rectAt(150, y), viewportW: 390, viewportH: 260 })
    assert.ok(insideViewport(pos, 390, 260), 'y=' + y + ' 面板必須完整落在視窗內：' + JSON.stringify(pos))
    assert.ok(pos.maxHeight <= 260 - 2 * M)
  }
})

test('下方空間夠就往下開（即使上方更寬）', () => {
  const pos = placePopover({ rect: rectAt(300, 400), viewportW: 800, viewportH: 900 })
  assert.equal(pos.above, false)
  const pos2 = placePopover({ rect: rectAt(300, 650), viewportW: 800, viewportH: 900 }) // 下方 ≈ 216 < 240、上方更大 → 往上
  assert.equal(pos2.above, true)
})
