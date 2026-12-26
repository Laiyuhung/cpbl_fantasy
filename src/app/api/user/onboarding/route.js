import { withApi } from '@/lib/server/handler'
import { markOnboardingSeen } from '@/lib/server/domains/leagueRead'

// 記錄「這個帳號看過首頁的新手引導了」。只能改自己的（身分取自登入 session，不收 user_id）；冪等。
export const POST = withApi(async (_request, _context, { userId }) => markOnboardingSeen(userId), {
  access: 'session',
  label: 'user/onboarding',
})
