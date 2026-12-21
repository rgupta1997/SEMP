import { INDIAN_STATES, type IndianState } from './profile.js';

// City data from GeoNames (geonames.org, CC BY 4.0): the clean-up rules applied on import,
// and the search ranking. Loaded by apps/api/scripts/import-geonames.ts.

/** Cities here are searched first and kept down to a smaller size. */
export const GEO_HOME_COUNTRY = 'IN';
/** Smallest place kept at home, and abroad. GeoNames publishes cut-off files at 1000/5000/15000. */
export const GEO_MIN_POPULATION_HOME = 1000;
export const GEO_MIN_POPULATION_WORLD = 15000;
/**
 * GeoNames feature codes kept: towns, cities and seats of government. Left out are parts of a
 * city (PPLX, which repeat the city's name), historical (PPLH, PPLCH), abandoned (PPLQ),
 * destroyed (PPLW), religious (PPLR), farm villages (PPLF) and loose localities (PPLL).
 */
export const GEO_KEEP_FEATURE_CODES = ['PPL', 'PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLA5', 'PPLC', 'PPLG', 'PPLS'] as const;
/** Same name, same state and this close: one place listed twice. The larger is kept. */
export const GEO_DEDUPE_KM = 10;
/** A guard on aliases per city; GeoNames lists many transliterations. */
export const GEO_ALIASES_MAX = 40;
/** An other name this many letters short of another name of the same city is dropped as a stub. */
export const GEO_ALIAS_STEM_CHARS = 2;
/** Other names (Bombay, Gurgaon) are kept for home-country cities only; abroad people type today's name. */
export const GEO_ALIASES_HOME_ONLY = true;
export const GEO_SEARCH_LIMIT = 8;
export const GEO_SEARCH_MIN_CHARS = 2;
export const GEO_CREDIT = 'City data: GeoNames (geonames.org), CC BY 4.0';
/** The short credit under a city search, linking to GEO_CREDIT_URL. */
export const GEO_CREDIT_SHORT = 'GeoNames, CC BY 4.0';
export const GEO_CREDIT_URL = 'https://www.geonames.org';
/** Home-country cities use GeoNames' plain spelling: "Jhansi", not the scholarly "Jhānsi". */
export const GEO_PLAIN_NAMES_HOME = true;

/** One row of a GeoNames cities file. */
export interface GeoNamesCity {
  id: number;
  name: string;
  asciiName: string;
  aliases: string[];
  lat: number;
  lng: number;
  featureCode: string;
  countryCode: string;
  admin1: string;
  population: number;
}

/** A tab-separated GeoNames line (19 columns), or null when it is not one. */
export function parseGeoNamesCity(line: string): GeoNamesCity | null {
  const c = line.split('\t');
  if (c.length < 19 || !/^\d+$/.test(c[0])) return null;
  return {
    id: Number(c[0]),
    name: c[1].trim(),
    asciiName: c[2].trim(),
    aliases: c[3] ? c[3].split(',') : [],
    lat: Number(c[4]),
    lng: Number(c[5]),
    featureCode: c[7],
    countryCode: c[8],
    admin1: c[10],
    population: Number(c[14]) || 0,
  };
}

/** The key GeoNames uses for a state: 'IN.19'. */
export const geoStateKey = (countryCode: string, admin1: string) => `${countryCode}.${admin1}`;

/** The name stored and shown for a city (see GEO_PLAIN_NAMES_HOME). */
export const geoDisplayName = (c: Pick<GeoNamesCity, 'name' | 'asciiName' | 'countryCode'>): string =>
  GEO_PLAIN_NAMES_HOME && c.countryCode === GEO_HOME_COUNTRY && c.asciiName ? c.asciiName : c.name;

/** Lowercase, no accents, single spaces: how names are compared and searched. */
export function normaliseGeoText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export type GeoDropReason = 'feature_code' | 'population' | 'no_name';

/** Why a city is left out, or null to keep it. */
export function geoDropReason(c: GeoNamesCity): GeoDropReason | null {
  if (!c.name || !c.asciiName) return 'no_name';
  if (!(GEO_KEEP_FEATURE_CODES as readonly string[]).includes(c.featureCode)) return 'feature_code';
  const min = c.countryCode === GEO_HOME_COUNTRY ? GEO_MIN_POPULATION_HOME : GEO_MIN_POPULATION_WORLD;
  return c.population < min ? 'population' : null;
}

// Starts with a capital: real names do, romanised junk (bmbyy, mumba'i) does not.
const ALIAS_RE = /^[A-Z][A-Za-z .'-]*[A-Za-z.]$/;

/**
 * Searchable other names: Latin letters only (other scripts are not typed in this box),
 * starting with a capital, 3+ letters, not a short all-caps code (BLR), not the city's own name, no repeats.
 */
export function cleanGeoAliases(raw: readonly string[], ...own: string[]): string[] {
  const seen = new Set(own.map(normaliseGeoText));
  const out: string[] = [];
  for (const r of raw) {
    const a = r.trim().replace(/\s+/g, ' ');
    if (a.length < 3 || !ALIAS_RE.test(a)) continue;
    if (a.length <= 5 && a === a.toUpperCase()) continue;
    const key = normaliseGeoText(a);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  // A name that a slightly longer name of the same city starts with adds nothing (Bangalor/Bangalore).
  const all = [...own, ...out].map(normaliseGeoText);
  return out.filter((a) => {
    const k = normaliseGeoText(a);
    return !all.some((b) => b !== k && b.startsWith(k) && b.length - k.length <= GEO_ALIAS_STEM_CHARS);
  }).slice(0, GEO_ALIASES_MAX);
}

/** The aliases stored for a city: cleaned, and none abroad when GEO_ALIASES_HOME_ONLY. */
export function geoAliasesFor(c: GeoNamesCity): string[] {
  if (GEO_ALIASES_HOME_ONLY && c.countryCode !== GEO_HOME_COUNTRY) return [];
  return cleanGeoAliases(c.aliases, c.name, c.asciiName);
}

/** Great-circle distance in km. */
export function geoDistanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export interface GeoMerge { kept: GeoNamesCity; dropped: GeoNamesCity; km: number }

/**
 * One place listed twice (same country, state and name, within GEO_DEDUPE_KM) keeps the
 * larger entry; the dropped entry's aliases move to it.
 */
export function dedupeGeoCities(cities: readonly GeoNamesCity[]): { kept: GeoNamesCity[]; merges: GeoMerge[] } {
  const groups = new Map<string, GeoNamesCity[]>();
  for (const c of cities) {
    const k = `${c.countryCode}|${c.admin1}|${normaliseGeoText(c.asciiName)}`;
    const g = groups.get(k);
    if (g) g.push(c); else groups.set(k, [c]);
  }
  const kept: GeoNamesCity[] = [];
  const merges: GeoMerge[] = [];
  for (const g of groups.values()) {
    const byRank = [...g].sort((a, b) => b.population - a.population || a.id - b.id);
    const winners: GeoNamesCity[] = [];
    for (const c of byRank) {
      const near = winners.find((w) => geoDistanceKm(w, c) <= GEO_DEDUPE_KM);
      if (!near) { winners.push({ ...c, aliases: [...c.aliases] }); continue; }
      near.aliases.push(...c.aliases);
      merges.push({ kept: near, dropped: c, km: Math.round(geoDistanceKm(near, c) * 10) / 10 });
    }
    kept.push(...winners);
  }
  return { kept: kept.sort((a, b) => a.id - b.id), merges };
}

const STATE_PREFIXES = ['national capital territory of ', 'union territory of ', 'state of ', 'the '];
const stateKey = (s: string) => {
  let k = normaliseGeoText(s).replace(/&/g, 'and').replace(/\s+/g, ' ');
  for (const p of STATE_PREFIXES) if (k.startsWith(p)) k = k.slice(p.length);
  return k;
};

/** The INDIAN_STATES name for a GeoNames state name, so cities agree with users.state. */
export function matchIndianState(geoName: string): IndianState | null {
  const k = stateKey(geoName);
  return INDIAN_STATES.find((s) => stateKey(s) === k)
    ?? INDIAN_STATES.find((s) => { const t = stateKey(s); return t.startsWith(`${k} `) || k.startsWith(`${t} `); })
    ?? null;
}

// ---- Search ranking (the API's SQL follows the same order) ----

export interface GeoSearchable { id: number; name: string; asciiName: string; aliases: readonly string[]; countryCode: string; population: number }

/** Home-country places rank as if this many times larger, so they win a close call but not a 10M city abroad. */
export const GEO_HOME_WEIGHT = 10;

/** 0 exact name or alias, 1 name or alias starts with, 2 a later word starts with; null = no match. */
export function geoMatchTier(c: GeoSearchable, q: string): number | null {
  const n = normaliseGeoText(q);
  if (n.length < GEO_SEARCH_MIN_CHARS) return null;
  const all = [c.name, c.asciiName, ...c.aliases].map(normaliseGeoText);
  if (all.includes(n)) return 0;
  if (all.some((s) => s.startsWith(n))) return 1;
  if (all.some((s) => s.split(/[ -]/).slice(1).some((w) => w.startsWith(n)))) return 2;
  return null;
}

/** Size used to order matches in the same tier. */
export const geoRankWeight = (c: Pick<GeoSearchable, 'countryCode' | 'population'>) =>
  c.population * (c.countryCode === GEO_HOME_COUNTRY ? GEO_HOME_WEIGHT : 1);

/** Best matches first: tier, then weighted size (an exact alias of a big city beats a village of that name). */
export function rankGeoCities<T extends GeoSearchable>(cities: readonly T[], q: string, limit = GEO_SEARCH_LIMIT): T[] {
  return cities
    .map((c) => ({ c, t: geoMatchTier(c, q) }))
    .filter((x): x is { c: T; t: number } => x.t != null)
    .sort((a, b) => a.t - b.t || geoRankWeight(b.c) - geoRankWeight(a.c) || a.c.id - b.c.id)
    .slice(0, limit)
    .map((x) => x.c);
}

// ---- Known cities: the import must find each of these, or the clean-up is wrong ----

/** `q` must come first in `state` (and country); `also` states must appear in the results too. */
export interface GeoKnownCity { q: string; state?: string; country?: string; also?: string[] }

export const GEO_KNOWN_CITIES: readonly GeoKnownCity[] = [
  { q: 'Mumbai', state: 'Maharashtra' }, { q: 'Bombay', state: 'Maharashtra' },
  { q: 'Delhi', state: 'Delhi' }, { q: 'New Delhi', state: 'Delhi' },
  { q: 'Bengaluru', state: 'Karnataka' }, { q: 'Bangalore', state: 'Karnataka' },
  { q: 'Kolkata', state: 'West Bengal' }, { q: 'Calcutta', state: 'West Bengal' },
  { q: 'Chennai', state: 'Tamil Nadu' }, { q: 'Madras', state: 'Tamil Nadu' },
  { q: 'Hyderabad', state: 'Telangana' }, { q: 'Pune', state: 'Maharashtra' },
  { q: 'Ahmedabad', state: 'Gujarat' }, { q: 'Jaipur', state: 'Rajasthan' },
  { q: 'Lucknow', state: 'Uttar Pradesh' }, { q: 'Kanpur', state: 'Uttar Pradesh' },
  { q: 'Gurgaon', state: 'Haryana' }, { q: 'Gurugram', state: 'Haryana' },
  { q: 'Noida', state: 'Uttar Pradesh' }, { q: 'Greater Noida', state: 'Uttar Pradesh' },
  { q: 'Navi Mumbai', state: 'Maharashtra' }, { q: 'Thane', state: 'Maharashtra' },
  { q: 'Prayagraj', state: 'Uttar Pradesh' }, { q: 'Allahabad', state: 'Uttar Pradesh' },
  { q: 'Varanasi', state: 'Uttar Pradesh' }, { q: 'Puducherry', state: 'Puducherry' },
  { q: 'Pondicherry', state: 'Puducherry' }, { q: 'Mohali', state: 'Punjab' },
  { q: 'Chandigarh', state: 'Chandigarh' }, { q: 'Kozhikode', state: 'Kerala' },
  { q: 'Calicut', state: 'Kerala' }, { q: 'Kochi', state: 'Kerala' }, { q: 'Cochin', state: 'Kerala' },
  { q: 'Thiruvananthapuram', state: 'Kerala' }, { q: 'Trivandrum', state: 'Kerala' },
  { q: 'Mysuru', state: 'Karnataka' }, { q: 'Mysore', state: 'Karnataka' },
  { q: 'Vadodara', state: 'Gujarat' }, { q: 'Baroda', state: 'Gujarat' },
  { q: 'Bhubaneswar', state: 'Odisha' }, { q: 'Guwahati', state: 'Assam' },
  { q: 'Indore', state: 'Madhya Pradesh' }, { q: 'Bhopal', state: 'Madhya Pradesh' },
  { q: 'Nagpur', state: 'Maharashtra' }, { q: 'Patna', state: 'Bihar' }, { q: 'Ranchi', state: 'Jharkhand' },
  { q: 'Raipur', state: 'Chhattisgarh' }, { q: 'Dehradun', state: 'Uttarakhand' },
  { q: 'Shimla', state: 'Himachal Pradesh' }, { q: 'Srinagar', state: 'Jammu and Kashmir' },
  { q: 'Leh', state: 'Ladakh' }, { q: 'Panaji', state: 'Goa' }, { q: 'Visakhapatnam', state: 'Andhra Pradesh' },
  { q: 'Coimbatore', state: 'Tamil Nadu' }, { q: 'Madurai', state: 'Tamil Nadu' },
  { q: 'Gangtok', state: 'Sikkim' }, { q: 'Imphal', state: 'Manipur' }, { q: 'Shillong', state: 'Meghalaya' },
  { q: 'Aizawl', state: 'Mizoram' }, { q: 'Kohima', state: 'Nagaland' }, { q: 'Agartala', state: 'Tripura' },
  { q: 'Itanagar', state: 'Arunachal Pradesh' }, { q: 'Port Blair', state: 'Andaman and Nicobar Islands' },
  { q: 'Kavaratti', state: 'Lakshadweep' }, { q: 'Silvassa', state: 'Dadra and Nagar Haveli and Daman and Diu' },
  { q: 'Aurangabad', state: 'Maharashtra', also: ['Bihar'] },
  { q: 'Hamirpur', also: ['Himachal Pradesh', 'Uttar Pradesh'] },
  { q: 'London', country: 'GB' }, { q: 'Dubai', country: 'AE' }, { q: 'Singapore', country: 'SG' },
  { q: 'Kathmandu', country: 'NP' }, { q: 'Dhaka', country: 'BD' }, { q: 'Colombo', country: 'LK' },
];

/** Known cities the data does not find as expected; empty means the clean-up passed. */
export function checkGeoKnownCities<T extends GeoSearchable & { stateName: string | null }>(cities: readonly T[], known = GEO_KNOWN_CITIES): string[] {
  const fails: string[] = [];
  for (const k of known) {
    const found = rankGeoCities(cities, k.q);
    const top = found[0];
    const country = k.country ?? GEO_HOME_COUNTRY;
    const where = (c?: T) => (c ? `${c.name}, ${c.stateName ?? '?'}, ${c.countryCode}` : 'nothing');
    if (k.state && (!top || top.countryCode !== country || top.stateName !== k.state)) fails.push(`"${k.q}": expected ${k.state} first, got ${where(top)}`);
    else if (!k.state && !k.also && (!top || top.countryCode !== country)) fails.push(`"${k.q}": expected ${country} first, got ${where(top)}`);
    for (const s of k.also ?? []) {
      if (!found.some((c) => c.countryCode === country && c.stateName === s)) fails.push(`"${k.q}": expected one in ${s} among the results`);
    }
  }
  return fails;
}

// ---- What the search API returns, and how a picked city reads ----

/** Wait this long after the last keystroke before searching. */
export const GEO_SEARCH_DEBOUNCE_MS = 200;
/** Longest search text the API accepts. */
export const GEO_SEARCH_MAX_CHARS = 60;

/** One city as the picker shows and stores it. `matched` is the other name that was typed (Bangalore). */
export interface GeoCityOption {
  id: number;
  name: string;
  state: string | null;
  country_code: string;
  country: string;
  matched?: string;
}

/** "Bengaluru, Karnataka" at home, "London, England, United Kingdom" abroad. */
export function geoCityLabel(c: Pick<GeoCityOption, 'name' | 'state' | 'country_code' | 'country'>): string {
  const parts = [c.name, c.state];
  if (c.country_code !== GEO_HOME_COUNTRY) parts.push(c.country);
  return parts.filter(Boolean).join(', ');
}

const indian = (id: number, name: string, state: string): GeoCityOption => ({ id, name, state, country_code: GEO_HOME_COUNTRY, country: 'India' });
/** Tap-to-add suggestions beside a city search; ids checked against the imported list. */
export const GEO_POPULAR_CITIES: readonly GeoCityOption[] = [
  indian(1275339, 'Mumbai', 'Maharashtra'), indian(1273294, 'Delhi', 'Delhi'), indian(1277333, 'Bengaluru', 'Karnataka'),
  indian(1275004, 'Kolkata', 'West Bengal'), indian(1264527, 'Chennai', 'Tamil Nadu'), indian(1269843, 'Hyderabad', 'Telangana'),
  indian(1259229, 'Pune', 'Maharashtra'), indian(1279233, 'Ahmedabad', 'Gujarat'), indian(1269515, 'Jaipur', 'Rajasthan'),
  indian(1264733, 'Lucknow', 'Uttar Pradesh'), indian(1273874, 'Kochi', 'Kerala'), indian(1274746, 'Chandigarh', 'Chandigarh'),
  indian(1269743, 'Indore', 'Madhya Pradesh'), indian(1275817, 'Bhubaneswar', 'Odisha'), indian(1271476, 'Guwahati', 'Assam'),
];

/** The import refuses to write if a popular city's id is gone or now reads differently. */
export function checkGeoPopularCities(cities: readonly { id: number; name: string; stateName: string | null; countryCode: string }[], popular = GEO_POPULAR_CITIES): string[] {
  const byId = new Map(cities.map((c) => [c.id, c]));
  return popular.flatMap((p) => {
    const c = byId.get(p.id);
    if (!c) return [`popular "${p.name}" (${p.id}) is not in the list`];
    return c.name === p.name && c.stateName === p.state && c.countryCode === p.country_code ? []
      : [`popular "${p.name}, ${p.state}" (${p.id}) now reads "${c.name}, ${c.stateName ?? '?'}"`];
  });
}
