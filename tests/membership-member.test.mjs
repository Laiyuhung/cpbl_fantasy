import test from 'node:test'
import assert from 'node:assert/strict'
import { removeMember } from '../src/lib/server/domains/membership/service.js'
import { ApiError } from '../src/lib/server/handler.js'

// /api/league/[id]/member DELETE 宣告 access: 'leagueMember'；「移除別人要是管理員／共同管理員」在 service 檢查（不碰資料庫就擋下）
test('removeMember：移除別人但不是管理員／共同管理員 → 403（訊息和 requireLeagueRole 相同）', async () => {
  for (const actorRole of ['member', null]) { // null：不是成員的網站管理員
    await assert.rejects(
      removeMember('L1', 'other', { actorId: 'me', actorRole }),
      (e) => e instanceof ApiError && e.status === 403 && e.message === '只有聯盟的管理員或共同管理員可以執行這個操作',
    )
  }
})
