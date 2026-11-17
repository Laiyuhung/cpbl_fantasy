import { useEffect, useState } from 'react';
import Link from 'next/link';

/**
 * Hook to display latest announcements
 * @returns {JSX.Element} Announcement banner component
 */
export function useAnnouncementBanner(initialAnnouncements = null) {
  const [announcements, setAnnouncements] = useState(initialAnnouncements || []);
  const [loading, setLoading] = useState(initialAnnouncements === null);
  const [showBanner, setShowBanner] = useState(true);

  useEffect(() => {
    if (initialAnnouncements !== null) {
      setAnnouncements(initialAnnouncements);
      setLoading(false);
      return;
    }

    const fetchAnnouncements = async () => {
      try {
        const res = await fetch('/api/announcements');
        const data = await res.json();

        if (data.success && data.announcements.length > 0) {
          setAnnouncements(data.announcements);
        }
      } catch (e) {
        console.error('Error fetching announcements:', e);
      } finally {
        setLoading(false);
      }
    };

    fetchAnnouncements();
  }, [initialAnnouncements]);

  // If no announcements, don't render anything
  if (loading || announcements.length === 0 || !showBanner) {
    return null;
  }

  const latest = announcements[0];

  return (
    <Link href="/announcements">
      <div className="group relative border rounded-xl p-4 sm:p-5 mb-6 cursor-pointer transition-all duration-300 bg-amber-50 border-amber-300 hover:border-amber-400 hover:shadow-md dark:bg-amber-500/10 dark:border-amber-500/40 dark:hover:border-amber-500/60 dark:hover:shadow-lg dark:hover:shadow-amber-500/10">
        <div className="flex items-start gap-4">
          <div className="flex-shrink-0">
            <div className="flex items-center justify-center h-8 w-8 rounded-md border bg-amber-100 border-amber-300 dark:bg-amber-500/20 dark:border-amber-500/40">
              {/* 擴音器 */}
              <svg className="h-5 w-5 text-amber-600 dark:text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
              </svg>
            </div>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold tracking-wider text-amber-700 dark:text-amber-300">重要公告</p>
            <p className="text-sm sm:text-base mt-1 line-clamp-2 transition-colors text-amber-900 dark:text-amber-100 dark:group-hover:text-white">
              {latest.title}
            </p>
          </div>
          <button
            onClick={(e) => {
              e.preventDefault();
              setShowBanner(false);
            }}
            aria-label="關閉公告"
            className="flex-shrink-0 transition-colors text-amber-600 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    </Link>
  );
}

/**
 * Component to display announcement banner
 */
export function AnnouncementBanner({ initialAnnouncements = null }) {
  return useAnnouncementBanner(initialAnnouncements);
}
