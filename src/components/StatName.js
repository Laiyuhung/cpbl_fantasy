import { statZhLabel } from '@/lib/shared/statNames'

// 數據項目名稱：中文在上、英文在下，兩行後面都接縮寫。
//   打席 (PA)
//   Plate Appearances (PA)
// 沒有中文對照時只顯示英文。顏色與字級沿用外層，中文那行稍粗，英文那行縮小淡一點。
export default function StatName({ option, pitcher = false, className = '' }) {
  const zh = statZhLabel(option, pitcher)
  return (
    <span data-testid="stat-name" className={`inline-flex min-w-0 flex-col leading-snug ${className}`}>
      {zh && <span data-testid="stat-name-zh" className="break-words font-semibold">{zh}</span>}
      <span data-testid="stat-name-en" className={`break-words ${zh ? 'text-[0.85em] opacity-70' : ''}`}>{option}</span>
    </span>
  )
}
