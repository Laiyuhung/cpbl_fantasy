// 聯盟頁的進入檢查（league/[leagueId]/layout.js 用）：純函式，注入取資料的函式，方便測試。
//
// 回傳 { status, isAdmin, role, error }
//   status: 'ok'（可進入）｜'login'（要先登入）｜'denied'（不是成員）｜'error'（驗證失敗，但不擋人，維持原本行為）
//
// 身分（是不是網站管理員）與成員清單互不依賴，同時查；成員清單來自輕量的 /api/league/[id]
// （有 15 秒伺服器端快取）。剛加入聯盟的人可能還看不到自己，所以被擋下前用不走快取的方式再確認一次。
export async function checkLeagueAccess({ currentUserId, getUser, fetchMembers, onAdminCheckError, allowPublicOverview = false }) {
  const [userResult, membersResult] = await Promise.allSettled([
    getUser(),
    currentUserId ? fetchMembers(false) : Promise.resolve(null),
  ])

  let isAdmin = false
  if (userResult.status === 'fulfilled') {
    isAdmin = Boolean(userResult.value?.is_admin)
  } else if (onAdminCheckError) {
    onAdminCheckError(userResult.reason)
  }

  if (!currentUserId) {
    return isAdmin ? { status: 'ok', isAdmin, role: '', error: '' } : { status: 'login', isAdmin, role: '', error: '請先登入才能查看這個聯盟' }
  }
  if (membersResult.status === 'rejected') {
    return { status: 'error', isAdmin, role: '', error: '驗證權限失敗' }
  }

  let result = membersResult.value
  if (!(result?.success && result.members)) return { status: 'ok', isAdmin, role: '', error: '' }

  let me = result.members.find((m) => m.manager_id === currentUserId)
  // 僅聯盟首頁可用伺服器已授權的公開資料，子頁仍要求成員資格。
  if (!me && !isAdmin && allowPublicOverview && result.league?.make_league_publicly_viewable === 'Yes') {
    return { status: 'ok', isAdmin: false, role: '', error: '' }
  }
  if (!me && !isAdmin) {
    try {
      const fresh = await fetchMembers(true)
      if (fresh?.success && fresh.members) {
        result = fresh
        me = fresh.members.find((m) => m.manager_id === currentUserId)
      }
    } catch { /* 再確認失敗就以第一次的結果為準 */ }
  }
  if (!me && !isAdmin) {
    return { status: 'denied', isAdmin, role: '', error: '無法進入：你不是這個聯盟的成員' }
  }
  return { status: 'ok', isAdmin, role: me?.role || 'member', error: '' }
}
