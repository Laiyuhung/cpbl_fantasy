import { redirect } from 'next/navigation'

// 舊網址：已合併到 /admin/league-monitor
export default function Page() {
  redirect('/admin/league-monitor?tab=standings')
}
