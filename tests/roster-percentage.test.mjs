import test from 'node:test';
import assert from 'node:assert/strict';

// 模組內有 60 秒快取，每個測試用不同 query string 載入全新的模組實例
const load = (n) => import(`../src/lib/server/rosterPercentage.js?case=${n}`);

function chain(result) {
  const q = { then: (res, rej) => Promise.resolve(result).then(res, rej) };
  ['select', 'ilike', 'order', 'range', 'limit', 'eq'].forEach((m) => { q[m] = () => q; });
  return q;
}

test('RPC 成功：只呼叫一次 rpc，不讀任何資料表，結果轉成 map', async () => {
  const { getRosterPercentageMap } = await load(1);
  let froms = 0;
  const supabase = {
    rpc: async (name) => {
      assert.equal(name, 'get_roster_percentages');
      return { data: [{ player_id: 'a', pct: 50 }, { player_id: 'b', pct: 3 }], error: null };
    },
    from: () => { froms += 1; return chain({ data: [], error: null }); },
  };
  assert.deepEqual(await getRosterPercentageMap(supabase), { a: 50, b: 3 });
  assert.equal(froms, 0);
  // 60 秒內第二次不再查
  assert.deepEqual(await getRosterPercentageMap({ rpc: () => { throw new Error('should be cached'); } }), { a: 50, b: 3 });
});

test('RPC 失敗（函式尚未建立）：退回舊的全量讀取，結果相同', async () => {
  const { getRosterPercentageMap } = await load(2);
  const tables = {
    league_player_ownership: [
      { player_id: 'a', league_id: 'L1' }, { player_id: 'a', league_id: 'L2' },
      { player_id: 'b', league_id: 'L1' }, { player_id: 'c', league_id: 'LT' },
    ],
    league_settings: [{ league_id: 'L1' }, { league_id: 'L2' }, { league_id: 'LT' }, { league_id: 'L3' }],
    test_league: [{ league_id: 'LT' }],
    league_statuses: [
      { league_id: 'L1', status: 'in season' }, { league_id: 'L2', status: 'in season' },
      { league_id: 'LT', status: 'in season' }, { league_id: 'L3', status: 'pre-draft' },
    ],
  };
  const supabase = {
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'function public.get_roster_percentages() does not exist' } }),
    from: (t) => chain({ data: tables[t], error: null }),
  };
  // 分母 2（L1、L2；LT 是測試聯盟、L3 還沒選秀）；a 在 2 個、b 在 1 個、c 只在測試聯盟
  assert.deepEqual(await getRosterPercentageMap(supabase), { a: 100, b: 50 });
});

test('#223 RPC 逾時／其他錯誤：不退回全表掃描；沒有舊結果回 {}，且 10 秒內不重打', async () => {
  const { getRosterPercentageMap } = await load(3);
  let froms = 0, rpcs = 0;
  const supabase = {
    rpc: async () => { rpcs += 1; return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }; },
    from: () => { froms += 1; return chain({ data: [], error: null }); },
  };
  const err = console.error; console.error = () => {};
  try {
    assert.deepEqual(await getRosterPercentageMap(supabase), {});
    assert.deepEqual(await getRosterPercentageMap(supabase), {});
  } finally { console.error = err; }
  assert.equal(froms, 0);
  assert.equal(rpcs, 1);
});

test('#223 先成功一次、之後逾時：沿用上一次的結果', async () => {
  const { getRosterPercentageMap } = await load(4);
  const real = Date.now; let t = real();
  Date.now = () => t;
  const err = console.error; console.error = () => {};
  try {
    let ok = true;
    const supabase = { rpc: async () => ok ? { data: [{ player_id: 'a', pct: 7 }], error: null } : { data: null, error: { code: '57014', message: 'timeout' } }, from: () => { throw new Error('不該掃表'); } };
    assert.deepEqual(await getRosterPercentageMap(supabase), { a: 7 });
    t += 61000; ok = false;
    assert.deepEqual(await getRosterPercentageMap(supabase), { a: 7 });
  } finally { Date.now = real; console.error = err; }
});
