import { describe, expect, it } from 'vitest';
import { citiesLabel, hostCityLabels, normaliseCities, sameHostCity, uniqueHostCities } from './host-cities.js';

describe('host cities', () => {
  it('trims, drops blanks and removes case-only duplicates, keeping the first spelling', () => {
    expect(normaliseCities(['  Mumbai ', '', 'Pune', 'mumbai', 'New   Delhi'])).toEqual(['Mumbai', 'Pune', 'New Delhi']);
  });

  it('joins for the legacy venue column', () => {
    expect(citiesLabel(['Mumbai', 'Pune'])).toBe('Mumbai, Pune');
    expect(citiesLabel([])).toBe('');
  });
});

const mh = { name: 'Aurangabad', id: 1278149, state: 'Maharashtra' };
const br = { name: 'Aurangābād', id: 1278148, state: 'Bihar' };

describe('picked host cities', () => {
  it('keeps two picked places that share a name', () => {
    expect(uniqueHostCities([mh, br, { ...mh }])).toEqual([mh, br]);
    expect(sameHostCity(mh, br)).toBe(false);
  });
  it('adds the state only where a name is shared', () => {
    expect(hostCityLabels([mh, br, { name: 'Pune', id: 1, state: 'Maharashtra' }]))
      .toEqual(['Aurangabad (Maharashtra)', 'Aurangābād (Bihar)', 'Pune']);
  });
  it('matches typed cities by name, case and spaces ignored', () => {
    expect(uniqueHostCities([{ name: 'Mumbai' }, { name: ' mumbai ' }, { name: '' }])).toEqual([{ name: 'Mumbai' }]);
    expect(sameHostCity({ name: 'Aurangabad' }, mh)).toBe(true);
    expect(sameHostCity({ name: 'aurangabad' }, { name: 'Aurangābād' })).toBe(true);
  });
});
