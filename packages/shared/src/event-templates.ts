// Seeded multi-competitor event templates (swimming, powerlifting, athletics) -
// the canonical "ranking" sports that have no head-to-head matches: every competitor
// performs and the final standings come from the ranking event. These were previously
// defined in the web scoring feature; they live here so BOTH the web console/seed AND
// the API (matrix import, fixture setup) agree on which sports are ranking-based and
// what their event spec is. Data, not logic - a format we don't ship is configured,
// not coded.

import type { EventSpec, FormatTemplate } from './scoring.js';

const event = (
  result: EventSpec['result'],
  subEvents: EventSpec['subEvents'],
  opts?: Pick<EventSpec, 'pickOne' | 'subEventNoun'>,
): FormatTemplate => ({
  fixtureType: 'event',
  scoringMode: 'manual',
  event: { subEvents, result, ...opts },
});

const EVENT_TEMPLATES: Record<string, FormatTemplate> = {
  // The Inter-IIM list: individual races pay 5/3/1, relays 10/7/4 (a draw's Point System
  // rule, when set, wins over these). Men swim the 100m free; women do not. Keys are kept
  // stable ('relay' is still the mixed freestyle relay) so saved race results stay attached.
  swimming: event(
    { resultType: 'time', winnerIs: 'min', unit: 's', aggregate: 'medals', medalPoints: [5, 3, 1] },
    [
      { key: 'm25f', label: "Men's 25m Freestyle" },
      { key: 'm50f', label: "Men's 50m Freestyle" },
      { key: 'm100f', label: "Men's 100m Freestyle" },
      { key: 'm25bk', label: "Men's 25m Backstroke" },
      { key: 'm50bk', label: "Men's 50m Backstroke" },
      { key: 'm25br', label: "Men's 25m Breaststroke" },
      { key: 'm50br', label: "Men's 50m Breaststroke" },
      { key: 'm25fly', label: "Men's 25m Butterfly" },
      { key: 'm50fly', label: "Men's 50m Butterfly" },
      { key: 'w25f', label: "Women's 25m Freestyle" },
      { key: 'w50f', label: "Women's 50m Freestyle" },
      { key: 'w25bk', label: "Women's 25m Backstroke" },
      { key: 'w50bk', label: "Women's 50m Backstroke" },
      { key: 'w25br', label: "Women's 25m Breaststroke" },
      { key: 'w50br', label: "Women's 50m Breaststroke" },
      { key: 'w25fly', label: "Women's 25m Butterfly" },
      { key: 'w50fly', label: "Women's 50m Butterfly" },
      { key: 'relayMenFree', label: "Men's 4x25m Freestyle Relay", kind: 'relay', medalPoints: [10, 7, 4] },
      { key: 'relayMenMedley', label: "Men's 4x25m Medley Relay", kind: 'relay', medalPoints: [10, 7, 4] },
      { key: 'relayWomenFree', label: "Women's 4x25m Freestyle Relay", kind: 'relay', medalPoints: [10, 7, 4] },
      { key: 'relayWomenMedley', label: "Women's 4x25m Medley Relay", kind: 'relay', medalPoints: [10, 7, 4] },
      { key: 'relay', label: 'Mixed 4x25m Freestyle Relay (2 men + 2 women)', kind: 'relay', medalPoints: [10, 7, 4] },
    ],
    { subEventNoun: 'Race' },
  ),
  // Each lifter is in ONE weight class; enter their best total. Lifters are ranked
  // within their class (heaviest wins) and the top finishers earn 5/3/1 for their org.
  powerlifting: event(
    { resultType: 'weight', winnerIs: 'max', unit: 'kg', aggregate: 'medals', medalPoints: [5, 3, 1] },
    [
      { key: 'm63', label: 'Men ≤63kg' }, { key: 'm74', label: 'Men ≤74kg' }, { key: 'm85', label: 'Men ≤85kg' }, { key: 'm96', label: 'Men ≤96kg' },
      { key: 'w62', label: 'Women ≤62kg' }, { key: 'w62p', label: 'Women 62kg+' },
    ],
    { pickOne: true, subEventNoun: 'Weight category' },
  ),
  // Athletics doesn't share one unit like swimming/powerlifting do - a sprint is
  // a TIME (lower wins), a jump/throw is a DISTANCE (higher wins) - so each
  // sub-event carries its own resultType/winnerIs/unit; the result below is
  // just the aggregate/medalPoints default.
  athletics: event(
    { resultType: 'time', winnerIs: 'min', aggregate: 'medals', medalPoints: [5, 3, 1] },
    [
      { key: 'm100', label: "Men's 100m", resultType: 'time', winnerIs: 'min', unit: 's' },
      { key: 'm200', label: "Men's 200m", resultType: 'time', winnerIs: 'min', unit: 's' },
      { key: 'm400', label: "Men's 400m", resultType: 'time', winnerIs: 'min', unit: 's' },
      { key: 'mlj', label: "Men's Long Jump", resultType: 'distance', winnerIs: 'max', unit: 'm' },
      { key: 'msp', label: "Men's Shot Put", resultType: 'distance', winnerIs: 'max', unit: 'm' },
      { key: 'w100', label: "Women's 100m", resultType: 'time', winnerIs: 'min', unit: 's' },
      { key: 'w200', label: "Women's 200m", resultType: 'time', winnerIs: 'min', unit: 's' },
      { key: 'wlj', label: "Women's Long Jump", resultType: 'distance', winnerIs: 'max', unit: 'm' },
      { key: 'wsp', label: "Women's Shot Put", resultType: 'distance', winnerIs: 'max', unit: 'm' },
      { key: 'relay', label: 'Mixed 4x100m Relay', resultType: 'time', winnerIs: 'min', unit: 's' },
    ],
    { subEventNoun: 'Event' },
  ),
};

// The canonical set of ranking sport names (lowercased). Anything with an event
// template is a ranking sport and should be locked to the "Rankings" fixture format.
export const RANKING_SPORTS: ReadonlySet<string> = new Set(Object.keys(EVENT_TEMPLATES));

// The seeded event template for a sport, if any (drives the "Multi-competitor event"
// option in the discipline editor). Deep-copied so callers can persist it freely.
export function eventTemplateFor(name?: string | null): FormatTemplate | undefined {
  const t = name ? EVENT_TEMPLATES[name.trim().toLowerCase()] : undefined;
  return t ? (JSON.parse(JSON.stringify(t)) as FormatTemplate) : undefined;
}

// True when the sport's template has relay races (swimming), which may pay their own points.
export function sportHasRelays(name?: string | null): boolean {
  return !!eventTemplateFor(name)?.event?.subEvents.some((se) => se.kind === 'relay');
}

// True when a sport is a measured/ranking sport (no head-to-head matches).
export function isRankingSport(name?: string | null): boolean {
  return !!name && RANKING_SPORTS.has(name.trim().toLowerCase());
}
