'use client';

import { optionLabel, STATUS_LABELS } from '@/components/leagueForm/labels';
import ScoringTypeInfo from '@/components/ScoringTypeInfo';
import { translateWeekLabel } from '@/components/overview/shared';
import { useEffect, useState } from 'react';
import AdminAccessDenied from '@/components/admin/AdminAccessDenied';
import { useParams } from 'next/navigation';
import { useRouter } from '@/lib/client/navigation';
import StatName from '@/components/StatName';

export default function AdminLeagueOverviewPage() {
    const params = useParams();
    const router = useRouter();
    const leagueId = params.leagueId;

    const [loading, setLoading] = useState(true);
    const [accessDenied, setAccessDenied] = useState(false);
    const [error, setError] = useState('');
    const [league, setLeague] = useState(null);
    const [members, setMembers] = useState([]);
    const [pendingInvites, setPendingInvites] = useState(0); // 邀請中的人先占席位
    const [schedule, setSchedule] = useState([]);
    const [status, setStatus] = useState('');
    const [categoryWeights, setCategoryWeights] = useState({ batter: {}, pitcher: {} });

    useEffect(() => {
        if (!leagueId) return;
        const fetchData = async () => {
            setLoading(true);
            setError('');
            try {
                const res = await fetch(`/api/league/${leagueId}`);
                if (res.status === 401 || res.status === 403) {
                    setAccessDenied(true);
                    return;
                }
                const data = await res.json();
                if (data.success) {
                    setLeague(data.league);
                    setMembers(data.members || []);
                    try {
                        const ir = await fetch(`/api/league/${leagueId}/invites`);
                        const idata = await ir.json();
                        if (ir.ok && idata.success) setPendingInvites((idata.pending || []).length);
                    } catch { /* 沒有邀請資料就不顯示 */ }
                    setSchedule(data.schedule || []);
                    setStatus(data.status || 'unknown');

                    // Fetch weights if H2H Fantasy Points
                    if (data.league?.scoring_type === 'Head-to-Head Fantasy Points') {
                        try {
                            const wRes = await fetch(`/api/league-settings/weights?league_id=${leagueId}`);
                            const wData = await wRes.json();
                            if (wData.success && wData.data) {
                                const batter = {};
                                const pitcher = {};
                                wData.data.forEach(w => {
                                    if (w.category_type === 'batter') batter[w.category_name] = w.weight;
                                    else pitcher[w.category_name] = w.weight;
                                });
                                setCategoryWeights({ batter, pitcher });
                            }
                        } catch (e) {
                            console.error('Failed to fetch weights:', e);
                        }
                    }
                } else {
                    setError(data.error || '讀取聯盟資料失敗');
                }
            } catch (err) {
                console.error(err);
                setError('發生未預期的錯誤');
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, [leagueId, router]);

    const getStatusColor = (s) => {
        switch (s) {
            case 'pre-draft': return 'bg-yellow-100 dark:bg-yellow-500/15 text-yellow-800 dark:text-yellow-300 border-yellow-300 dark:border-yellow-500/30';
            case 'post-draft & pre-season': return 'bg-orange-100 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-300 dark:border-orange-500/30';
            case 'drafting now': return 'bg-sky-100 dark:bg-sky-500/15 text-cyan-900 dark:text-cyan-200 border-sky-300 dark:border-sky-500/30';
            case 'in season': return 'bg-green-100 dark:bg-green-500/15 text-green-800 dark:text-green-300 border-green-300 dark:border-green-500/30';
            case 'playoffs': return 'bg-cyan-100 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border-cyan-300 dark:border-cyan-500/30';
            case 'finished': return 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700';
            default: return 'bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-700';
        }
    };

    const getRoleColor = (role) => {
        switch (role) {
            case 'Commissioner': return 'bg-yellow-100 dark:bg-yellow-500/15 text-yellow-800 dark:text-yellow-300 border-yellow-300 dark:border-yellow-500/30';
            case 'Co-Commissioner': return 'bg-orange-100 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-300 dark:border-orange-500/30';
            default: return 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800';
        }
    };

    const getWeekTypeColor = (type) => {
        switch (type) {
            case 'regular_season': return 'bg-sky-50 dark:bg-sky-500/15 text-cyan-800 dark:text-cyan-300 border-sky-200 dark:border-sky-500/30';
            case 'playoffs': return 'bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-500/30';
            case 'makeup': return 'bg-yellow-50 dark:bg-yellow-500/15 text-yellow-700 dark:text-yellow-300 border-yellow-200 dark:border-yellow-500/30';
            default: return 'bg-slate-50 dark:bg-white/5 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800';
        }
    };

    const formatDate = (dateStr) => {
        if (!dateStr) return '-';
        return new Date(dateStr).toLocaleDateString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric' });
    };

    const formatDateTime = (dateStr) => {
        if (!dateStr) return '-';
        return new Date(dateStr).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    };

    if (accessDenied) return <AdminAccessDenied title="需要管理員權限" backHref="/admin" backLabel="回後台" />;

    if (loading) {
        return (
            <div className="flex items-center justify-center py-24">
                <div className="w-10 h-10 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 rounded-lg p-6 text-red-700 dark:text-red-300">
                <div className="font-bold mb-1">發生錯誤</div>
                <div className="text-sm">{error}</div>
            </div>
        );
    }

    if (!league) return null;

    const settingsRows = [
        { label: '聯盟 ID', value: <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{leagueId}</span> },
        { label: '狀態', value: <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-bold border ${getStatusColor(status)}`}>{STATUS_LABELS[status] || status}</span> },
        { label: '已鎖定', value: league.is_finalized ? <span className="text-green-600 dark:text-green-300 font-bold">是 ✓</span> : <span className="text-slate-400 dark:text-slate-500">No</span> },
        { label: '計分方式', value: <span className="inline-flex items-center gap-1.5">{optionLabel('Scoring Type', league.scoring_type) || '-'}<ScoringTypeInfo type={league.scoring_type} /></span> },
        { label: '選秀方式', value: optionLabel('Draft Type', league.draft_type) || '-' },
        { label: '選秀時間', value: formatDateTime(league.live_draft_time) },
        { label: '隊伍數', value: <span>{members.length} / {league.max_teams}{pendingInvites > 0 && <span className="ml-2 text-xs font-semibold text-amber-600 dark:text-amber-300">＋{pendingInvites} 位邀請中（先占席位）</span>}</span> },
        { label: '邀請權限', value: optionLabel('Invite Permissions', league.invite_permissions) || '-' },
        { label: '開始計分日', value: optionLabel('Start Scoring On', league.start_scoring_on) || '-' },
        { label: '季後賽', value: optionLabel('Playoffs', league.playoffs) || '-' },
        { label: '季後賽重新排種', value: optionLabel('Playoff Reseeding', league.playoff_reseeding) || '-' },
        { label: '交易截止日', value: optionLabel('Trade Deadline', league.trade_end_date) || '-' },
        { label: 'Waiver 類型', value: league.waiver_type || '-' },
        { label: 'FA 加入規則', value: league.fa_acquisition || '-' },
        { label: '建立時間', value: formatDateTime(league.created_at) },
    ];

    return (
        <div className="space-y-6">
            {/* Header: league name + quick link */}
            <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-5 flex items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl font-black text-slate-900 dark:text-white">{league.league_name}</h2>
                    <p className="text-sm text-slate-400 dark:text-slate-500 mt-0.5">聯盟概覽（管理員唯讀檢視）</p>
                </div>
                <a
                    href={`/league/${leagueId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 px-4 py-2 bg-cyan-600 hover:bg-cyan-700 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
                >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                    </svg>
                    開啟聯盟頁面
                </a>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* League Settings */}
                <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div className="px-5 py-3 bg-slate-50 dark:bg-white/5 border-b border-slate-200 dark:border-slate-800">
                        <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">聯盟設定</h3>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-white/5">
                        {settingsRows.map(({ label, value }) => (
                            <div key={label} className="flex items-center px-5 py-2.5">
                                <span className="text-xs font-semibold text-slate-400 dark:text-slate-500 uppercase tracking-wider w-44 flex-shrink-0">{label}</span>
                                <span className="text-sm text-slate-800 dark:text-slate-100">{value}</span>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Members */}
                <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div className="px-5 py-3 bg-slate-50 dark:bg-white/5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">成員（{members.length}）</h3>
                    </div>
                    {members.length === 0 ? (
                        <div className="px-5 py-12 text-center text-slate-400 dark:text-slate-500 text-sm">還沒有成員。</div>
                    ) : (
                        <div className="divide-y divide-slate-100 dark:divide-white/5">
                            {members.map((m, idx) => (
                                <div key={m.manager_id} className="flex items-center px-5 py-3 gap-3">
                                    <span className="text-xs font-bold text-slate-300 dark:text-slate-600 w-5 text-right flex-shrink-0">{idx + 1}</span>
                                    <div className="flex-1 min-w-0">
                                        <div className="font-semibold text-slate-800 dark:text-slate-100 text-sm truncate">{m.nickname || m.managers?.name || '-'}</div>
                                        <div className="text-xs text-slate-400 dark:text-slate-500 font-mono truncate">{m.manager_id}</div>
                                    </div>
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${getRoleColor(m.role)}`}>
                                        {(m.role === 'Commissioner' ? '管理員' : m.role === 'Co-Commissioner' ? '共同管理員' : '玩家')}
                                    </span>
                                    <span className="text-[10px] text-slate-400 dark:text-slate-500 whitespace-nowrap hidden sm:block">
                                        {new Date(m.joined_at).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Stat Categories + Roster Positions */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Stat Categories */}
                <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div className="px-5 py-3 bg-slate-50 dark:bg-white/5 border-b border-slate-200 dark:border-slate-800">
                        <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">數據項目</h3>
                    </div>
                    <div className="p-5 space-y-5">
                        {/* Batter */}
                        <div>
                            <div className="text-xs font-bold text-green-600 dark:text-green-300 uppercase tracking-wider mb-2">
                                打者（{(league.batter_stat_categories || []).length}）
                            </div>
                            {(league.batter_stat_categories || []).length === 0 ? (
                                <p className="text-xs text-slate-400 dark:text-slate-500">沒有選擇任何項目。</p>
                            ) : (
                                <div className="flex flex-wrap gap-1.5">
                                    {(league.batter_stat_categories || []).map((cat) => (
                                        <span key={cat} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-green-50 dark:bg-green-500/15 border border-green-200 dark:border-green-500/30 text-xs text-green-800 dark:text-green-300 font-medium">
                                            <StatName option={cat} />
                                            {league.scoring_type === 'Head-to-Head Fantasy Points' && categoryWeights.batter[cat] !== undefined && (
                                                <span className="text-green-500 font-bold">×{categoryWeights.batter[cat]}</span>
                                            )}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                        {/* Pitcher */}
                        <div>
                            <div className="text-xs font-bold text-orange-600 dark:text-orange-300 uppercase tracking-wider mb-2">
                                投手（{(league.pitcher_stat_categories || []).length}）
                            </div>
                            {(league.pitcher_stat_categories || []).length === 0 ? (
                                <p className="text-xs text-slate-400 dark:text-slate-500">沒有選擇任何項目。</p>
                            ) : (
                                <div className="flex flex-wrap gap-1.5">
                                    {(league.pitcher_stat_categories || []).map((cat) => (
                                        <span key={cat} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-orange-50 dark:bg-orange-500/15 border border-orange-200 dark:border-orange-500/30 text-xs text-orange-800 dark:text-orange-300 font-medium">
                                            <StatName option={cat} pitcher />
                                            {league.scoring_type === 'Head-to-Head Fantasy Points' && categoryWeights.pitcher[cat] !== undefined && (
                                                <span className="text-orange-500 font-bold">×{categoryWeights.pitcher[cat]}</span>
                                            )}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Roster Positions */}
                <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div className="px-5 py-3 bg-slate-50 dark:bg-white/5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">陣容守位</h3>
                        {league.roster_positions && (
                            <span className="text-xs font-bold text-cyan-700 dark:text-cyan-300">
                                {Object.entries(league.roster_positions)
                                    .filter(([pos, count]) => pos !== 'NA' && pos !== 'Minor' && Number(count) > 0)
                                    .reduce((sum, [, count]) => sum + Number(count), 0)} 格（不含 NA）
                            </span>
                        )}
                    </div>
                    {!league.roster_positions || Object.keys(league.roster_positions).length === 0 ? (
                        <div className="px-5 py-12 text-center text-slate-400 dark:text-slate-500 text-sm">沒有設定陣容守位。</div>
                    ) : (
                        <div className="p-5">
                            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                                {Object.entries(league.roster_positions)
                                    .filter(([, count]) => Number(count) > 0)
                                    .map(([pos, count]) => (
                                        <div key={pos} className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-white/5">
                                            <span className="text-sm font-bold text-slate-700 dark:text-slate-200">{pos}</span>
                                            <span className="text-sm font-black text-cyan-700 dark:text-cyan-300">{count}</span>
                                        </div>
                                    ))}
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Schedule */}
            <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="px-5 py-3 bg-slate-50 dark:bg-white/5 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">賽程（共 {schedule.length} 週）</h3>
                </div>                {schedule.length === 0 ? (
                    <div className="px-5 py-12 text-center text-slate-400 dark:text-slate-500 text-sm">尚未產生賽程。</div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="bg-slate-50 dark:bg-white/5 border-b border-slate-200 dark:border-slate-800">
                                    <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">週次</th>
                                    <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">類型</th>
                                    <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">名稱</th>
                                    <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">開始</th>
                                    <th className="px-4 py-2.5 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">結束</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                {schedule.map((w) => (
                                    <tr key={w.id} className="hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
                                        <td className="px-4 py-2 font-mono font-bold text-slate-700 dark:text-slate-200">W{w.week_number}</td>
                                        <td className="px-4 py-2">
                                            <span className={`text-[10px] px-2 py-0.5 rounded border font-bold uppercase ${getWeekTypeColor(w.week_type)}`}>
                                                {w.week_type === 'regular_season' ? '例行賽' : w.week_type === 'playoffs' ? '季後賽' : w.week_type === 'makeup' ? '補賽週' : w.week_type === 'preparation' ? '準備週' : w.week_type || '-'}
                                            </span>
                                        </td>
                                        <td className="px-4 py-2 text-slate-500 dark:text-slate-400 text-xs">{translateWeekLabel(w.week_label) || '-'}</td>
                                        <td className="px-4 py-2 text-slate-600 dark:text-slate-300 text-xs whitespace-nowrap">{formatDate(w.week_start)}</td>
                                        <td className="px-4 py-2 text-slate-600 dark:text-slate-300 text-xs whitespace-nowrap">{formatDate(w.week_end)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
