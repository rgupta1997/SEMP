import { useMemo } from 'react';
import type { EventStats } from '@semp/shared';
import { useUrlState } from '../../../components/primitives';
import { SportChips } from '../../schedule/ScheduleParts';
import { SportDetail } from './SportDetail';
import { SportsOverview } from './SportsOverview';

// Sport level: an all-sports dashboard; one picked from the chips opens in depth.

export function SportsTab({ stats, eventId, entrants, onPlayer, onOrg }: {
  stats: EventStats; eventId: string; entrants: string; onPlayer: (userId: string) => void; onOrg: (entityId: string) => void;
}) {
  const [pick, setPick] = useUrlState<string>('sport', '');
  const sport = stats.sports.find((s) => s.sport_id === pick);
  const options = useMemo(() => stats.sports.map((s) => ({ id: s.sport_id, name: s.name, icon: s.icon, live: 0, total: s.total })), [stats.sports]);
  const choose = (id: string) => { setPick(id); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  return (
    <div className="space-y-5">
      <SportChips sports={options} showCounts={false} label="Stats for" value={sport ? [sport.sport_id] : []}
        onChange={(ids) => choose(ids.filter((i) => i !== sport?.sport_id).pop() ?? '')} />
      {sport ? <SportDetail key={sport.sport_id} eventId={eventId} sportId={sport.sport_id} orgs={stats.organisations} entrants={entrants} onPlayer={onPlayer} />
        : <SportsOverview stats={stats} entrants={entrants} onPick={choose} onPlayer={onPlayer} onOrg={onOrg} />}
    </div>
  );
}
