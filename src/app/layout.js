import './globals.css'
import GuardLayout from './guard'
import NoticeHost from '@/components/NoticeHost'
import { SpeedInsights } from '@vercel/speed-insights/next'

export const metadata = {
  title: 'CPBL Fantasy',
  description: 'Fantasy baseball game for CPBL',
}

export default function RootLayout({ children }) {
  return (
    // 預設深色；使用者選淺色時由 useTheme 在瀏覽器端移除 dark class，
    // 所以這個屬性會跟伺服器輸出不同，需要 suppressHydrationWarning
    <html lang="zh-Hant" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('sidebar')==='collapsed')document.documentElement.dataset.sidebar='collapsed'}catch(e){}" }} />
      </head>
      <body className="antialiased">
        <GuardLayout>
          {children}
        </GuardLayout>
        <NoticeHost />
        <SpeedInsights />
      </body>
    </html>
  )
}
