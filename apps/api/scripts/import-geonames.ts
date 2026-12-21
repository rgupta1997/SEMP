/**
 * Load the city list (geo_countries, geo_states, geo_cities, geo_city_aliases) from GeoNames.
 *
 *   npx tsx scripts/import-geonames.ts                 # dry run: download, clean, check, report. No DB writes.
 *   npx tsx scripts/import-geonames.ts apply           # write to the DB in DATABASE_URL
 *   npx tsx scripts/import-geonames.ts apply --force   # write even if a known-city check failed
 *   --dir <path>   use files already downloaded there   --fresh   download again
 *
 * Needs migration 041_geo_cities (Supabase 20261220000000_geo_cities) applied first.
 * Clean-up rules and the known-city list live in packages/shared/src/geo.ts.
 * Safe to re-run: rows are keyed by GeoNames id. A re-import never un-hides a city, never
 * touches manual rows or aliases, and never deletes a city that left the file (it reports it).
 * Data: GeoNames (geonames.org), CC BY 4.0. The app must show GEO_CREDIT where it lists cities.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  GEO_HOME_COUNTRY, GEO_KNOWN_CITIES, GEO_POPULAR_CITIES, checkGeoKnownCities, checkGeoPopularCities, dedupeGeoCities, geoAliasesFor, geoDisplayName, geoDropReason,
  geoStateKey, matchIndianState, normaliseGeoText, parseGeoNamesCity, type GeoNamesCity,
} from '@semp/shared';

const BASE_URL = 'https://download.geonames.org/export/dump/';
const FILES = { cities: 'cities1000.zip', states: 'admin1CodesASCII.txt', countries: 'countryInfo.txt' } as const;
const BATCH = 500;

const args = process.argv.slice(2);
const apply = args.includes('apply');
const force = args.includes('--force');
const fresh = args.includes('--fresh');
const dirArg = args.indexOf('--dir');
const dir = dirArg >= 0 ? args[dirArg + 1] : join(tmpdir(), 'semp-geonames', new Date().toISOString().slice(0, 10));

async function download(name: string): Promise<Buffer> {
  const path = join(dir, name);
  if (existsSync(path) && !fresh) return readFileSync(path);
  if (dirArg >= 0) throw new Error(`${path} not found`);
  console.log(`downloading ${name}...`);
  const res = await fetch(BASE_URL + name);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, buf);
  return buf;
}

/** The one file inside a zip, without an unzip dependency: end record, central directory, local header. */
function unzipOne(zip: Buffer, want: string): Buffer {
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip file');
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = zip.readUInt16LE(eocd + 10); i > 0; i--) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const name = zip.toString('utf8', p + 46, p + 46 + nameLen);
    const local = zip.readUInt32LE(p + 42);
    p += 46 + nameLen + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
    if (name !== want) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    if (method === 0) return data;
    if (method === 8) return inflateRawSync(data);
    throw new Error(`zip method ${method} not supported`);
  }
  throw new Error(`${want} not in zip`);
}

const lines = (buf: Buffer) => buf.toString('utf8').split('\n').filter((l) => l && !l.startsWith('#'));
const tally = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1; };

async function main() {
  // ---- Read ----
  const countries = new Map<string, string>();
  for (const l of lines(await download(FILES.countries))) {
    const c = l.split('\t');
    if (c[0]?.length === 2 && c[4]) countries.set(c[0], c[4].trim());
  }
  const geoStates = new Map<string, string>();
  for (const l of lines(await download(FILES.states))) {
    const [key, name] = l.split('\t');
    if (key && name) geoStates.set(key, name.trim());
  }
  const raw = lines(unzipOne(await download(FILES.cities), FILES.cities.replace('.zip', '.txt')));

  // ---- Clean ----
  const dropped: Record<string, number> = {};
  const droppedByCode: Record<string, number> = {};
  const keptByCode: Record<string, number> = {};
  const candidates: GeoNamesCity[] = [];
  let unreadable = 0;
  for (const l of raw) {
    const c = parseGeoNamesCity(l);
    if (!c) { unreadable++; continue; }
    const why = geoDropReason(c) ?? (countries.has(c.countryCode) ? null : 'unknown_country');
    if (why) { tally(dropped, why); if (why === 'feature_code') tally(droppedByCode, c.featureCode); continue; }
    candidates.push(c);
  }
  const { kept, merges } = dedupeGeoCities(candidates);
  for (const c of kept) tally(keptByCode, c.featureCode);

  // Indian state names follow INDIAN_STATES so cities agree with users.state.
  const stateName = new Map<string, string>();
  const unmatchedIndianStates: string[] = [];
  for (const [key, name] of geoStates) {
    if (!key.startsWith(`${GEO_HOME_COUNTRY}.`)) { stateName.set(key, name); continue; }
    const m = matchIndianState(name);
    if (m) stateName.set(key, m); else { unmatchedIndianStates.push(`${key} ${name}`); stateName.set(key, name); }
  }
  const indianStateMap = [...geoStates].filter(([k]) => k.startsWith(`${GEO_HOME_COUNTRY}.`))
    .map(([k, n]) => `${k} ${n} -> ${stateName.get(k)}`);

  let aliasCount = 0;
  let noState = 0;
  const rows = kept.map((c) => {
    const stateId = geoStateKey(c.countryCode, c.admin1);
    const hasState = stateName.has(stateId);
    if (!hasState) noState++;
    const aliases = geoAliasesFor(c);
    aliasCount += aliases.length;
    return { ...c, name: geoDisplayName(c), aliases, stateId: hasState ? stateId : null, stateName: hasState ? stateName.get(stateId)! : null };
  });

  // ---- Check ----
  const index = rows.map((r) => ' ' + [r.name, r.asciiName, ...r.aliases].map(normaliseGeoText).join(' | '));
  const forCheck = GEO_KNOWN_CITIES.flatMap((k) => {
    const n = normaliseGeoText(k.q);
    return rows.filter((_, i) => index[i].includes(n));
  });
  // The wizard's popular-city chips send fixed ids, so they must survive every import.
  const knownFails = [...checkGeoKnownCities([...new Set(forCheck)]), ...checkGeoPopularCities(rows)];

  const inHome = rows.filter((r) => r.countryCode === GEO_HOME_COUNTRY).length;
  const report = {
    source: BASE_URL, dir, read: raw.length, unreadable, dropped, droppedByFeatureCode: droppedByCode,
    kept: rows.length, keptInHomeCountry: inHome, keptByFeatureCode: keptByCode,
    countries: new Set(rows.map((r) => r.countryCode)).size, states: new Set(rows.map((r) => r.stateId).filter(Boolean)).size,
    citiesWithoutState: noState, aliases: aliasCount,
    merged: merges.length,
    mergesInHomeCountry: merges.filter((m) => m.kept.countryCode === GEO_HOME_COUNTRY)
      .map((m) => `${m.kept.name} (${m.kept.id}, pop ${m.kept.population}) <- ${m.dropped.id} pop ${m.dropped.population}, ${m.km} km`),
    indianStateMap, unmatchedIndianStates, knownChecked: GEO_KNOWN_CITIES.length, popularChecked: GEO_POPULAR_CITIES.length, knownFails,
  };
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2));

  console.log(`\nread ${raw.length} rows (${unreadable} unreadable)`);
  console.log('dropped:', dropped);
  console.log('dropped by feature code:', droppedByCode);
  console.log(`kept ${rows.length} cities (${inHome} in ${GEO_HOME_COUNTRY}) in ${report.countries} countries, ${report.states} states; ${noState} without a state`);
  console.log('kept by feature code:', keptByCode);
  console.log(`aliases ${aliasCount}; merged duplicates ${merges.length} (${report.mergesInHomeCountry.length} in ${GEO_HOME_COUNTRY})`);
  console.log(`Indian states unmatched: ${unmatchedIndianStates.length ? unmatchedIndianStates.join('; ') : 'none'}`);
  console.log(`known + popular cities: ${knownFails.length ? `${knownFails.length} failed` : `all ${GEO_KNOWN_CITIES.length + GEO_POPULAR_CITIES.length} pass`}`);
  knownFails.forEach((f) => console.log(`  FAIL ${f}`));
  console.log(`report: ${join(dir, 'report.json')}`);

  if (!apply) { console.log('\nDry run: nothing written. Add "apply" to write.'); return; }
  if (knownFails.length && !force) { console.error('\nKnown- or popular-city checks failed; not writing. Fix the rules, or pass --force.'); process.exit(1); }

  // ---- Write ----
  const prisma = new PrismaClient();
  try {
    const [{ ok }] = await prisma.$queryRaw<Array<{ ok: boolean }>>`select to_regclass('public.geo_cities') is not null as ok`;
    if (!ok) throw new Error('geo_cities does not exist: apply migration 041_geo_cities first');

    const usedCountries = [...new Set(rows.map((r) => r.countryCode))].map((code) => ({ code, name: countries.get(code)! }));
    for (let i = 0; i < usedCountries.length; i += BATCH) {
      const b = usedCountries.slice(i, i + BATCH);
      await prisma.$executeRaw`insert into geo_countries (code, name) values ${Prisma.join(b.map((c) => Prisma.sql`(${c.code}, ${c.name})`))}
        on conflict (code) do update set name = excluded.name`;
    }
    const usedStates = [...new Set(rows.map((r) => r.stateId).filter((s): s is string => !!s))]
      .map((id) => ({ id, country: id.split('.')[0], code: id.slice(id.indexOf('.') + 1), name: stateName.get(id)! }));
    for (let i = 0; i < usedStates.length; i += BATCH) {
      const b = usedStates.slice(i, i + BATCH);
      await prisma.$executeRaw`insert into geo_states (id, country_code, code, name)
        values ${Prisma.join(b.map((s) => Prisma.sql`(${s.id}, ${s.country}, ${s.code}, ${s.name})`))}
        on conflict (id) do update set name = excluded.name`;
    }
    console.log(`\nwrote ${usedCountries.length} countries, ${usedStates.length} states`);

    for (let i = 0; i < rows.length; i += BATCH) {
      const b = rows.slice(i, i + BATCH);
      await prisma.$executeRaw`insert into geo_cities (id, name, ascii_name, state_id, country_code, population, lat, lng, feature_code)
        values ${Prisma.join(b.map((c) => Prisma.sql`(${c.id}, ${c.name}, ${c.asciiName}, ${c.stateId}, ${c.countryCode}, ${c.population}, ${c.lat}, ${c.lng}, ${c.featureCode})`))}
        on conflict (id) do update set name = excluded.name, ascii_name = excluded.ascii_name, state_id = excluded.state_id,
          country_code = excluded.country_code, population = excluded.population, lat = excluded.lat, lng = excluded.lng,
          feature_code = excluded.feature_code, updated_at = now()
        where geo_cities.source = 'geonames'`;
      const ids = b.map((c) => c.id);
      await prisma.$executeRaw`delete from geo_city_aliases where source = 'geonames' and city_id in (${Prisma.join(ids)})`;
      const aliases = b.flatMap((c) => c.aliases.map((a) => Prisma.sql`(${c.id}, ${a})`));
      for (let j = 0; j < aliases.length; j += BATCH) {
        await prisma.$executeRaw`insert into geo_city_aliases (city_id, alias) values ${Prisma.join(aliases.slice(j, j + BATCH))}
          on conflict do nothing`;
      }
      if ((i / BATCH) % 40 === 0) console.log(`  cities ${Math.min(i + BATCH, rows.length)}/${rows.length}`);
    }
    console.log(`wrote ${rows.length} cities, ${aliasCount} aliases`);

    const keptIds = new Set(rows.map((r) => r.id));
    const inDb = await prisma.geo_cities.findMany({ where: { source: 'geonames' }, select: { id: true, name: true } });
    const gone = inDb.filter((c) => !keptIds.has(c.id));
    console.log(`in the DB but not in this file (left in place): ${gone.length}${gone.length ? ': ' + gone.slice(0, 20).map((c) => `${c.name} (${c.id})`).join(', ') : ''}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
