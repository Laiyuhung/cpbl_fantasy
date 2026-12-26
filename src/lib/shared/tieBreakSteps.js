// 戰績表「同分排名規則」的三個比較點（戰績表的說明視窗與使用教學共用同一份，規則改了只改這裡）。
// 和資料庫的排名函式一致：同分隊伍彼此之間的對戰 → 上一週淨分 → 抽籤（supabase/migrations/20270117_standings_tiebreak.sql）。
// 三種計分方式只有用詞不同：類別制比的是「類別」的勝敗；單勝制、積分制比的是「整場對戰」的勝敗；淨分在積分制是 fantasy 積分差。
export function tieBreakSteps(scoringType) {
  const fantasy = scoringType === 'Head-to-Head Fantasy Points'
  const category = scoringType !== 'Head-to-Head One Win' && !fantasy
  return [
    {
      text: category
        ? '同分的球隊彼此之間，例行賽對戰的淨勝（類別勝 − 類別敗）較高者在前。'
        : '同分的球隊彼此之間，例行賽對戰的淨勝（勝場 − 敗場）較高者在前。',
      // 資料庫實際比的是「對戰勝率」；兩隊同分時等同比淨勝，三隊以上且各隊交手次數不同時才可能不同
      note: '（三隊以上同分且彼此交手次數不同時，以對戰勝率（平手算半勝）為準）',
    },
    { text: `若仍同分，比上一週的淨分（自己${fantasy ? ' fantasy 積分' : '得分'} − 對手${fantasy ? ' fantasy 積分' : '得分'}），較高者在前。` },
    { text: '若仍同分，以隨機抽籤決定（每位成員有固定的籤號，不會因重新計算而跳動）。' },
  ]
}

// 說明視窗最下面那一段：每分出一次先後，仍同分的小組從第 1 點重新比
export const TIE_RECURSION = {
  lead: '每用其中一點分出先後之後，仍然同分的那一小組會從第 1 點重新比起',
  rest: '，不是接著往下一點。',
  example: '例如 A、B、C 三隊同分：第 1 點分出 A 在前，B、C 仍同分 → B、C 再從第 1 點開始比（只看 B 與 C 彼此之間的對戰）。',
}
