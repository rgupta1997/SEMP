// The default athletics events. Each is configuration on a scoring type; a new event
// is a new row (in the DB catalogue), never new code. Migration 044 seeds these.
import { isWholeSportName } from '../event-scoring.js';
import type { AthleticsGroup, AthleticsScoringType } from './types.js';

export interface AthleticsEventDef {
  key: string;
  /** Catalogue discipline name. */
  name: string;
  group: AthleticsGroup;
  scoringType: AthleticsScoringType;
  /** Raced in lanes: capacity is the venue's lanes. */
  laneBased: boolean;
  windApplicable: boolean;
  /** 3000 m and longer: one final whatever the entries. */
  singleFinal?: boolean;
  /** Non-lane races: athletes per race. */
  fieldSize?: number;
  /** Older catalogue names that mean this event. */
  aliases?: string[];
}

const race = (key: string, name: string, o: Partial<AthleticsEventDef> = {}): AthleticsEventDef =>
  ({ key, name, group: 'track', scoringType: 'TIME_ASC', laneBased: true, windApplicable: false, ...o });
const field = (key: string, name: string, scoringType: AthleticsScoringType, windApplicable = false): AthleticsEventDef =>
  ({ key, name, group: 'field', scoringType, laneBased: false, windApplicable });

export const ATHLETICS_EVENTS: readonly AthleticsEventDef[] = [
  race('100m', '100m', { windApplicable: true, aliases: ['100m Sprint'] }),
  race('200m', '200m', { windApplicable: true, aliases: ['200m Sprint'] }),
  race('400m', '400m'),
  race('800m', '800m', { laneBased: false, fieldSize: 12 }),
  race('1500m', '1500m', { laneBased: false, fieldSize: 15 }),
  race('3000m', '3000m', { laneBased: false, singleFinal: true }),
  race('5000m', '5000m', { laneBased: false, singleFinal: true }),
  race('10000m', '10000m', { laneBased: false, singleFinal: true }),
  race('3000m_sc', '3000m Steeplechase', { laneBased: false, singleFinal: true }),
  race('100mh', '100m Hurdles', { windApplicable: true }),
  race('110mh', '110m Hurdles', { windApplicable: true }),
  race('400mh', '400m Hurdles'),
  race('4x100', '4×100m Relay', { scoringType: 'TIME_ASC_TEAM', aliases: ['4x100m Relay'] }),
  race('4x400', '4×400m Relay', { scoringType: 'TIME_ASC_TEAM', aliases: ['4x400m Relay'] }),
  field('lj', 'Long Jump', 'DISTANCE_BEST', true),
  field('tj', 'Triple Jump', 'DISTANCE_BEST', true),
  field('sp', 'Shot Put', 'DISTANCE_BEST'),
  field('dt', 'Discus Throw', 'DISTANCE_BEST'),
  field('jt', 'Javelin Throw', 'DISTANCE_BEST'),
  field('ht', 'Hammer Throw', 'DISTANCE_BEST'),
  field('hj', 'High Jump', 'HEIGHT_PROGRESSION'),
  field('pv', 'Pole Vault', 'HEIGHT_PROGRESSION'),
];

/** Relay rosters: 4 legs plus named reserves (2 by default, up to 4). */
export const ATHLETICS_RELAY = { legs: 4, reserves: 2, maxReserves: 4 } as const;
/** Reserves are stored after the legs: leg_no 5 is the first reserve. */
export const isReserveSlot = (legNo: number) => legNo > ATHLETICS_RELAY.legs;

const norm = (s: string) => s.trim().toLowerCase().replace(/^(men's|women's|mixed)\s+/, '').replace(/(\d)\s*[x×]\s*(\d)/g, '$1×$2');

/** "Men's 100m Sprint" -> the 100m definition. Undefined for a name the catalogue doesn't know. */
export function athleticsEventByName(name: string): AthleticsEventDef | undefined {
  const n = norm(name);
  return ATHLETICS_EVENTS.find((e) => [e.name, ...(e.aliases ?? [])].some((x) => norm(x) === n));
}

export const ATHLETICS_SPORT = 'athletics';
export const isAthleticsSportName = (name?: string | null) => !!name && name.trim().toLowerCase() === ATHLETICS_SPORT;
/** Athletics events run in rounds from the athletics screen, never the generic generator. */
export const isAthleticsDraw = (sportName?: string | null, disciplineName?: string | null) =>
  isAthleticsSportName(sportName) && !!disciplineName && !isWholeSportName(disciplineName);
