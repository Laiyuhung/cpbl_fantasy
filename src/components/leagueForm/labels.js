// 建立／編輯聯盟表單的「顯示用」文字。
// 只影響畫面：存進資料庫的永遠是原本的英文鍵與值（例如 'Live Draft'、'August 7, 2026'）。

import { SCORING_TYPE_INFO } from '@/lib/shared/scoringTypes'
import { parsePlayoffConfig } from '@/lib/shared/playoffConfigText'
import { DRAFT_ORDER_LABELS } from '@/lib/shared/draftSequence'

export const SECTION_META = {
  general: { title: '基本設定', desc: '聯盟名稱、選秀方式、隊伍數與計分方式' },
  acquisitions: { title: '異動限制', desc: '交易截止日與每週 Add 次數' },
  waivers: { title: 'Waiver 設定', desc: '球員被 Drop 後多久才能被加入，以及 NA 格的加入規則' },
  trading: { title: '交易設定', desc: '交易要不要審核、誰可以否決' },
  roster: { title: '陣容設定', desc: '各守位格數、外籍球員與投球局數限制' },
  scoring: { title: '計分設定', desc: '開始計分日與要計算的打者、投手數據' },
  playoffs: { title: '季後賽設定', desc: '晉級隊數、開始日期與排名規則' },
  league: { title: '聯盟可見度', desc: '是否公開，以及誰可以邀請新成員' },
}

export const FIELD_META = {
  'League Name': { label: '聯盟名稱', hint: '之後仍可隨時修改' },
  'Draft Type': { label: '選秀方式' },
  'Draft Order Type': { label: '選秀順位方式', hint: 'S型：奇數輪由第 1 順位排到最後、偶數輪反過來；順序：每輪都是同一個順序；盟主決定：每一輪都由盟主排（可一鍵帶入S型或順序），盟主沒排就預設S型。產生選秀順序後就不能修改' },
  'Live Draft Pick Time': { label: '每次選秀時限', hint: '輪到的玩家超過時間會自動選秀' },
  'Manual Draft Deadline': { label: '登錄期限', hint: '手動登錄用：只選日期，當天 23:59 截止。最晚是開始計分日前 2 天；選秀後 Waiver 期間較長時再往前，讓 Waiver 在開始計分日前解凍。過了期限仍可登錄，只會提醒。' },
  'Live Draft Time': { label: '選秀時間', hint: '必須距離現在至少 48 小時，且比開季早 2 天以上。時間只能選整點或半點，同一時段最多 2 個聯盟選秀。' },
  'Max Teams': { label: '隊伍數' },
  'Scoring Type': { label: '計分方式', hint: '點旁邊的 i 可以看三種計分方式的差別' },
  'Trade Deadline': { label: '交易截止日', hint: '這天之後不能再交易，包含已經接受的交易（尚未正式成立）也不會履行' },
  'Max Acquisitions per Week': { label: '每週最多 Add 次數', hint: '每隊每週能從 FA／Waiver 加入球員的次數' },
  'Waiver Players Time': { label: 'Waiver 期間', hint: '球員被 Drop 後，要先經過這段時間才能被自由加入。設定 0 天＝沒有 Waiver，只要有人釋出，就能馬上以 FA 資格 Add' },
  'Allow non-major players from waivers or free agents to be added directly to the NA slot': {
    label: '允許直接加入 NA 格',
    hint: '開啟後，從 Waiver 或 FA 加入的非一軍球員可以直接放進 NA 格（NA 格有空位時）。',
  },
  'Post Draft Waiver Time': { label: '選秀後 Waiver 期間', hint: '選秀結束後，被 Drop 的球員要等多久才開放加入' },
  'Trade Review': { label: '交易審核方式' },
  'Trade Reject Time': { label: '否決期限', hint: '交易成立後，在這段時間內可以被否決' },
  'Trade Reject percentage needed': { label: '否決所需比例', hint: '聯盟投票時，達到這個比例的玩家反對，交易就會被否決' },
  'Min Innings pitched per team per week': { label: '每週最低投球局數', hint: '每隊每週至少要投到的局數' },
  'Foreigner On Team Limit': { label: '外籍球員名單上限', hint: '名單上外籍球員的總數上限（包含 NA 格）' },
  'Foreigner Active Limit': { label: '外籍球員 Active 上限', hint: 'Active 名單（全部位置，排除 NA 格）最多可放幾位外籍球員，不能超過名單上限' },
  'Roster Positions': { label: '陣容守位', hint: '每個守位的格數。除了 NA 格以外的位置（含板凳）都算「Active」，合計最多 25 格；NA 格只能放非一軍球員。' },
  'Start Scoring On': { label: '開始計分日', hint: '必須是未來的日期' },
  'Batter Stat Categories': { label: '打者數據項目', hint: '至少選一項' },
  'Pitcher Stat Categories': { label: '投手數據項目', hint: '至少選一項' },
  'Playoffs': { label: '季後賽規模', hint: '晉級隊數不能超過隊伍數' },
  'Playoffs start': { label: '季後賽開始日' },
  'Playoff/ranking Tie-Breaker': { label: '同分排名規則', hint: '只有季後賽會使用；例行賽有和局，不套用這個規則' },
  'Playoff Reseeding': { label: '季後賽重新排種', hint: '開啟後，每一輪結束都會依種子重新配對' },
  'Lock Eliminated Teams': { label: '鎖定已淘汰隊伍', hint: '被淘汰的隊伍不能再 Add、Drop、申請 Waiver，也不能提出或回應交易（換先發、板凳不受影響）' },
  'Make League Publicly Viewable': { label: '公開聯盟', hint: '開啟後，任何人都能在公開聯盟頁看到並加入這個聯盟' },
  'Public Join Approval': { label: '加入需管理員審核', hint: '只對「從公開聯盟頁加入」的人有效：開啟後，要等聯盟管理員或共同管理員核准才會成為成員；用邀請連結加入的人不需要審核（待審名單在聯盟首頁的「加入審核」）' },
  'Invite Permissions': { label: '邀請權限', hint: '邀請連結裡的邀請碼每天（台灣日期）自動更新一次，過期的舊連結不能用；公開加入不受影響' },
}

export const fieldLabel = (key) => FIELD_META[key]?.label || key
export const fieldHint = (key) => FIELD_META[key]?.hint || null

const MONTHS = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 }

const EXACT = {
  'Live Draft': '線上即時選秀',
  'Manual Entry': '手動登錄',
  snake: DRAFT_ORDER_LABELS.snake,
  linear: DRAFT_ORDER_LABELS.linear,
  commissioner: DRAFT_ORDER_LABELS.commissioner,
  'Head-to-Head': SCORING_TYPE_INFO['Head-to-Head'].full,
  'Head-to-Head One Win': SCORING_TYPE_INFO['Head-to-Head One Win'].full,
  'Head-to-Head Fantasy Points': SCORING_TYPE_INFO['Head-to-Head Fantasy Points'].full,
  'No trade deadline': '無交易截止日',
  'No maximum': '不限',
  'No limit': '不限',
  'No playoffs': '無季後賽',
  'League votes': '聯盟投票',
  'Commissioner reviews': '管理員審核',
  'No review': '不審核',
  'Higher seed wins': '種子較高者勝',
  'Head-to-head': '直接對戰成績',
  'Commissioner Only': '僅管理員',
  'Managers can invite': '所有玩家都能邀請',
  'Yes': '是',
  'No': '否',
}

// 把資料庫用的值轉成畫面上的中文；認不得的原樣顯示。
export function optionLabel(key, value) {
  if (value === undefined || value === null || value === '') return value
  const v = String(value)
  if (key === 'Batter Stat Categories' || key === 'Pitcher Stat Categories') return v
  if (EXACT[v]) return EXACT[v]
  let m
  if ((m = v.match(/^(\d+) Seconds?$/))) return `${m[1]} 秒`
  if ((m = v.match(/^(\d+) Minutes?$/))) return `${m[1]} 分鐘`
  if ((m = v.match(/^(\d+) days?$/))) return `${m[1]} 天`
  if ((m = v.match(/^([A-Za-z]+) (\d+), (\d{4})$/)) && MONTHS[m[1]]) return `${m[3]}/${MONTHS[m[1]]}/${m[2]}`
  if ((m = v.match(/^(\d{4})\.(\d+)\.(\d+)$/))) return `${m[1]}/${m[2]}/${m[3]}`
  const playoffCfg = parsePlayoffConfig(v)
  if (playoffCfg) return `${playoffCfg.teams} 隊・${playoffCfg.weeks} 週`
  return v
}

export const STATUS_LABELS = {
  'pre-draft': '選秀前',
  'drafting now': '選秀中',
  'post-draft & pre-season': '選秀後・開季前',
  'pre-season': '開季前',
  'in season': '賽季中',
  'in-season': '賽季中',
  'playoffs': '季後賽',
  'post-season': '季後賽',
  'finished': '已結束',
}

// 驗證訊息（程式內是英文）轉成畫面上的中文
const ERROR_MAP = {
  'Active (non-NA) positions cannot exceed 25': 'Active 格（不含 NA）合計不能超過 25 格',
  'NA slots cannot exceed 5': 'NA 格最多 5 格',
  'At least one active (non-NA) roster position is required': '至少要有一個 Active 格（不含 NA）',
  'At least one Batter Stat Category is required': '至少要選一項打者數據',
  'At least one Pitcher Stat Category is required': '至少要選一項投手數據',
  'Start Scoring On must be a future date': '開始計分日必須是未來的日期',
  'Start Scoring On has an invalid date': '開始計分日不是有效的日期',
  'Start Scoring On has invalid format': '開始計分日格式不正確',
  'Start Scoring On must be in YYYY.M.D format': '開始計分日格式必須是 YYYY.M.D',
  'Live Draft Time must be at least 48 hours from now': '選秀時間必須距離現在至少 48 小時',
  'Live Draft Time must be at least tomorrow (00:00)': '選秀時間至少要是明天 00:00',
  'Live Draft Time must be at least 2 days before season start': '選秀時間必須比開季日早 2 天以上',
  'Live Draft Time is invalid': '選秀時間不是有效的時間',
  'Foreigner Active Limit MUST be <= Foreigner On Team Limit': '外籍球員 Active 上限不能大於名單上限',
  'Live Draft Time must be on the hour or half hour (:00 or :30)': '選秀時間只能選整點或半點（:00 或 :30）',
  'Draft time conflict: at most 2 leagues can draft in the same time slot':
    '選秀時間衝突：同一時段最多 2 個聯盟選秀，請改選其他時間',
  'Weight is required': '請填寫權重',
  'Invalid number': '不是有效的數字',
  'Weight must be between -10 and 10': '權重必須介於 -10 到 10',
  'Only 1 decimal place allowed': '權重最多小數一位',
}

export function translateError(raw) {
  if (typeof raw !== 'string') return raw
  const prefix = raw.startsWith('❌ ') ? '❌ ' : ''
  const body = raw.replace(/^❌ /, '')
  if (ERROR_MAP[body]) return prefix + ERROR_MAP[body]
  let m
  if ((m = body.match(/^(.+) is required$/))) return `${prefix}請填寫「${fieldLabel(m[1])}」`
  if ((m = body.match(/^Playoff teams \((\d+)\) cannot exceed Max Teams \((\d+)\)$/))) return `${prefix}季後賽晉級隊數（${m[1]}）不能超過隊伍數（${m[2]}）`
  return raw
}
