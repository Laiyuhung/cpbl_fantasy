'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getUsernameInfo } from '@/lib/client/usernameClient'

const MAX_TITLE = 80;
const MAX_CONTENT = 5000;

export default function AdminAnnouncementsPage() {
  const router = useRouter();
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [announcements, setAnnouncements] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [message, setMessage] = useState('');
  const [editingWasActive, setEditingWasActive] = useState(false);
  const [error, setError] = useState('');

  const [formData, setFormData] = useState({
    title: '',
    content: '',
    is_active: true
  });

  // Check admin access and load announcements
  useEffect(() => {
    const checkAccess = async () => {
      try {
        const userIdCookie = document.cookie
          .split('; ')
          .find(row => row.startsWith('user_id='));
        const userId = userIdCookie?.split('=')[1];

        if (!userId) {
          router.push('/login');
          return;
        }

        // Check if user is admin
        const adminData = await getUsernameInfo()

        if (!(adminData?.is_admin ?? adminData?.isAdmin)) {
          router.push('/home');
          return;
        }

        setIsAdmin(true);
        loadAnnouncements(userId);
      } catch (e) {
        console.error('Error checking access:', e);
        setError('無法驗證管理員權限');
      } finally {
        setLoading(false);
      }
    };

    checkAccess();
  }, [router]);

  const loadAnnouncements = async (userId) => {
    try {
      const res = await fetch(`/api/admin/announcements?userId=${userId}`);
      const data = await res.json();

      if (data.success) {
        setAnnouncements(data.announcements);
      } else {
        setError(data.error || '讀取公告失敗');
      }
    } catch (e) {
      console.error('Error loading announcements:', e);
      setError('載入公告失敗');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    // 和後端同一組限制（後端才是真正擋的人）
    if (!formData.title.trim() || !formData.content.trim()) { setError('請提供標題與內容'); return; }
    if (formData.title.trim().length > MAX_TITLE) { setError(`標題最多 ${MAX_TITLE} 字`); return; }
    if (formData.content.trim().length > MAX_CONTENT) { setError(`內容最多 ${MAX_CONTENT} 字`); return; }
    // 新發佈（新公告直接發佈，或草稿改成發佈）會通知所有使用者
    const willNotify = formData.is_active && !editingWasActive;
    if (willNotify && !window.confirm('發佈後會對【所有使用者】發送站內通知與推播，確定要發佈嗎？')) return;
    setSaving(true);
    setMessage('');
    setError('');

    try {
      const userIdCookie = document.cookie
        .split('; ')
        .find(row => row.startsWith('user_id='));
      const userId = userIdCookie?.split('=')[1];

      const method = editingId ? 'PUT' : 'POST';
      const url = editingId
        ? `/api/admin/announcements?userId=${userId}&id=${editingId}`
        : `/api/admin/announcements?userId=${userId}`;

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData)
      });

      const data = await res.json();

      if (data.success) {
        setMessage(data.message);
        setFormData({ title: '', content: '', is_active: true });
        setEditingId(null);
        setEditingWasActive(false);
        setShowForm(false);
        loadAnnouncements(userId);
      } else {
        setError(data.error || '儲存公告失敗');
      }
    } catch (e) {
      console.error('Error saving announcement:', e);
      setError('儲存公告失敗');
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (announcement) => {
    setEditingId(announcement.id);
    setEditingWasActive(Boolean(announcement.is_active));
    setFormData({
      title: announcement.title,
      content: announcement.content,
      is_active: announcement.is_active
    });
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    if (!confirm('確定要刪除這個公告嗎？')) return;

    setDeleting(id);
    setMessage('');
    setError('');

    try {
      const userIdCookie = document.cookie
        .split('; ')
        .find(row => row.startsWith('user_id='));
      const userId = userIdCookie?.split('=')[1];

      const res = await fetch(`/api/admin/announcements?userId=${userId}&id=${id}`, {
        method: 'DELETE'
      });

      const data = await res.json();

      if (data.success) {
        setMessage(data.message);
        loadAnnouncements(userId);
      } else {
        setError(data.error || '刪除公告失敗');
      }
    } catch (e) {
      console.error('Error deleting announcement:', e);
      setError('刪除公告失敗');
    } finally {
      setDeleting(null);
    }
  };

  const handleCancel = () => {
    setShowForm(false);
    setEditingId(null);
    setEditingWasActive(false);
    setFormData({ title: '', content: '', is_active: true });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="inline-block animate-spin">
            <div className="w-12 h-12 border-4 border-cyan-200 dark:border-cyan-500/30 border-t-cyan-500 rounded-full"></div>
          </div>
          <p className="mt-4 text-slate-500 dark:text-slate-400">載入中…</p>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return null;
  }

  return (
    <div className="p-8">
      <div className="max-w-4xl mx-auto">
        {/* Back Button */}
        <div className="mb-8">
          <button
            onClick={() => router.push('/admin')}
            className="text-cyan-600 dark:text-cyan-400 hover:text-cyan-700 dark:hover:text-cyan-300 flex items-center gap-2 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            返回後台
          </button>
        </div>

        {/* Header */}
        <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur-lg border border-cyan-200 dark:border-cyan-500/30 rounded-2xl p-8 shadow-2xl mb-8 backdrop-blur">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-4xl font-black text-slate-900 dark:text-white mb-2">公告</h1>
              <p className="text-slate-700 dark:text-slate-300">
                管理所有使用者都會看到的系統公告
              </p>
            </div>
            {!showForm && (
              <button
                onClick={() => setShowForm(true)}
                className="bg-green-600 hover:bg-green-500 text-white font-bold px-6 py-3 rounded-lg border border-green-200 dark:border-green-500/30 shadow-lg shadow-green-500/30 transition-all"
              >
                新增公告
              </button>
            )}
          </div>
        </div>

        {/* Messages */}
        {message && (
          <div className="mb-6 p-4 bg-green-50 dark:bg-green-500/20 border border-green-200 dark:border-green-500/30 rounded-lg">
            <p className="text-green-700 dark:text-green-300 font-semibold">{message}</p>
          </div>
        )}

        {error && (
          <div className="mb-6 p-4 bg-red-50 dark:bg-red-500/20 border border-red-200 dark:border-red-500/30 rounded-lg">
            <p className="text-red-700 dark:text-red-300 font-semibold">{error}</p>
          </div>
        )}

        {/* Form */}
        {showForm && (
          <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur-lg border border-cyan-200 dark:border-cyan-500/30 rounded-2xl p-8 shadow-2xl mb-8 backdrop-blur">
            <h2 className="text-2xl font-black text-slate-900 dark:text-white mb-6">
              {editingId ? '編輯公告' : '建立新公告'}
            </h2>

            <form onSubmit={handleSubmit} className="space-y-6">
              <div>
                <label className="block text-sm font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
                  標題
                </label>
                <input
                  type="text"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  placeholder="輸入公告標題"
                  maxLength={MAX_TITLE}
                  className="w-full px-4 py-3 bg-slate-100 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-cyan-200 dark:focus:border-cyan-500/30 focus:bg-slate-100 dark:focus:bg-slate-700/60"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2">
                  內容
                </label>
                <textarea
                  value={formData.content}
                  onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                  placeholder="輸入公告內容"
                  maxLength={MAX_CONTENT}
                  rows={6}
                  className="w-full px-4 py-3 bg-slate-100 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-cyan-200 dark:focus:border-cyan-500/30 focus:bg-slate-100 dark:focus:bg-slate-700/60 resize-none"
                  required
                />
              </div>

              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  id="is_active"
                  checked={formData.is_active}
                  onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                  className="w-5 h-5 rounded border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700/60 text-cyan-600 focus:ring-cyan-500/60"
                />
                <label htmlFor="is_active" className="text-slate-900 dark:text-white font-semibold">
                  立即發佈（設為啟用）
                </label>
              </div>
              <p className="-mt-3 text-xs text-slate-500 dark:text-slate-400">
                {formData.is_active && !editingWasActive
                  ? '發佈時會同時發站內通知與推播給所有使用者（通知總開關關閉時不發）。'
                  : editingWasActive ? '這則公告已經發佈過，修改內容不會再次通知。' : '草稿不會通知，之後改成發佈時才會通知。'}
              </p>

              <div className="flex gap-4">
                <button
                  type="submit"
                  disabled={saving}
                  className="bg-cyan-600 hover:bg-cyan-500 flex-1 py-3 px-6 text-white font-bold rounded-lg border border-cyan-200 dark:border-cyan-500/30 shadow-lg shadow-cyan-500/30 transition-all disabled:opacity-50 disabled:cursor-not-allowed dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950"
                >
                  {saving ? (
                    <span className="flex items-center justify-center gap-2">
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                      儲存中…
                    </span>
                  ) : (
                    editingId ? '更新公告' : '建立公告'
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCancel}
                  className="px-6 py-3 bg-slate-100 dark:bg-slate-700/50 hover:bg-slate-200 dark:hover:bg-slate-600/80 text-slate-900 dark:text-white font-bold rounded-lg border border-slate-200 dark:border-slate-700 transition-all"
                >
                  取消
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Announcements List */}
        <div className="space-y-4">
          {announcements.length === 0 ? (
            <div className="bg-white/90 dark:bg-slate-900/70 backdrop-blur-lg border border-cyan-200 dark:border-cyan-500/30 rounded-2xl p-8 text-center backdrop-blur">
              <p className="text-slate-500 dark:text-slate-400">還沒有公告</p>
            </div>
          ) : (
            announcements.map((announcement) => (
              <div
                key={announcement.id}
                className="bg-white/90 dark:bg-slate-900/70 backdrop-blur-lg border border-cyan-200 dark:border-cyan-500/30 rounded-2xl p-6 shadow-sm hover:border-cyan-200 dark:hover:border-cyan-500/30 transition-all backdrop-blur"
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="text-xl font-bold text-slate-900 dark:text-white">{announcement.title}</h3>
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold ${
                          announcement.is_active
                            ? 'bg-green-50 dark:bg-green-500/20 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-500/30'
                            : 'bg-slate-200 dark:bg-slate-600/20 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {announcement.is_active ? '已發佈' : '草稿'}
                      </span>
                    </div>
                    <p className="text-slate-500 dark:text-slate-400 text-sm mb-3 whitespace-pre-wrap">
                      {announcement.content}
                    </p>
                    <p className="text-slate-500 text-xs">
                      建立時間：{new Date(announcement.created_at).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })}
                    </p>
                  </div>
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={() => handleEdit(announcement)}
                    className="flex-1 px-4 py-2 bg-cyan-50 dark:bg-cyan-500/20 hover:bg-cyan-50 dark:hover:bg-cyan-500/30 text-cyan-700 dark:text-cyan-300 font-bold rounded-lg border border-cyan-200 dark:border-cyan-500/30 transition-all"
                  >
                    編輯
                  </button>
                  <button
                    onClick={() => handleDelete(announcement.id)}
                    disabled={deleting === announcement.id}
                    className="flex-1 px-4 py-2 bg-red-50 dark:bg-red-500/20 hover:bg-red-50 dark:hover:bg-red-500/30 text-red-700 dark:text-red-300 font-bold rounded-lg border border-red-200 dark:border-red-500/30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {deleting === announcement.id ? '刪除中…' : '刪除'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
