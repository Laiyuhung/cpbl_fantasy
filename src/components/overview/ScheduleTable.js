'use client'

import { SURFACE, SectionHeading, EmptyState, getWeekTypeMeta, formatMonthDay, translateWeekLabel } from './shared'

export default function ScheduleTable({ scheduleData }) {
  const head = 'px-4 py-3 text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400 text-left whitespace-nowrap'
  return (
    <section>
      <SectionHeading accent="bg-sky-500">聯盟賽程</SectionHeading>
      {scheduleData.length === 0 ? (
        <EmptyState icon="🗓️" title="這個聯盟還沒有賽程資料" />
      ) : (
        <div className={`${SURFACE} overflow-x-auto`}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40">
                <th className={head}>週次</th>
                <th className={`${head} hidden sm:table-cell`}>名稱</th>
                <th className={head}>類型</th>
                <th className={head}>開始</th>
                <th className={head}>結束</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {scheduleData.map((week) => {
                const meta = getWeekTypeMeta(week.week_type)
                return (
                  <tr key={week.id} className="hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
                    <td className="px-4 py-3 font-black text-slate-900 dark:text-white tabular-nums">{week.week_number}</td>
                    <td className="px-4 py-3 text-sm text-slate-600 dark:text-slate-300 hidden sm:table-cell">{translateWeekLabel(week.week_label) || '—'}</td>
                    <td className="px-4 py-3"><span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-bold ${meta.cls}`}>{meta.label}</span></td>
                    <td className="px-4 py-3 text-sm text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">{formatMonthDay(week.week_start)}</td>
                    <td className="px-4 py-3 text-sm text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">{formatMonthDay(week.week_end)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
