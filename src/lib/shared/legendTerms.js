// 圖例（LegendModal）與使用教學（/guide）共用的名詞說明文字。
// 只放「一句話說明」；兩邊都引用這一份，規則改了不會一邊更新、另一邊還是舊的。
import { NA_SLOT_DESCRIPTION } from './rosterSlots.js'

export const LEGEND_TEXT = {
  // 球員狀態
  fa: '自由球員，可以直接 Add',
  waiver: 'Waiver 中，可以申請到該日期為止',
  owned: '已經在某位玩家的名單上',
  mine: '在你自己的名單上',
  // 特殊標籤
  foreigner: '外籍球員（Foreigner）',
  nonMajor: '非一軍（二軍）',
  deregistered: '註銷（Deregistered）',
  unregistered: '未註冊（Unregistered）',
  // 今日先發標示
  lineupNumber: '在今日先發名單中，數字是打序',
  lineupAbsent: '球隊已公布先發，但他不在名單裡',
  startingPitcher: '今日先發投手',
  // 陣容格位
  slotActive: '先發守位，計入當天成績',
  slotBench: '板凳，不計入當天成績',
  slotNa: NA_SLOT_DESCRIPTION,
  slotEmpty: '這個先發格目前沒有放人',
  // 比賽資訊
  gameTime: '預定開賽時間；vs 是主場、@ 是客場',
  gameFinal: '已結束：比分與勝負（W 勝、L 敗、T 和）',
  gamePostponed: '延賽（Postponed）',
}
