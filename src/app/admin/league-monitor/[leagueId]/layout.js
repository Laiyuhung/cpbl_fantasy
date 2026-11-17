'use client';

import Link from 'next/link';
import { usePathname, useParams } from 'next/navigation';

export default function AdminLeagueMonitorLayout({ children }) {
    const pathname = usePathname();
    const params = useParams();
    const leagueId = params.leagueId;

    const navItems = [
        { name: '概覽', path: `/admin/league-monitor/${leagueId}` },
        { name: '對戰', path: `/admin/league-monitor/${leagueId}/matchups` },
        { name: '陣容', path: `/admin/league-monitor/${leagueId}/rosters` },
        { name: '異動', path: `/admin/league-monitor/${leagueId}/transactions` }
    ];

    return (
        <div className="min-h-screen flex flex-col">
            {/* 後台聯盟檢視：標頭與分頁 */}
            <div className="border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-900/70">
                <div className="mx-auto max-w-[1600px] px-4 sm:px-6 lg:px-8">
                    <div className="flex items-center gap-4 border-b border-slate-100 py-4 dark:border-white/5">
                        <Link
                            href="/admin/league-monitor"
                            aria-label="回到聯盟監控"
                            className="rounded-lg border border-slate-300 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                            </svg>
                        </Link>
                        <div className="min-w-0">
                            <h1 className="text-xl font-black text-slate-900 dark:text-white">聯盟檢視</h1>
                            <p className="truncate font-mono text-xs text-slate-500 dark:text-slate-400">聯盟 ID：{leagueId}</p>
                        </div>
                        <div className="ml-auto flex shrink-0 items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1 text-xs font-bold text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
                            <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            <span className="hidden sm:inline">管理員模式</span>
                        </div>
                    </div>

                    <nav className="-mb-px flex space-x-1 overflow-x-auto py-1">
                        {navItems.map((item) => {
                            const isActive = item.path === `/admin/league-monitor/${leagueId}`
                                ? pathname === item.path
                                : pathname.startsWith(item.path);
                            return (
                                <Link
                                    key={item.path}
                                    href={item.path}
                                    className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${isActive
                                        ? 'border-cyan-500 text-cyan-700 dark:text-cyan-300'
                                        : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-slate-200'}`}
                                >
                                    {item.name}
                                </Link>
                            );
                        })}
                    </nav>
                </div>
            </div>

            {/* 頁面內容 */}
            <div className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
                {children}
            </div>
        </div>
    );
}
