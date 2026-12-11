import { redirect } from 'next/navigation'

// 舊網址：這個開關已經放到後台首頁
export default function Page() {
  redirect('/admin')
}
