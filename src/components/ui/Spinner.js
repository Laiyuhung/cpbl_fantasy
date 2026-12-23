// 全站共用的載入指示：轉圈（Spinner）與「轉圈＋說明文字」的區塊（LoadingBlock）。
// 「點了才載入」的視窗、面板一律用這個，不要只放一行灰色小字（看起來像沒點到）。
const SIZES = { sm: 'h-4 w-4 border-2', md: 'h-8 w-8 border-4', lg: 'h-12 w-12 border-4' }

export function Spinner({ size = 'md', className = '' }) {
  return <span aria-hidden="true" className={`inline-block ${SIZES[size] || SIZES.md} animate-spin rounded-full border-cyan-500 border-t-transparent motion-reduce:animate-none ${className}`} />
}

export function LoadingBlock({ label = '載入中…', height = 'h-40', bordered = true, className = '' }) {
  return (
    <div role="status" aria-live="polite" className={`${height} flex flex-col items-center justify-center gap-3 ${bordered ? 'rounded-2xl border border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/40' : ''} ${className}`}>
      <Spinner />
      <span className="text-sm font-medium text-slate-600 dark:text-slate-300">{label}</span>
    </div>
  )
}

// 數據區塊的骨架（灰色脈動方塊）：列數與寬度可調
export function SkeletonRows({ rows = 4, className = '' }) {
  return (
    <div aria-hidden="true" className={`animate-pulse space-y-2 motion-reduce:animate-none ${className}`}>
      {Array.from({ length: rows }).map((_, i) => <div key={i} className="h-7 rounded-md bg-slate-200 dark:bg-white/10" style={{ width: `${100 - (i % 3) * 12}%` }} />)}
    </div>
  )
}
