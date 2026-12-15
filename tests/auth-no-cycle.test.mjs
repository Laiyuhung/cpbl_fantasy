import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('auth.js 不再動態 import testData／inviteCode（避免 auth ↔ testData 循環依賴）', () => {
  const auth = read('../src/lib/server/auth.js')
  assert.ok(!/await import\(/.test(auth), 'auth.js 不該有動態 import')
  assert.ok(auth.includes("from '@/lib/server/testLeagues'"))
  assert.ok(!auth.includes("lib/server/testData"))
})

test('testLeagues.js 只依賴 supabaseAdmin（不依賴 auth）；testData.js 仍 re-export 舊的名稱', () => {
  const tl = read('../src/lib/server/testLeagues.js')
  assert.ok(!tl.includes('/auth'))
  const td = read('../src/lib/server/testData.js')
  assert.ok(/export \{[^}]*isTestLeague[^}]*\}/.test(td))
  assert.ok(/export \{[^}]*getTestLeagueIds[^}]*\}/.test(td))
  assert.ok(/export \{[^}]*clearTestLeagueCache[^}]*\}/.test(td))
})
