'use client';

import Dropdown from '@/components/Dropdown'
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from '@/lib/client/navigation';
import PageLoader from '@/components/PageLoader';
import { FormHero, StateScreen, PRIMARY_BTN, INPUT } from '@/components/leagueForm/ui';
import { optionLabel } from '@/components/leagueForm/labels';
import ScoringTypeInfo from '@/components/ScoringTypeInfo';
import { scoringTypeShort } from '@/lib/shared/scoringTypes';
import useCreateCutoff from '@/hooks/useCreateCutoff';

export default function PublicLeaguePage() {
    const router = useRouter();
    const [leagues, setLeagues] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [filterScoring, setFilterScoring] = useState('all');
    const [filterDraftTime, setFilterDraftTime] = useState('all');
    const [createLeagueDisabled, setCreateLeagueDisabled] = useState(false);
    // 建立聯盟截止後收掉「建立聯盟」；過了最晚可選開始計分日這頁顯示「已停止加入」（#507，網站管理員不受限）
    const { hideCreate, joinBlocked } = useCreateCutoff();

    useEffect(() => {
        const fetchPublicLeagues = async () => {
            try {
                const res = await fetch('/api/public-leagues');
                const data = await res.json();

                if (data.success) {
                    setLeagues(data.leagues || []);
                } else {
                    setError(data.error || '無法載入公開聯盟');
                }
            } catch (err) {
                console.error('Error fetching public leagues:', err);
                setError('發生未預期的錯誤，請稍後再試');
            } finally {
                setLoading(false);
            }
        };

        fetchPublicLeagues();
    }, []);

    useEffect(() => {
        const fetchCreateLeagueLock = async () => {
            try {
                const res = await fetch('/api/system-settings/create-league');
                const data = await res.json();
                if (data?.success) {
                    setCreateLeagueDisabled(Boolean(data.disabled));
                }
            } catch (err) {
                console.error('Failed to fetch create league lock:', err);
            }
        };

        fetchCreateLeagueLock();
    }, []);

    const getScoringTypeLabel = (type) => scoringTypeShort(type);
    const FILTER_SCORING_TYPE = { h2h: 'Head-to-Head', 'h2h-1w': 'Head-to-Head One Win', 'h2h-pts': 'Head-to-Head Fantasy Points' };

    const filteredLeagues = leagues.filter((league) => {
        if (filterScoring !== 'all') {
            if (league.scoring_type !== FILTER_SCORING_TYPE[filterScoring]) return false;
        }

        if (filterDraftTime !== 'all' && league.live_draft_time) {
            const draftDate = new Date(league.live_draft_time);
            const now = new Date();
            const daysDiff = (draftDate - now) / (1000 * 60 * 60 * 24);

            if (filterDraftTime === '3days' && daysDiff > 3) return false;
            if (filterDraftTime === '1week' && daysDiff > 7) return false;
            if (filterDraftTime === '2weeks' && daysDiff > 14) return false;
        }

        return true;
    });

    if (joinBlocked) {
        return (
            <StateScreen
                title="目前不開放加入"
                text="本賽季已停止加入聯盟：最晚開始計分日已過，公開聯盟、邀請連結與申請都不再開放，請等下個賽季開放。"
                actionLabel="回首頁"
                onAction={() => router.push('/home')}
            />
        );
    }

    const hasFilter = filterScoring !== 'all' || filterDraftTime !== 'all';

    return (
        <div className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
            <FormHero
                eyebrow="公開聯盟"
                title="找一個聯盟加入"
                subtitle="這些聯盟還在選秀前，而且有空位，任何人都可以加入。"
            >
                {!hideCreate && (
                    <Link
                        href={createLeagueDisabled ? '#' : '/create_league'}
                        onClick={(e) => { if (createLeagueDisabled) e.preventDefault(); }}
                        title={createLeagueDisabled ? '管理員目前暫停開放建立聯盟' : ''}
                        data-testid="public-create-league"
                        className={`${PRIMARY_BTN} !py-2 ${createLeagueDisabled ? 'pointer-events-none opacity-50' : ''}`}
                    >
                        ＋ 建立聯盟
                    </Link>
                )}
            </FormHero>

            <div className="mt-5 flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                    計分方式<ScoringTypeInfo type={null} />
                    <Dropdown value={filterScoring} onChange={(e) => setFilterScoring(e.target.value)} className={`${INPUT} !w-auto !py-1.5`}>
                        <option value="all">全部</option>
                        <option value="h2h">{optionLabel('Scoring Type', 'Head-to-Head')}</option>
                        <option value="h2h-1w">{optionLabel('Scoring Type', 'Head-to-Head One Win')}</option>
                        <option value="h2h-pts">{optionLabel('Scoring Type', 'Head-to-Head Fantasy Points')}</option>
                    </Dropdown>
                </label>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-500 dark:text-slate-400">
                    選秀時間
                    <Dropdown value={filterDraftTime} onChange={(e) => setFilterDraftTime(e.target.value)} className={`${INPUT} !w-auto !py-1.5`}>
                        <option value="all">不限</option>
                        <option value="3days">3 天內</option>
                        <option value="1week">1 週內</option>
                        <option value="2weeks">2 週內</option>
                    </Dropdown>
                </label>
                {hasFilter && (
                    <button
                        onClick={() => { setFilterScoring('all'); setFilterDraftTime('all'); }}
                        className="text-xs font-semibold text-cyan-600 dark:text-cyan-300 underline"
                    >
                        清除篩選
                    </button>
                )}
            </div>

            <div className="mt-5">
                {loading ? (
                    <PageLoader text="載入公開聯盟中…" />
                ) : error ? (
                    <div className="py-12 text-center">
                        <div className="inline-block rounded-xl border border-red-200 dark:border-red-500/20 bg-red-50 dark:bg-red-500/10 px-6 py-4 text-sm text-red-700 dark:text-red-300">{error}</div>
                    </div>
                ) : leagues.length === 0 || filteredLeagues.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/10 py-16 text-center">
                        <div className="mb-2 text-3xl">🔎</div>
                        <p className="text-lg font-bold text-slate-700 dark:text-slate-200">
                            {leagues.length === 0 ? '目前沒有公開聯盟' : '沒有符合條件的聯盟'}
                        </p>
                        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                            {leagues.length === 0 ? '晚點再來看看，或是自己建立一個！' : '試著調整篩選條件'}
                        </p>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {filteredLeagues.map((league) => {
                            const ratio = league.max_teams ? Math.min(100, (league.current_members / league.max_teams) * 100) : 0;
                            return (
                                <Link
                                    key={league.league_id}
                                    href={`/league/${league.league_id}/join`}
                                    className="group block rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 p-4 sm:p-5 shadow-sm transition-all hover:border-cyan-400/60 hover:shadow-lg hover:shadow-cyan-500/10"
                                >
                                    <div className="mb-4 flex items-center justify-between gap-3">
                                        <h3 className="truncate text-base sm:text-xl font-black text-slate-900 dark:text-white transition-colors group-hover:text-cyan-600 dark:group-hover:text-cyan-300">
                                            {league.league_name}
                                        </h3>
                                        <span className="shrink-0 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-600 dark:text-emerald-300">招募中</span>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
                                        <div className="rounded-xl bg-slate-50 dark:bg-white/5 p-2.5 sm:p-3">
                                            <div className="mb-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">隊伍</div>
                                            <div className="text-base sm:text-lg font-black text-slate-900 dark:text-white">{league.current_members} / {league.max_teams}</div>
                                            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                                                <div className="h-full rounded-full bg-cyan-500 transition-all" style={{ width: `${ratio}%` }} />
                                            </div>
                                        </div>
                                        <div className="rounded-xl bg-slate-50 dark:bg-white/5 p-2.5 sm:p-3">
                                            <div className="mb-1 flex items-center gap-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">計分方式<ScoringTypeInfo type={league.scoring_type} /></div>
                                            <div className="text-sm font-bold text-slate-900 dark:text-white">{getScoringTypeLabel(league.scoring_type)}</div>
                                        </div>
                                        <div className="rounded-xl bg-slate-50 dark:bg-white/5 p-2.5 sm:p-3">
                                            <div className="mb-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">選秀時間</div>
                                            <div className="text-sm font-bold text-slate-900 dark:text-white">
                                                {league.live_draft_time
                                                    ? new Date(league.live_draft_time).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
                                                    : '待定'}
                                            </div>
                                        </div>
                                        <div className="rounded-xl bg-slate-50 dark:bg-white/5 p-2.5 sm:p-3">
                                            <div className="mb-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">季後賽</div>
                                            <div className="text-sm font-bold text-slate-900 dark:text-white">{league.playoffs ? optionLabel('Playoffs', league.playoffs) : '待定'}</div>
                                        </div>
                                    </div>

                                    <div className="mt-3 flex justify-end">
                                        <span className="flex items-center gap-1 text-xs font-bold text-cyan-600 dark:text-cyan-300">
                                            查看並加入
                                            <svg className="h-4 w-4 transition-transform group-hover:translate-x-1" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                        </span>
                                    </div>
                                </Link>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
