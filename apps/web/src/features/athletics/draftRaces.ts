// A race in a round still in draft is the organiser's working copy: only the start
// list editor shows it. The server sends it to the sport's organisers for that.
type MaybeRace = { athletics?: { round_status?: string } | null };

export const isDraftRace = (f: MaybeRace) => f.athletics?.round_status === 'draft';

export const withoutDraftRaces = <T extends MaybeRace>(list: T[]): T[] => (list.some(isDraftRace) ? list.filter((f) => !isDraftRace(f)) : list);
