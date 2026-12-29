import { tierMeta, TIER_SHAPES, provisionalProgressText, PROVISIONAL_KEY } from '@/lib/shared/ratingTiers'

// 玩家等級徽章（#484 PR 6）。不只靠顏色：每個等級有不同形狀的圖示與中文名稱。
//   tier：等級 key（'bronze'｜'silver'｜'gold'｜'platinum'｜'diamond'｜'provisional'）
//   games：已完成場數（定位中時可顯示「定位中 n/10」）
//   size：'sm'｜'md'；iconOnly：只顯示圖示（仍有 aria-label 與 title）

const SIZES = {
  sm: { box: 'text-[11px] gap-1 px-1.5 py-0.5', icon: 'w-3.5 h-3.5', only: 'w-6 h-6' },
  md: { box: 'text-xs gap-1.5 px-2 py-1', icon: 'w-4 h-4', only: 'w-8 h-8' },
}

export function TierIcon({ tier, className = 'w-4 h-4' }) {
  const { style } = tierMeta(tier)
  const d = TIER_SHAPES[style.shape]
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} aria-hidden="true" focusable="false">
      {style.shape === 'dashed'
        ? <path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3.2 3.2" />
        : <path d={d} fill="currentColor" />}
    </svg>
  )
}

export default function TierBadge({ tier, games = null, size = 'md', iconOnly = false, showProgress = true, className = '' }) {
  const meta = tierMeta(tier)
  const s = SIZES[size] || SIZES.md
  const label = meta.key === PROVISIONAL_KEY && showProgress && games !== null ? provisionalProgressText(games) : meta.name
  const base = `inline-flex items-center justify-center rounded-full border font-bold leading-none whitespace-nowrap ${meta.style.badge}`
  return (
    <span
      data-testid="tier-badge"
      data-tier={meta.key}
      role="img"
      aria-label={label}
      title={label}
      className={`${base} ${iconOnly ? s.only : s.box} ${className}`}
    >
      <TierIcon tier={meta.key} className={s.icon} />
      {!iconOnly && <span>{label}</span>}
    </span>
  )
}
