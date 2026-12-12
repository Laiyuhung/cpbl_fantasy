import { statsSummaryResponse } from '@/lib/server/statsSummary';
import { withTiming } from '@/lib/server/handler'

// 投手統計彙總（v_pitching_summary）。實作在 src/lib/server/statsSummary.js（打者與投手共用）。
async function handleGet(request) {
  return statsSummaryResponse(request, 'pitching');
}

export const GET = withTiming(handleGet)
