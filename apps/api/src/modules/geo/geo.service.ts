import { Prisma as P } from '@prisma/client';
import {
  GEO_HOME_COUNTRY, GEO_HOME_WEIGHT, GEO_SEARCH_LIMIT, GEO_SEARCH_MIN_CHARS, normaliseGeoText, rankGeoCities,
  type GeoCityOption,
} from '@semp/shared';
import type { Db } from '../../infra/prisma.js';
import { BusinessRuleError } from '../../shared/errors.js';

// City search over geo_cities (loaded by scripts/import-geonames.ts). SQL picks the
// candidates with the indexes; the final order is the shared rankGeoCities, so the API
// and its unit tests can never disagree.

/** Candidates per kind of match; the ranking then keeps GEO_SEARCH_LIMIT. */
const CANDIDATES = 60;

/** One city with its state, country and other names, in one round trip. */
type Row = { id: number; name: string; ascii_name: string; country_code: string; population: number; state: string | null; country: string; aliases: string[] };

const detailsWhere = (where: P.Sql) => P.sql`
  select c.id, c.name, c.ascii_name, c.country_code, c.population, s.name as state, co.name as country,
         coalesce(array_agg(a.alias) filter (where a.alias is not null), '{}') as aliases
  from geo_cities c
  join geo_countries co on co.code = c.country_code
  left join geo_states s on s.id = c.state_id
  left join geo_city_aliases a on a.city_id = c.id
  where ${where}
  group by c.id, s.name, co.name`;

function toOption(c: Row, matched?: string): GeoCityOption {
  return { id: c.id, name: c.name, state: c.state, country_code: c.country_code, country: c.country, ...(matched ? { matched } : {}) };
}

/** The other name the person typed, when the city's own name does not explain the match. Exact beats starts-with; plain short names first. */
function matchedAlias(c: Row, n: string): string | undefined {
  const hits = (s: string) => s.startsWith(n) || s.split(/[ -]/).some((w) => w.startsWith(n));
  if ([c.name, c.ascii_name].map(normaliseGeoText).some(hits)) return undefined;
  const clean = [...c.aliases].sort((x, y) => Number(x.includes("'")) - Number(y.includes("'")) || x.length - y.length);
  return clean.find((a) => normaliseGeoText(a) === n) ?? clean.find((a) => hits(normaliseGeoText(a)));
}

export async function searchGeoCities(db: Db, q: string, limit = GEO_SEARCH_LIMIT): Promise<GeoCityOption[]> {
  const n = normaliseGeoText(q).replace(/[%_\\]/g, '');
  if (n.length < GEO_SEARCH_MIN_CHARS) return [];
  const prefix = `${n}%`;
  const words = [`% ${prefix}`, `%-${prefix}`];
  const weight = P.sql`(c.population::bigint * case when c.country_code = ${GEO_HOME_COUNTRY} then ${GEO_HOME_WEIGHT}::int else 1 end)`;
  const candidates = P.sql`
    (select c.id from geo_cities c where not c.hidden and lower(c.ascii_name) like ${prefix} order by ${weight} desc limit ${CANDIDATES})
    union (select c.id from geo_cities c join geo_city_aliases a on a.city_id = c.id
           where not c.hidden and lower(a.alias) like ${prefix} order by ${weight} desc limit ${CANDIDATES})
    union (select c.id from geo_cities c where not c.hidden and lower(c.ascii_name) = ${n})
    union (select a.city_id from geo_city_aliases a join geo_cities c on c.id = a.city_id where not c.hidden and lower(a.alias) = ${n})
    union (select c.id from geo_cities c where not c.hidden
           and (lower(c.ascii_name) like ${words[0]} or lower(c.ascii_name) like ${words[1]}) order by ${weight} desc limit ${CANDIDATES})
    union (select c.id from geo_cities c join geo_city_aliases a on a.city_id = c.id where not c.hidden
           and (lower(a.alias) like ${words[0]} or lower(a.alias) like ${words[1]}) order by ${weight} desc limit ${CANDIDATES})`;
  const rows = await db.$queryRaw<Row[]>(detailsWhere(P.sql`c.id in (${candidates})`));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ranked = rankGeoCities(rows.map((r) => ({
    id: r.id, name: r.name, asciiName: r.ascii_name, countryCode: r.country_code, population: r.population, aliases: r.aliases,
  })), n, limit);
  return ranked.map((r) => { const d = byId.get(r.id)!; return toOption(d, matchedAlias(d, n)); });
}

/** Cities by id, in the order asked; unknown ids are left out. Hidden ones are included (already chosen). */
export async function getGeoCities(db: Db, ids: number[]): Promise<GeoCityOption[]> {
  if (!ids.length) return [];
  const rows = await db.$queryRaw<Row[]>(detailsWhere(P.sql`c.id in (${P.join(ids)})`));
  const byId = new Map(rows.map((r) => [r.id, toOption(r)]));
  return ids.map((id) => byId.get(id)).filter((c): c is GeoCityOption => !!c);
}

/** One picked city, or a clear error when the id is not in the list. */
export async function resolveGeoCity(db: Db, id: number): Promise<GeoCityOption> {
  const [city] = await getGeoCities(db, [id]);
  if (!city) throw new BusinessRuleError('That city is not in our list. Pick one from the search.');
  return city;
}

/** Several picked cities, in order, none missing. */
export async function resolveGeoCities(db: Db, ids: number[]): Promise<GeoCityOption[]> {
  const unique = [...new Set(ids)];
  const cities = await getGeoCities(db, unique);
  if (cities.length !== unique.length) throw new BusinessRuleError('One of those cities is not in our list. Pick each from the search.');
  return cities;
}

/**
 * Fill `city` (and `country` when asked) from a picked `city_id`. A city typed without
 * an id unlinks the old one, so the text and the link never disagree.
 */
export async function applyCityId(db: Db, body: Record<string, unknown>, opts: { country?: boolean } = {}): Promise<GeoCityOption | null> {
  if (typeof body.city_id === 'number') {
    const city = await resolveGeoCity(db, body.city_id);
    body.city = city.name;
    if (opts.country) body.country = city.country;
    return city;
  }
  if (body.city_id === undefined && 'city' in body) body.city_id = null;
  return null;
}
