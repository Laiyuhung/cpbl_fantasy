import { redirect } from 'next/navigation'

// 舊網址：已合併到 /admin/cpbl-data
export default function Page() {
  redirect('/admin/cpbl-data?tab=games')
}
