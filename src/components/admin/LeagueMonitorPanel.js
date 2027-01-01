'use client';

import AdminAccessDenied from '@/components/admin/AdminAccessDenied'
import Dropdown from '@/components/Dropdown'
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from '@/lib/client/navigation';
export default function LeagueMonitorPanel() {
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [denied, setDenied] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [leagues, setLeagues] = useState([]);
    const [error, setError] = useState('');
    const [filterStatus, setFilterStatus] = useState('all');
    const [searchTerm, setSearchTerm] = useState('');
    const [sortConfig, setSortConfig] = useState({ key: 'created_at', direction: 'desc' });
    const [updatingStatusLeagueId, setUpdatingStatusLeagueId] = useState(null);
    const [expanded, setExpanded] = useState(() => new Set()); // 展開往季的續開聯盟（最新一季的 id）

    const statusOptions = [
        'pre-draft',
        'post-draft & pre-season',
        'drafting now',
        'in season',
        'playoffs',
        'finished',
    ];

    const fetchData = useCallback(async (manual = false) => {
        if (manual) {
            setRefreshing(true);
        } else {
            setLoading(true);
        }
        setError('');
        try {
            const res = await fetch('/api/admin/leagues');
            if (res.status === 401 || res.status === 403) {
                setDenied(true);
                return;
            }
            const data = await res.json();
            if (data.success) {
                setLeagues(data.leagues || []);
            } else {
                setError(data.error || '載入聯盟失敗');
            }
        } catch (err) {
            console.error('Error:', err);
            setError('發生未預期的錯誤');
        } finally {
            if (manual) {
                setRefreshing(false);
            } else {
                setLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const getScoringLabel = (type) => {
        switch (type) {
            case 'Head-to-Head': return 'H2H';
            case 'Head-to-Head One Win': return 'H2H 1W';
            case 'Head-to-Head Fantasy Points': return 'H2H PTS';
            default: return type || '-';
        }
    };

    const getStatusColor = (status) => {
        switch (status) {
            case 'pre-draft': return 'bg-yellow-100 dark:bg-yellow-500/15 text-yellow-800 dark:text-yellow-300 border-yellow-300 dark:border-yellow-500/30';
            case 'post-draft & pre-season': return 'bg-orange-100 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-300 dark:border-orange-500/30';
            case 'drafting now': return 'bg-sky-100 dark:bg-sky-500/15 text-cyan-900 dark:text-cyan-200 border-sky-300 dark:border-sky-500/30';
            case 'in season': return 'bg-green-100 dark:bg-green-500/15 text-green-800 dark:text-green-300 border-green-300 dark:border-green-500/30';
            case 'playoffs': return 'bg-cyan-100 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border-cyan-300 dark:border-cyan-500/30';
            case 'finished': return 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700';
            default: return 'bg-slate-100 dark:bg-white/10 text-slate-500 dark:text-slate-400 border-slate-300 dark:border-slate-700';
        }
    };

    const getStatusLabel = (status) => {
        switch (status) {
            case 'pre-draft': return '選秀前';
            case 'post-draft & pre-season': return '選秀後';
            case 'drafting now': return '選秀中';
            case 'in season': return '賽季中';
            case 'playoffs': return '季後賽';
            case 'finished': return '已結束';
            default: return status || '未知';
        }
    };

    const handleStatusUpdate = async (leagueId, nextStatus) => {
        if (!leagueId || !nextStatus) return;

        setUpdatingStatusLeagueId(leagueId);
        setError('');

        try {
            const res = await fetch('/api/admin/leagues', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ leagueId, status: nextStatus }),
            });

            if (res.status === 401 || res.status === 403) {
                setDenied(true);
                return;
            }

            const data = await res.json();
            if (!res.ok || !data.success) {
                setError(data.error || '更新狀態失敗');
                return;
            }

            setLeagues(prev => prev.map(l => (
                l.league_id === leagueId ? { ...l, status: nextStatus } : l
            )));
        } catch (err) {
            console.error('Status update error:', err);
            setError('更新聯盟狀態失敗');
        } finally {
            setUpdatingStatusLeagueId(null);
        }
    };

    // 標成／取消「測試聯盟」：不計入持有率、不出現在公開列表，模擬賽季假資料只有測試聯盟與管理員看得到
    const toggleTest = async (league) => {
        const next = !league.is_test;
        setError('');
        try {
            const res = await fetch(`/api/admin/leagues/${league.league_id}/test-flag`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ is_test: next }),
            });
            if (res.status === 401 || res.status === 403) { setDenied(true); return; }
            const data = await res.json();
            if (!res.ok || !data.success) { setError(data.error || '更新測試聯盟標記失敗'); return; }
            setLeagues(prev => prev.map(l => (l.league_id === league.league_id ? { ...l, is_test: next } : l)));
        } catch {
            setError('更新測試聯盟標記失敗');
        }
    };

    // 手動登錄逾期或已過硬停止、還沒送出的聯盟（manual_draft 由 API 算好）
    const manualAlerts = leagues.filter(l => l.manual_draft && (l.manual_draft.overdue || l.manual_draft.pastHardStop));

    // Unique statuses for filter dropdown
    const allStatuses = [...new Set(leagues.map(l => l.status))].sort();

    // Filter and search
    const filteredLeagues = leagues.filter(l => {
        if (filterStatus !== 'all' && l.status !== filterStatus) return false;
        if (searchTerm) {
            const term = searchTerm.toLowerCase();
            return (
                l.league_name?.toLowerCase().includes(term) ||
                l.commissioner?.toLowerCase().includes(term) ||
                l.league_id?.toLowerCase().includes(term)
            );
        }
        return true;
    });

    // Sort
    const sortedLeagues = [...filteredLeagues].sort((a, b) => {
        const key = sortConfig.key;
        let aVal = a[key];
        let bVal = b[key];

        // Handle nulls
        if (aVal == null && bVal == null) return 0;
        if (aVal == null) return 1;
        if (bVal == null) return -1;

        // Numeric
        if (typeof aVal === 'number' && typeof bVal === 'number') {
            return sortConfig.direction === 'asc' ? aVal - bVal : bVal - aVal;
        }

        // Boolean
        if (typeof aVal === 'boolean') {
            return sortConfig.direction === 'asc' ? (aVal === bVal ? 0 : aVal ? -1 : 1) : (aVal === bVal ? 0 : aVal ? 1 : -1);
        }

        // String / Date
        const aStr = String(aVal).toLowerCase();
        const bStr = String(bVal).toLowerCase();
        if (sortConfig.direction === 'asc') return aStr.localeCompare(bStr);
        return bStr.localeCompare(aStr);
    });

    const handleSort = (key) => {
        setSortConfig(prev => ({
            key,
            direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc'
        }));
    };

    const SortIcon = ({ field }) => {
        if (sortConfig.key !== field) return <span className="text-slate-300 dark:text-slate-600 ml-1">↕</span>;
        return <span className="text-cyan-700 dark:text-cyan-300 ml-1">{sortConfig.direction === 'asc' ? '▲' : '▼'}</span>;
    };

    // 續開的盟串成一串：預設只列最新一季，往季收在「往季」展開裡；有搜尋或狀態篩選時改成平鋪，避免篩掉最新一季後找不到
    const grouping = filterStatus === 'all' && !searchTerm;
    const byId = new Map(leagues.map(l => [l.league_id, l]));
    const olderOf = (l) => {
        const out = [];
        const seen = new Set([l.league_id]);
        let p = byId.get(l.renewed_from);
        while (p && !seen.has(p.league_id)) { out.push(p); seen.add(p.league_id); p = byId.get(p.renewed_from); }
        return out;
    };
    const renewedInto = new Set(leagues.map(l => l.renewed_from).filter(id => id && byId.has(id)));
    const displayRows = [];
    (grouping ? sortedLeagues.filter(l => !renewedInto.has(l.league_id)) : sortedLeagues).forEach(l => {
        const older = grouping ? olderOf(l) : [];
        displayRows.push({ league: l, older, child: false });
        if (expanded.has(l.league_id)) older.forEach(o => displayRows.push({ league: o, older: [], child: true }));
    });
    const toggleExpand = (id) => setExpanded(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    // Summary stats
    const statusCounts = {};
    leagues.forEach(l => {
        statusCounts[l.status] = (statusCounts[l.status] || 0) + 1;
    });

    if (denied) return <AdminAccessDenied />;

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="text-center">
                    <div className="w-12 h-12 mx-auto mb-4 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
                    <div className="text-slate-600 dark:text-slate-300">載入聯盟資料中…</div>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl shadow-md p-8 max-w-md">
                    <div className="text-red-600 dark:text-red-300 text-lg font-bold mb-2">發生錯誤</div>
                    <div className="text-slate-600 dark:text-slate-300">{error}</div>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen py-6">
            <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8">
                {/* Header */}
                <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-3">
                        <button
                            onClick={() => router.push('/admin')}
                            className="p-2 rounded-2xl bg-white/90 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
                        >
                            <svg className="w-5 h-5 text-slate-600 dark:text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                            </svg>
                        </button>
                        <div>
                            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">聯盟監控</h1>
                            <p className="text-sm text-slate-500 dark:text-slate-400">系統內所有聯盟總覽</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-3">
                        <div className="text-sm text-slate-400 dark:text-slate-500">
                            共 {leagues.length} 個聯盟
                        </div>
                        <button
                            onClick={() => fetchData(true)}
                            disabled={refreshing}
                            className="px-3 py-1.5 rounded-2xl bg-white/90 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                            {refreshing ? '重新整理中…' : '重新整理'}
                        </button>
                    </div>
                </div>

                {/* Summary Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-3 mb-6">
                    <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 shadow-sm">
                        <div className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">總數</div>
                        <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">{leagues.length}</div>
                    </div>
                    {[
                        { status: 'pre-draft', label: '選秀前', color: 'text-yellow-600 dark:text-yellow-300' },
                        { status: 'post-draft & pre-season', label: '選秀後', color: 'text-orange-600 dark:text-orange-300' },
                        { status: 'drafting now', label: '選秀中', color: 'text-cyan-700 dark:text-cyan-300' },
                        { status: 'in season', label: '賽季中', color: 'text-green-600 dark:text-green-300' },
                        { status: 'playoffs', label: '季後賽', color: 'text-cyan-600 dark:text-cyan-300' },
                        { status: 'finished', label: '已結束', color: 'text-slate-500 dark:text-slate-400' },
                    ].map(item => (
                        <div key={item.status} className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 shadow-sm">
                            <div className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">{item.label}</div>
                            <div className={`text-2xl font-black mt-1 ${item.color}`}>{statusCounts[item.status] || 0}</div>
                        </div>
                    ))}
                </div>

                {/* 手動登錄逾期（#503）：沒有排程會收尾手動登錄的聯盟，逾期與已過硬停止的要人工追 */}
                {manualAlerts.length > 0 && (
                    <div role="alert" className="mb-6 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 shadow-sm dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
                        <div className="mb-2 font-bold">手動登錄逾期未送出（{manualAlerts.length}）</div>
                        <ul className="space-y-1">
                            {manualAlerts.map((l) => (
                                <li key={l.league_id} className="flex flex-wrap items-center gap-x-2">
                                    <a href={`/admin/league-monitor/${l.league_id}`} target="_blank" rel="noopener noreferrer" className="font-semibold underline">{l.league_name || l.league_id}</a>
                                    <span>管理員 {l.commissioner}</span>
                                    <span>{l.manual_draft.state === 'draft' ? '登錄中' : '還沒開始登錄'}</span>
                                    <span>期限 {l.manual_draft.deadline || '未設定'}</span>
                                    {l.manual_draft.pastHardStop && <span className="font-bold">已過開始計分日前 1 天，不能再送出，需要網站管理員處理</span>}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {/* Filters */}
                <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-4 mb-6 flex flex-wrap items-center gap-3">
                    <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="🔍 搜尋聯盟名稱、管理員或 ID…"
                        className="flex-1 min-w-[200px] px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500 focus:border-transparent"
                    />
                    <Dropdown
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value)}
                        className="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500 bg-white dark:bg-slate-800/60"
                    >
                        <option value="all" className="bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100">所有狀態</option>
                        {allStatuses.map(s => (
                            <option key={s} value={s} className="bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100">{getStatusLabel(s)}</option>
                        ))}
                    </Dropdown>
                    {(filterStatus !== 'all' || searchTerm) && (
                        <button
                            onClick={() => { setFilterStatus('all'); setSearchTerm(''); }}
                            className="text-xs text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-200 underline"
                        >
                            清除篩選
                        </button>
                    )}
                    <div className="text-xs text-slate-400 dark:text-slate-500">
                        顯示 {displayRows.length} / {leagues.length}
                    </div>
                </div>

                {/* Table */}
                <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="bg-slate-50 dark:bg-white/5 border-b border-slate-200 dark:border-slate-800">
                                    {[
                                        { key: 'league_name', label: '聯盟名稱', align: 'left' },
                                        { key: 'status', label: '狀態', align: 'center' },
                                        { key: 'current_members', label: '成員', align: 'center' },
                                        { key: 'commissioner', label: '管理員', align: 'left' },
                                        { key: 'scoring_type', label: '計分', align: 'center' },
                                        { key: 'draft_type', label: '選秀', align: 'center' },
                                        { key: 'live_draft_time', label: '選秀時間', align: 'center' },
                                        { key: 'start_scoring_on', label: '開始日', align: 'center' },
                                        { key: 'current_week', label: '週次', align: 'center' },
                                        { key: 'is_finalized', label: '已鎖定', align: 'center' },
                                        { key: 'created_at', label: '建立日', align: 'center' },
                                        { key: 'actions', label: '操作', align: 'center' },
                                    ].map(col => (
                                        <th
                                            key={col.key}
                                            onClick={() => col.key !== 'actions' && handleSort(col.key)}
                                            className={`px-3 py-3 text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider transition-colors select-none whitespace-nowrap ${col.key !== 'actions' ? 'cursor-pointer hover:text-slate-900 dark:hover:text-white' : ''} ${col.align === 'center' ? 'text-center' : 'text-left'}`}
                                        >
                                            {col.label}
                                            {col.key !== 'actions' && <SortIcon field={col.key} />}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                                {displayRows.length === 0 ? (
                                    <tr>
                                        <td colSpan={12} className="px-6 py-12 text-center text-slate-400 dark:text-slate-500">
                                            沒有符合條件的聯盟。
                                        </td>
                                    </tr>
                                ) : (
                                    displayRows.map(({ league, older, child }) => {
                                        const isFull = league.current_members + (league.pending_invites || 0) >= league.max_teams;
                                        const draftPassed = league.live_draft_time && new Date(league.live_draft_time) < new Date();

                                        return (
                                            <tr key={league.league_id} className={`hover:bg-sky-50/50 dark:hover:bg-sky-500/15 transition-colors ${child ? 'bg-slate-50/70 dark:bg-white/[0.03]' : ''}`}>
                                                {/* League Name */}
                                                <td className={`px-3 py-3 ${child ? 'pl-8' : ''}`}>
                                                    {child && <span className="mr-1 text-[10px] font-bold text-slate-400 dark:text-slate-500">↳ 往季</span>}
                                                    <button
                                                        onClick={() => router.push(`/league/${league.league_id}`)}
                                                        className="text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-200 font-semibold text-left hover:underline transition-colors max-w-[200px] truncate block"
                                                        title={league.league_name}
                                                    >
                                                        {league.league_name}
                                                    </button>
                                                    <div className="text-[10px] text-slate-400 dark:text-slate-500 font-mono mt-0.5 truncate max-w-[200px]" title={league.league_id}>
                                                        {league.league_id.slice(0, 8)}...
                                                    </div>
                                                    <button
                                                        type="button"
                                                        data-testid="toggle-test"
                                                        onClick={() => toggleTest(league)}
                                                        title={league.is_test ? '測試聯盟：不計入持有率、不出現在公開列表，只有成員與管理員看得到。點一下取消' : '點一下標成測試聯盟'}
                                                        className={`mt-1 rounded-full border px-2 py-0.5 text-[10px] font-bold transition-colors ${league.is_test ? 'border-amber-400 bg-amber-100 text-amber-800 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-200' : 'border-slate-300 text-slate-400 hover:border-amber-400 hover:text-amber-700 dark:border-white/15 dark:text-slate-500'}`}
                                                    >
                                                        {league.is_test ? '🧪 測試聯盟' : '標成測試'}
                                                    </button>
                                                    {older.length > 0 && (
                                                        <button
                                                            type="button"
                                                            data-testid="toggle-older"
                                                            aria-expanded={expanded.has(league.league_id)}
                                                            onClick={() => toggleExpand(league.league_id)}
                                                            className="ml-1 mt-1 rounded-full border border-cyan-300 px-2 py-0.5 text-[10px] font-bold text-cyan-700 hover:bg-cyan-50 dark:border-cyan-400/40 dark:text-cyan-300 dark:hover:bg-cyan-500/10"
                                                        >
                                                            {expanded.has(league.league_id) ? '▾' : '▸'} 往季 {older.length}
                                                        </button>
                                                    )}
                                                </td>

                                                {/* Status */}
                                                <td className="px-3 py-3 text-center">
                                                    <div className="flex flex-col items-center gap-1">
                                                        <Dropdown
                                                            value={league.status || 'pre-draft'}
                                                            onChange={(e) => handleStatusUpdate(league.league_id, e.target.value)}
                                                            disabled={updatingStatusLeagueId === league.league_id}
                                                            className={`px-2 py-1 rounded-md text-[11px] font-semibold border bg-white/90 dark:bg-slate-900/70 ${getStatusColor(league.status)} disabled:opacity-60 disabled:cursor-not-allowed`}
                                                        >
                                                            {statusOptions.map(status => (
                                                                <option key={status} value={status} className="bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100">
                                                                    {getStatusLabel(status)}
                                                                </option>
                                                            ))}
                                                        </Dropdown>
                                                        {updatingStatusLeagueId === league.league_id && (
                                                            <span className="text-[10px] text-slate-500 dark:text-slate-400">更新中…</span>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* Members */}
                                                <td className="px-3 py-3 text-center">
                                                    <span className={`font-mono font-bold ${isFull ? 'text-red-600 dark:text-red-300' : 'text-slate-700 dark:text-slate-200'}`}>
                                                        {league.current_members}/{league.max_teams}
                                                        {league.pending_invites > 0 && <span className="ml-1 text-xs font-semibold text-amber-600 dark:text-amber-300" title="邀請中的人先占一個席位">+{league.pending_invites} 邀請中</span>}
                                                    </span>
                                                </td>

                                                {/* Commissioner */}
                                                <td className="px-3 py-3 text-slate-700 dark:text-slate-200 max-w-[120px] truncate" title={league.commissioner}>
                                                    {league.commissioner}
                                                </td>

                                                {/* Scoring */}
                                                <td className="px-3 py-3 text-center">
                                                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">{getScoringLabel(league.scoring_type)}</span>
                                                </td>

                                                {/* Draft Type */}
                                                <td className="px-3 py-3 text-center">
                                                    <span className="text-xs text-slate-600 dark:text-slate-300">{league.draft_type === 'Live Draft' ? '即時' : '自動'}</span>
                                                </td>

                                                {/* Draft Time */}
                                                <td className="px-3 py-3 text-center whitespace-nowrap">
                                                    {league.live_draft_time ? (
                                                        <span className={`text-xs ${draftPassed ? 'text-slate-400 dark:text-slate-500 line-through' : 'text-slate-700 dark:text-slate-200'}`}>
                                                            {new Date(league.live_draft_time).toLocaleString('zh-TW', {
                                                                month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
                                                            })}
                                                        </span>
                                                    ) : (
                                                        <span className="text-xs text-slate-300 dark:text-slate-600">-</span>
                                                    )}
                                                </td>

                                                {/* Start Scoring */}
                                                <td className="px-3 py-3 text-center text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                                    {league.start_scoring_on || '-'}
                                                </td>

                                                {/* Current Week */}
                                                <td className="px-3 py-3 text-center">
                                                    {league.current_week != null ? (
                                                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">W{league.current_week}</span>
                                                    ) : (
                                                        <span className="text-slate-300 dark:text-slate-600">-</span>
                                                    )}
                                                </td>

                                                {/* Finalized */}
                                                <td className="px-3 py-3 text-center">
                                                    {league.is_finalized ? (
                                                        <span className="text-green-600 dark:text-green-300 font-bold">✓</span>
                                                    ) : (
                                                        <span className="text-slate-300 dark:text-slate-600">✗</span>
                                                    )}
                                                </td>

                                                {/* Created */}
                                                <td className="px-3 py-3 text-center text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                                    {new Date(league.created_at).toLocaleDateString('zh-TW', {
                                                        month: 'numeric', day: 'numeric'
                                                    })}
                                                </td>

                                                {/* Actions */}
                                                <td className="px-3 py-3 text-center whitespace-nowrap">
                                                    <div className="flex items-center justify-center gap-2">
                                                        <a href={`/admin/league-monitor/${league.league_id}`} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-200 hover:underline">概覽</a>
                                                        <span className="text-slate-300 dark:text-slate-600">|</span>
                                                        <a href={`/admin/league-monitor/${league.league_id}/matchups`} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-200 hover:underline">對戰</a>
                                                        <span className="text-slate-300 dark:text-slate-600">|</span>
                                                        <a href={`/admin/league-monitor/${league.league_id}/rosters`} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-200 hover:underline">陣容</a>
                                                        <span className="text-slate-300 dark:text-slate-600">|</span>
                                                        <a href={`/admin/league-monitor/${league.league_id}/transactions`} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-cyan-700 dark:text-cyan-300 hover:text-cyan-900 dark:hover:text-cyan-200 hover:underline">異動</a>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
}
