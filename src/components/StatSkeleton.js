// 數據載入中的佔位（取代一排「-」或「載入中…」文字）：灰色脈動方塊，跟隨深／淺色主題。
//   <StatSkeleton count={8} />   一排 8 格數據
export default function StatSkeleton({ count = 6, className = '' }) {
  return (
    <div className={`flex animate-pulse items-center gap-1.5 ${className}`} role="status" aria-label="載入中">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-8 w-11 shrink-0 rounded-md bg-slate-200 dark:bg-white/10 sm:w-12" />
      ))}
      <span className="sr-only">載入中…</span>
    </div>
  )
}
