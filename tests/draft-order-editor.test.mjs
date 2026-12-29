import test from 'node:test'
import assert from 'node:assert/strict'
import { loadRenderer } from './helpers/render-component.mjs'

// #519-3：DraftOrderEditor 元件本身的 canEdit 沒有單元測試（頁面傳入 canEdit 有測試，但把元件內的 `canEdit &&` 拿掉時測試不會失敗）。
// 這裡真的渲染元件：canEdit 為 false 時不能出現「調整順位」按鈕；為 true 時才有。
const { render } = await loadRenderer('components/league/DraftOrderEditor.js', {
  stubs: {
    '@/lib/client/api/draft': 'export const reorderDraft = async () => ({})',
    '@/lib/client/currentUser': 'export const getMyManagerId = () => "me"',
    '@/lib/client/clientError': 'export const errMsg = (e) => String(e && e.message || e)',
  },
})

const firstRound = [
  { manager_id: 'a', nickname: '甲' },
  { manager_id: 'b', nickname: '乙' },
  { manager_id: 'c', nickname: '丙' },
]
const props = { leagueId: 'L1', firstRound, orderType: 'snake', decided: false }

test('canEdit 為 true：顯示「調整順位」按鈕', () => {
  const html = render({ ...props, canEdit: true })
  assert.match(html, /data-testid="draft-order-edit"/)
  assert.match(html, /調整順位/)
})

test('canEdit 為 false：不顯示「調整順位」按鈕，順序預覽仍然顯示', () => {
  const html = render({ ...props, canEdit: false })
  assert.doesNotMatch(html, /data-testid="draft-order-edit"/)
  assert.doesNotMatch(html, />調整順位</)
  assert.equal((html.match(/data-testid="draft-order-row"/g) || []).length, 3)
  assert.match(html, /甲/)
  assert.match(html, /乙/)
  assert.match(html, /丙/)
})

test('canEdit 沒傳（undefined）也不顯示「調整順位」按鈕', () => {
  const html = render({ ...props })
  assert.doesNotMatch(html, /data-testid="draft-order-edit"/)
})

test('預覽標題依「是否已由管理員調整」顯示，與 canEdit 無關', () => {
  assert.match(render({ ...props, canEdit: false, decided: false }), /選秀順序（隨機產生）/)
  assert.match(render({ ...props, canEdit: false, decided: true }), /選秀順序（管理員已調整）/)
})

test('平常（沒有進入編輯）不顯示上移／下移與儲存按鈕', () => {
  const html = render({ ...props, canEdit: true })
  assert.doesNotMatch(html, /draft-order-up-/)
  assert.doesNotMatch(html, /draft-order-down-/)
  assert.doesNotMatch(html, /data-testid="draft-order-save"/)
})
