import { describe, expect, it } from 'vitest';
import {
  checkGeoPopularCities,
  checkGeoKnownCities, cleanGeoAliases, dedupeGeoCities, geoAliasesFor, geoDisplayName, geoDropReason, geoMatchTier, matchIndianState,
  normaliseGeoText, parseGeoNamesCity, rankGeoCities, type GeoNamesCity,
} from './geo.js';

const line = (cols: Partial<Record<number, string>>) => {
  const c = Array.from({ length: 19 }, () => '');
  Object.entries(cols).forEach(([i, v]) => { c[Number(i)] = v!; });
  return c.join('\t');
};
const city = (o: Partial<GeoNamesCity>): GeoNamesCity => ({
  id: 1, name: 'X', asciiName: 'X', aliases: [], lat: 0, lng: 0, featureCode: 'PPL', countryCode: 'IN', admin1: '19', population: 50000, ...o,
});

describe('parseGeoNamesCity', () => {
  it('reads the columns it needs', () => {
    const c = parseGeoNamesCity(line({ 0: '1277333', 1: 'Bengaluru', 2: 'Bengaluru', 3: 'Bangalore,BLR,ಬೆಂಗಳೂರು', 4: '12.97194', 5: '77.59369', 6: 'P', 7: 'PPLA', 8: 'IN', 10: '19', 14: '8443675' }));
    expect(c).toMatchObject({ id: 1277333, name: 'Bengaluru', featureCode: 'PPLA', countryCode: 'IN', admin1: '19', population: 8443675, lat: 12.97194 });
    expect(c!.aliases).toEqual(['Bangalore', 'BLR', 'ಬೆಂಗಳೂರು']);
  });
  it('rejects a short or header line', () => {
    expect(parseGeoNamesCity('# comment')).toBeNull();
    expect(parseGeoNamesCity('1\tA\tA')).toBeNull();
  });
});

describe('geoDisplayName', () => {
  it('uses the plain spelling at home and the GeoNames name abroad', () => {
    expect(geoDisplayName(city({ name: 'Jhānsi', asciiName: 'Jhansi' }))).toBe('Jhansi');
    expect(geoDisplayName(city({ name: 'São Paulo', asciiName: 'Sao Paulo', countryCode: 'BR' }))).toBe('São Paulo');
  });
});

describe('geoDropReason', () => {
  it('keeps towns and drops parts of a city, historical and abandoned places', () => {
    expect(geoDropReason(city({ featureCode: 'PPLA' }))).toBeNull();
    for (const f of ['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLL']) expect(geoDropReason(city({ featureCode: f }))).toBe('feature_code');
  });
  it('keeps smaller places at home than abroad', () => {
    expect(geoDropReason(city({ countryCode: 'IN', population: 1200 }))).toBeNull();
    expect(geoDropReason(city({ countryCode: 'GB', population: 1200 }))).toBe('population');
    expect(geoDropReason(city({ countryCode: 'GB', population: 20000 }))).toBeNull();
  });
});

describe('cleanGeoAliases', () => {
  it('keeps typeable other names only, once each', () => {
    expect(cleanGeoAliases(['Bangalore', 'BLR', 'ಬೆಂಗಳೂರು', 'bangalore', 'Bengaluru', 'Bangaluru', 'Ba', 'Bangalore City'], 'Bengaluru'))
      .toEqual(['Bangalore', 'Bangaluru', 'Bangalore City']);
  });
  it('drops a stub that a slightly longer name already covers', () => {
    expect(cleanGeoAliases(['Bangalor', 'Bangalore', 'Kolkat'], 'Kolkata')).toEqual(['Bangalore']);
  });
  it('drops lowercase transliterations', () => {
    expect(cleanGeoAliases(['Bombay', 'bmbyy', "mumba'i", 'Bombaim'], 'Mumbai')).toEqual(['Bombay', 'Bombaim']);
  });
  it('keeps other names for home-country cities only', () => {
    expect(geoAliasesFor(city({ aliases: ['Bombay'] }))).toEqual(['Bombay']);
    expect(geoAliasesFor(city({ countryCode: 'GB', aliases: ['Londres'] }))).toEqual([]);
  });
});

describe('dedupeGeoCities', () => {
  it('keeps the larger of two same-name entries close together, with both sets of aliases', () => {
    const big = city({ id: 1, name: 'Pune', asciiName: 'Pune', population: 3000000, lat: 18.52, lng: 73.85, aliases: ['Poona'] });
    const dup = city({ id: 2, name: 'Pune', asciiName: 'Pune', population: 5000, lat: 18.53, lng: 73.86, aliases: ['Punya'] });
    const { kept, merges } = dedupeGeoCities([dup, big]);
    expect(kept.map((c) => c.id)).toEqual([1]);
    expect(kept[0].aliases).toEqual(['Poona', 'Punya']);
    expect(merges).toHaveLength(1);
  });
  it('keeps same-name places in different states, or far apart', () => {
    const a = city({ id: 1, name: 'Aurangabad', asciiName: 'Aurangabad', admin1: '16', lat: 19.88, lng: 75.34 });
    const b = city({ id: 2, name: 'Aurangabad', asciiName: 'Aurangabad', admin1: '34', lat: 24.75, lng: 84.37 });
    const c = city({ id: 3, name: 'Aurangabad', asciiName: 'Aurangabad', admin1: '34', lat: 25.9, lng: 86.0 });
    expect(dedupeGeoCities([a, b, c]).kept).toHaveLength(3);
  });
});

describe('matchIndianState', () => {
  it('maps GeoNames names onto INDIAN_STATES', () => {
    expect(matchIndianState('Karnataka')).toBe('Karnataka');
    expect(matchIndianState('National Capital Territory of Delhi')).toBe('Delhi');
    expect(matchIndianState('Union Territory of Puducherry')).toBe('Puducherry');
    expect(matchIndianState('Andaman and Nicobar')).toBe('Andaman and Nicobar Islands');
    expect(matchIndianState('Jammu & Kashmir')).toBe('Jammu and Kashmir');
    expect(matchIndianState('Atlantis')).toBeNull();
  });
});

describe('ranking', () => {
  const s = (o: Partial<GeoNamesCity> & { stateName?: string | null }) => ({ ...city(o), stateName: o.stateName ?? null });
  const cities = [
    s({ id: 1, name: 'Delhi', asciiName: 'Delhi', population: 11000000, stateName: 'Delhi' }),
    s({ id: 2, name: 'New Delhi', asciiName: 'New Delhi', population: 300000, stateName: 'Delhi' }),
    s({ id: 3, name: 'Bengaluru', asciiName: 'Bengaluru', aliases: ['Bangalore'], population: 8000000, stateName: 'Karnataka' }),
    s({ id: 4, name: 'Hyderabad', asciiName: 'Hyderabad', countryCode: 'PK', population: 1700000 }),
    s({ id: 5, name: 'Hyderabad', asciiName: 'Hyderabad', population: 6800000, stateName: 'Telangana' }),
    s({ id: 6, name: 'Delhi Cantonment', asciiName: 'Delhi Cantonment', population: 110000, stateName: 'Delhi' }),
  ];
  it('orders exact (name or alias), starts-with, then later words', () => {
    expect(geoMatchTier(cities[0], 'delhi')).toBe(0);
    expect(geoMatchTier(cities[2], 'BANGALORE')).toBe(0);
    expect(geoMatchTier(cities[2], 'beng')).toBe(1);
    expect(geoMatchTier(cities[2], 'bang')).toBe(1);
    expect(geoMatchTier(cities[1], 'delhi')).toBe(2);
    expect(geoMatchTier(cities[0], 'd')).toBeNull();
    expect(rankGeoCities(cities, 'delhi').map((c) => c.id)).toEqual([1, 6, 2]);
  });
  it('puts the home country first on a close call', () => {
    expect(rankGeoCities(cities, 'hyderabad').map((c) => c.id)).toEqual([5, 4]);
  });
  it('ranks a big city by its alias above a small place with that exact name', () => {
    const list = [
      s({ id: 10, name: 'Calcutta', asciiName: 'Calcutta', countryCode: 'ZA', population: 20000 }),
      s({ id: 11, name: 'Kolkata', asciiName: 'Kolkata', aliases: ['Calcutta'], population: 4600000 }),
      s({ id: 12, name: 'Dubai', asciiName: 'Dubai', population: 3000 }),
      s({ id: 13, name: 'Dubai', asciiName: 'Dubai', countryCode: 'AE', population: 3500000 }),
    ];
    expect(rankGeoCities(list, 'calcutta')[0].id).toBe(11);
    expect(rankGeoCities(list, 'dubai').map((c) => c.id)).toEqual([13, 12]);
  });
  it('reports a known city the data does not find', () => {
    expect(checkGeoKnownCities(cities, [{ q: 'Bangalore', state: 'Karnataka' }])).toEqual([]);
    expect(checkGeoKnownCities(cities, [{ q: 'Mumbai', state: 'Maharashtra' }])[0]).toContain('expected Maharashtra first');
  });
  it('normalises accents and case', () => {
    expect(normaliseGeoText('  São   Paulo ')).toBe('sao paulo');
  });
});

describe('checkGeoPopularCities', () => {
  const row = (id: number, name: string, stateName: string | null, countryCode = 'IN') => ({ id, name, stateName, countryCode });
  const popular = [{ id: 1, name: 'Pune', state: 'Maharashtra', country_code: 'IN', country: 'India' }];
  it('passes when the id is there and reads the same', () => {
    expect(checkGeoPopularCities([row(1, 'Pune', 'Maharashtra')], popular)).toEqual([]);
  });
  it('fails when the id is gone or reads differently', () => {
    expect(checkGeoPopularCities([], popular)[0]).toMatch(/not in the list/);
    expect(checkGeoPopularCities([row(1, 'Poona', 'Maharashtra')], popular)[0]).toMatch(/now reads "Poona/);
  });
});
