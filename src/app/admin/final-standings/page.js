'use client';

import Dropdown from '@/components/Dropdown'
import { useEffect, useState } from 'react';

export default function FinalStandingsAdmin() {
  const [leagues, setLeagues] = useState([]);
  const [selectedLeague, setSelectedLeague] = useState(null);
  const [members, setMembers] = useState([]);
  const [currentStandings, setCurrentStandings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [userId, setUserId] = useState(null);

  useEffect(() => {
    // 網站用自己的登入機制（不是 Supabase Auth），權限由後端 API 檢查，這裡直接載入聯盟清單
    fetchLeagues();
  }, []);

  const fetchLeagues = async (userId) => {
    try {
      const response = await fetch('/api/admin/leagues');
      const result = await response.json();
      
      if (result.success) {
        setLeagues(result.leagues || []);
      } else {
        setMessage('載入聯盟失敗');
      }
    } catch (error) {
      console.error('Error fetching leagues:', error);
      setMessage('載入聯盟失敗');
    } finally {
      setLoading(false);
    }
  };

  const fetchLeagueMembers = async (leagueId) => {
    try {
      const membersRes = await fetch(`/api/admin/leagues/${leagueId}/members`);
      const membersJson = await membersRes.json();
      if (!membersRes.ok || !membersJson.success) throw new Error(membersJson.error || 'failed');
      const membersData = membersJson.members;
      setMembers(membersData || []);
      
      // Fetch current final standings using API
      const response = await fetch(`/api/admin/leagues/${leagueId}/final-standings`);
      const result = await response.json();
      
      if (result.success && result.standings && result.standings.length > 0) {
        setCurrentStandings(result.standings);
      } else {
        // Initialize with default rankings based on member order
        const initialStandings = (membersData || []).map((member, index) => ({
          manager_id: member.manager_id,
          rank: index + 1
        }));
        setCurrentStandings(initialStandings);
      }
    } catch (error) {
      console.error('Error fetching league members:', error);
      setMessage('載入聯盟成員失敗');
    }
  };

  const handleLeagueChange = (leagueId) => {
    const league = leagues.find(l => l.league_id === leagueId);
    setSelectedLeague(league);
    if (league) {
      fetchLeagueMembers(leagueId);
    }
  };

  const handleRankChange = (managerId, newRank) => {
    setCurrentStandings(prev => 
      prev.map(standing => 
        standing.manager_id === managerId 
          ? { ...standing, rank: parseInt(newRank) || 1 }
          : standing
      )
    );
  };

  const handleSave = async () => {
    if (!selectedLeague) return;
    
    setSaving(true);
    setMessage('');
    
    try {
      const response = await fetch(`/api/admin/leagues/${selectedLeague.league_id}/final-standings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ standings: currentStandings }),
      });

      const result = await response.json();
      
      if (result.success) {
        setMessage('✅ 最終排名已儲存！');
        // Refresh standings
        fetchLeagueMembers(selectedLeague.league_id);
      } else {
        setMessage(`❌ Error: ${result.error}`);
      }
    } catch (error) {
      console.error('Error saving final standings:', error);
      setMessage('❌ 儲存最終排名失敗');
    } finally {
      setSaving(false);
    }
  };

  const getManagerName = (managerId) => {
    const member = members.find(m => m.manager_id === managerId);
    return member?.nickname || member?.managers?.name || 'Unknown';
  };

  const getManagerRole = (managerId) => {
    const member = members.find(m => m.manager_id === managerId);
    return member?.role || 'Member';
  };

  return (
    <div className="p-4 sm:p-8">
      <div className="max-w-6xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl sm:text-4xl font-black mb-2 text-slate-900 dark:text-white">
            最終排名管理
          </h1>
          <p className="text-cyan-700 dark:text-cyan-300 text-sm">
            管理各聯盟的最終排名
          </p>
        </div>

        {/* League Selection */}
        <div className="bg-slate-100/70 dark:bg-white/5 backdrop-blur-lg border border-slate-200 dark:border-white/10 rounded-2xl p-6 mb-6">
          <label className="block text-sm font-bold text-cyan-700 dark:text-cyan-300 mb-2">
            選擇聯盟
          </label>
          <Dropdown
            value={selectedLeague?.league_id || ''}
            onChange={(e) => handleLeagueChange(e.target.value)}
            className="w-full px-4 py-3 bg-white dark:bg-slate-800/60 border border-cyan-200 dark:border-cyan-500/30 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/60"
          >
            <option value="">選擇聯盟…</option>
            {leagues.map(league => (
              <option key={league.league_id} value={league.league_id}>
                {league.league_name}
              </option>
            ))}
          </Dropdown>
        </div>

        {/* Standings Editor */}
        {selectedLeague && (
          <div className="bg-slate-100/70 dark:bg-white/5 backdrop-blur-lg border border-slate-200 dark:border-white/10 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-black text-slate-900 dark:text-white">
                {selectedLeague.league_name} - Final Standings
              </h2>
              <button
                onClick={handleSave}
                disabled={saving}
                className="bg-cyan-600 hover:bg-cyan-500 px-6 py-2 text-white font-bold rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950"
              >
                {saving ? '儲存中…' : '儲存排名'}
              </button>
            </div>

            {message && (
              <div className={`mb-4 px-4 py-2 rounded-lg ${
                message.includes('✅') 
                  ? 'bg-green-50 dark:bg-green-500/20 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-500/30' 
                  : 'bg-red-50 dark:bg-red-500/20 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/30'
              }`}>
                {message}
              </div>
            )}

            {members.length === 0 ? (
              <div className="text-center py-8 text-slate-500 dark:text-white/40">
                這個聯盟沒有成員
              </div>
            ) : (
              <div className="space-y-3">
                {currentStandings.map((standing) => (
                  <div
                    key={standing.manager_id}
                    className="flex items-center gap-4 p-4 bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200 dark:border-white/10 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/80 transition-all"
                  >
                    <div className="flex items-center gap-3 flex-1">
                      <div className={`w-10 h-10 rounded-full flex items-center justify-center font-black text-lg ${
                        standing.rank === 1 
                          ? 'bg-yellow-500 text-yellow-900' 
                          : standing.rank === 2 
                            ? 'bg-slate-200 dark:bg-slate-600/80 text-gray-900' 
                            : standing.rank === 3 
                              ? 'bg-orange-600 text-orange-100' 
                              : 'bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-300'
                      }`}>
                        {standing.rank}
                      </div>
                      <div className="flex-1">
                        <div className="text-slate-900 dark:text-white font-bold">
                          {getManagerName(standing.manager_id)}
                        </div>
                        <div className="text-xs text-cyan-700 dark:text-cyan-300">
                          {getManagerRole(standing.manager_id)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-sm text-cyan-700 dark:text-cyan-300">名次：</label>
                      <input
                        type="number"
                        min="1"
                        max={members.length}
                        value={standing.rank}
                        onChange={(e) => handleRankChange(standing.manager_id, e.target.value)}
                        className="w-20 px-3 py-2 bg-slate-100 dark:bg-slate-700/60 border border-cyan-200 dark:border-cyan-500/30 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/60"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!selectedLeague && (
          <div className="bg-slate-100/70 dark:bg-white/5 backdrop-blur-lg border border-slate-200 dark:border-white/10 rounded-2xl p-12 text-center">
            <div className="text-6xl mb-4">🏆</div>
            <p className="text-slate-500 dark:text-white/40 text-lg">
              選擇一個聯盟來管理最終排名
            </p>
          </div>
        )}
      </div>
    </div>
  );
}