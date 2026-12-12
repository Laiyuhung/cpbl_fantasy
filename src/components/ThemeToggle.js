'use client'

import { useTheme } from '@/lib/client/theme'

/** 深／淺色切換鈕。外觀由 className 決定，讓導覽列和認證頁可以各自調整。 */
export default function ThemeToggle({ className = '' }) {
  const { theme, toggleTheme } = useTheme()
  const label = theme === 'dark' ? '切換為淺色模式' : '切換為深色模式'

  return (
    <button type="button" onClick={toggleTheme} aria-label={label} title={label} className={className}>
      {theme === 'dark' ? (
        // 太陽：點了切到淺色
        <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1.5m0 15V21m9-9h-1.5M4.5 12H3m15.364-6.364l-1.06 1.06M6.697 17.303l-1.061 1.061m12.728 0l-1.06-1.06M6.697 6.697L5.636 5.636M12 7.5a4.5 4.5 0 100 9 4.5 4.5 0 000-9z" />
        </svg>
      ) : (
        // 月亮：點了切到深色
        <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75 9.75 9.75 0 018.25 6c0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25 9.75 9.75 0 0012.75 21a9.753 9.753 0 009.002-5.998z" />
        </svg>
      )}
    </button>
  )
}
