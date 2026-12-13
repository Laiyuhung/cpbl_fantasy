import { statsSummaryResponse } from '@/lib/server/statsSummary';
import { withTiming } from '@/lib/server/handler'

// 打者統計彙總（v_batting_summary）。實作在 src/lib/server/statsSummary.js（打者與投手共用）。
async function handleGet(request) {
  return statsSummaryResponse(request, 'batting');
}

export const GET = withTiming(handleGet)
