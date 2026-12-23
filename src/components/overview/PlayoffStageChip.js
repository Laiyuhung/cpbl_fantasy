// 季後賽對戰圖的場次名稱（4強賽、排名賽 · 第5、6名…）標在「本週對戰」與對戰頁的每場對戰上。
// 只有新版對戰圖（plan 有效且不是已結束的舊制）才有標籤；用 matchup_id 對到真實的 league_matchups。
export function stageLabelMap(plan) {
  const map = {}
  if (!plan?.enabled || (plan.legacy && plan.status === 'finished')) return map
  for (const n of Array.isArray(plan.nodes) ? plan.nodes : []) {
    if (n?.kind === 'match' && n.matchup_id && n.label) map[String(n.matchup_id)] = n.label
  }
  return map
}

export default function PlayoffStageChip({ label, className = '' }) {
  if (!label) return null
  return (
    <span data-testid="playoff-stage-chip" className={`inline-flex max-w-full items-center truncate rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-700 dark:bg-violet-500/15 dark:text-violet-300 ${className}`}>
      {label}
    </span>
  )
}
