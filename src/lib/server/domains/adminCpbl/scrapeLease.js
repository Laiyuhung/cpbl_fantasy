// 抓取排程的「租約鎖」：同一時間只讓一輪在跑（即時同步 live_lock、升降登錄 trans_lock 共用這一份）。
// 鎖存在 cpbl_scrape_state 的一列（key），updated_at 就是「本輪開始時間」：
//   · claim：列不存在就建（updated_at = 1970，代表沒人持有）；只有 updated_at 早於 ttl 之前才搶得到，搶到就寫入 now
//   · release：只有持有者（updated_at 恰為 claim 時寫入的 now）能釋放；若這一輪跑太久、鎖已被下一輪搶走，條件不成立，不會把別人的鎖解掉
export function createLease(key, ttlMs) {
  return {
    key,
    ttlMs,
    async claim(supabase, now) {
      const epoch = new Date(0).toISOString()
      const a = await supabase.from('cpbl_scrape_state').upsert({ key, updated_at: epoch }, { onConflict: 'key', ignoreDuplicates: true })
      if (a.error) throw a.error
      const { data, error } = await supabase.from('cpbl_scrape_state').update({ updated_at: now.toISOString() }).eq('key', key).lt('updated_at', new Date(now.getTime() - ttlMs).toISOString()).select('key')
      if (error) throw error
      return (data || []).length > 0
    },
    async release(supabase, now) {
      await supabase.from('cpbl_scrape_state').update({ updated_at: new Date(0).toISOString() }).eq('key', key).eq('updated_at', now.toISOString())
    },
  }
}
