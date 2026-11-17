'use client';

import CreateLeagueForm from '@/components/leagueForm/CreateLeagueForm';

const START_SCORING_OPTIONS = ['2026.3.28', '2026.4.6', '2026.4.13', '2026.4.20'];

export default function CreateLeaguePage() {
  return (
    <CreateLeagueForm
      defaultStartScoring="2026.3.28"
      startScoringOptions={START_SCORING_OPTIONS}
      // 建立截止日已暫時取消（原本是 2026-04-16）；要恢復就傳 closedAfter="2026-04-16"
    />
  );
}
