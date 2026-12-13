import { cookies } from 'next/headers'
import { USER_COOKIE, SESSION_COOKIE } from '@/lib/shared/session'

export async function POST() {
  const cookieStore = await cookies() // Next.js 15 起 cookies() 需 await
  cookieStore.delete(USER_COOKIE)
  cookieStore.delete(SESSION_COOKIE)
  return Response.json({ success: true, message: '登出成功' })
}
