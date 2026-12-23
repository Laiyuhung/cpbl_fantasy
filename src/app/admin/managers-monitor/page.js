'use client';

import Dropdown from '@/components/Dropdown'
import { useCallback, useEffect, useMemo, useState } from 'react';
import AdminAccessDenied from '@/components/admin/AdminAccessDenied';
import PlayerLeaguesModal from '@/components/PlayerLeaguesModal';
import { useRouter } from '@/lib/client/navigation';
const defaultSummary = {
  total: 0,
  verified: 0,
  unverified: 0,
  mustChangePassword: 0,
  hasToken: 0,
  tokenActive: 0,
  tokenExpired: 0,
  resendHeavy: 0,
};

export default function ManagersMonitorPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [rows, setRows] = useState([]);
  const [detailFor, setDetailFor] = useState(null); // 點名稱：看這位玩家參與的聯盟與成績
  const [summary, setSummary] = useState(defaultSummary);
  const [searchTerm, setSearchTerm] = useState('');
  const [verifiedFilter, setVerifiedFilter] = useState('all');
  const [tokenFilter, setTokenFilter] = useState('all');
  const [passwordFilter, setPasswordFilter] = useState('all');

  const fetchManagers = useCallback(async (manual = false) => {
    if (manual) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');
    try {
      const res = await fetch('/api/admin/managers');
      if (res.status === 401 || res.status === 403) {
        setAccessDenied(true);
        return;
      }

      const data = await res.json();
      if (!data.success) {
        setError(data.error || '讀取玩家資料表狀態失敗');
        return;
      }

      setRows(data.managers || []);
      setSummary(data.summary || defaultSummary);
    } catch (err) {
      console.error('Managers monitor fetch failed:', err);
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
    fetchManagers();
  }, [fetchManagers]);

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        const text = [row.name, row.email_address, row.manager_id].join(' ').toLowerCase();
        if (!text.includes(term)) return false;
      }

      if (verifiedFilter === 'verified' && !row.email_verified) return false;
      if (verifiedFilter === 'unverified' && row.email_verified) return false;

      if (tokenFilter === 'active' && !row.verification_token_active) return false;
      if (tokenFilter === 'expired' && !row.verification_token_expired) return false;
      if (tokenFilter === 'none' && row.has_verification_token) return false;

      if (passwordFilter === 'must-change' && !row.must_change_password) return false;
      if (passwordFilter === 'normal' && row.must_change_password) return false;

      return true;
    });
  }, [rows, searchTerm, verifiedFilter, tokenFilter, passwordFilter]);

  const formatTime = (value) => {
    if (!value) return '-';
    return new Date(value).toLocaleString('zh-TW', { hour12: false });
  };

  if (accessDenied) return <AdminAccessDenied />;

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 mx-auto mb-4 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
          <div className="text-slate-600 dark:text-slate-300">載入玩家帳號狀態中…</div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="bg-white/90 dark:bg-slate-900/70 rounded-lg shadow-md p-8 max-w-md">
          <div className="text-red-600 dark:text-red-300 text-lg font-bold mb-2">錯誤</div>
          <div className="text-slate-600 dark:text-slate-300">{error}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="py-6">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push('/admin')}
              className="p-2 rounded-lg bg-white/90 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
            >
              <svg className="w-5 h-5 text-slate-600 dark:text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div>
              <h1 className="text-2xl font-bold text-slate-900 dark:text-white">玩家帳號監控</h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">追蹤 public.managers 的帳號驗證與 token 狀態</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-sm text-slate-400 dark:text-slate-500">{rows.length} rows</div>
            <button
              onClick={() => fetchManagers(true)}
              disabled={refreshing}
              className="px-3 py-1.5 rounded-lg bg-white/90 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {refreshing ? '重新整理中…' : '重新整理'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 mb-6">
          {[
            ['總數', summary.total, 'text-slate-900 dark:text-white'],
            ['已驗證', summary.verified, 'text-green-600 dark:text-green-300'],
            ['未驗證', summary.unverified, 'text-amber-600 dark:text-amber-300'],
            ['必須改密碼', summary.mustChangePassword, 'text-red-600 dark:text-red-300'],
            ['有 Token', summary.hasToken, 'text-cyan-600 dark:text-cyan-300'],
            ['Token 有效', summary.tokenActive, 'text-teal-600 dark:text-teal-300'],
            ['Token 過期', summary.tokenExpired, 'text-orange-600 dark:text-orange-300'],
            ['重寄 ≥ 3 次', summary.resendHeavy, 'text-slate-600 dark:text-slate-300'],
          ].map(([label, val, cls]) => (
            <div key={label} className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 p-3 shadow-sm backdrop-blur">
              <div className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider">{label}</div>
              <div className={`text-2xl font-black mt-1 ${cls}`}>{val}</div>
            </div>
          ))}
        </div>

        <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-4 mb-6 flex flex-wrap items-center gap-3 backdrop-blur">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="搜尋名稱、信箱或玩家 ID"
            className="flex-1 min-w-[220px] px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500/60 focus:border-transparent bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
          />

          <Dropdown
            value={verifiedFilter}
            onChange={(e) => setVerifiedFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500/60 bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
          >
            <option value="all">全部驗證狀態</option>
            <option value="verified">已驗證</option>
            <option value="unverified">未驗證</option>
          </Dropdown>

          <Dropdown
            value={tokenFilter}
            onChange={(e) => setTokenFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500/60 bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
          >
            <option value="all">全部 Token 狀態</option>
            <option value="active">Token 有效</option>
            <option value="expired">Token 過期</option>
            <option value="none">沒有 Token</option>
          </Dropdown>

          <Dropdown
            value={passwordFilter}
            onChange={(e) => setPasswordFilter(e.target.value)}
            className="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500/60 bg-white dark:bg-slate-800/60 text-slate-900 dark:text-white"
          >
            <option value="all">全部密碼狀態</option>
            <option value="must-change">必須改密碼</option>
            <option value="normal">正常</option>
          </Dropdown>

          {(searchTerm || verifiedFilter !== 'all' || tokenFilter !== 'all' || passwordFilter !== 'all') && (
            <button
              onClick={() => {
                setSearchTerm('');
                setVerifiedFilter('all');
                setTokenFilter('all');
                setPasswordFilter('all');
              }}
              className="text-xs text-cyan-600 dark:text-cyan-300 hover:text-cyan-800 dark:hover:text-cyan-300 underline"
            >
              清除
            </button>
          )}

          <div className="text-xs text-slate-400 dark:text-slate-500">Showing {filteredRows.length} of {rows.length}</div>
        </div>

        <div className="bg-white/90 dark:bg-slate-900/70 rounded-lg border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-white/5 border-b border-slate-200 dark:border-slate-800">
                  <th className="px-3 py-3 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">名稱</th>
                  <th className="px-3 py-3 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">電子信箱</th>
                  <th className="px-3 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">已驗證</th>
                  <th className="px-3 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">必須改密碼</th>
                  <th className="px-3 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Token 狀態</th>
                  <th className="px-3 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">寄送次數</th>
                  <th className="px-3 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">上次寄送</th>
                  <th className="px-3 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Token 到期</th>
                  <th className="px-3 py-3 text-center text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">建立時間</th>
                  <th className="px-3 py-3 text-left text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">玩家 ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-6 py-12 text-center text-slate-400 dark:text-slate-500">
                      沒有符合目前篩選條件的資料。
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => (
                    <tr key={row.manager_id} className="hover:bg-cyan-50/40 transition-colors">
                      <td className="px-3 py-3 max-w-[140px]"><button type="button" data-testid="manager-name" onClick={() => setDetailFor({ id: row.manager_id, name: row.name })} className="block max-w-full truncate text-left font-medium text-cyan-700 underline-offset-2 hover:underline dark:text-cyan-300" title={`${row.name}：點擊看參與的聯盟與成績`}>{row.name}</button></td>
                      <td className="px-3 py-3 text-slate-700 dark:text-slate-200 max-w-[220px] truncate" title={row.email_address}>{row.email_masked}</td>
                      <td className="px-3 py-3 text-center">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${row.email_verified ? 'bg-green-100 dark:bg-green-500/15 text-green-800 dark:text-green-300 border-green-300 dark:border-green-500/30' : 'bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-500/30'}`}>
                          {row.email_verified ? '是' : '否'}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${row.must_change_password ? 'bg-red-100 dark:bg-red-500/15 text-red-800 dark:text-red-300 border-red-300 dark:border-red-500/30' : 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'}`}>
                          {row.must_change_password ? '需要' : '否'}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center">
                        {row.verification_token_active ? (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border bg-cyan-100 dark:bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border-cyan-300 dark:border-cyan-500/30">有效</span>
                        ) : row.verification_token_expired ? (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border bg-orange-100 dark:bg-orange-500/15 text-orange-800 dark:text-orange-300 border-orange-300 dark:border-orange-500/30">已過期</span>
                        ) : (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700">無</span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-slate-700 dark:text-slate-200">{row.verification_email_sent_count}</td>
                      <td className="px-3 py-3 text-center text-slate-600 dark:text-slate-300 whitespace-nowrap">{formatTime(row.last_verification_email_sent_at)}</td>
                      <td className="px-3 py-3 text-center text-slate-600 dark:text-slate-300 whitespace-nowrap">{formatTime(row.verification_token_expires)}</td>
                      <td className="px-3 py-3 text-center text-slate-600 dark:text-slate-300 whitespace-nowrap">{formatTime(row.created_at)}</td>
                      <td className="px-3 py-3 text-slate-400 dark:text-slate-500 font-mono text-xs max-w-[180px] truncate" title={row.manager_id}>{row.manager_id}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <PlayerLeaguesModal reveal manager={detailFor} onClose={() => setDetailFor(null)} />
    </div>
  );
}
