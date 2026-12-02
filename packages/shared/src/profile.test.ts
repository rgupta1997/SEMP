import { describe, expect, it } from 'vitest';
import { ageFrom, isProfileDob } from './profile.js';

const today = new Date(2026, 11, 1); // 1 Dec 2026, local time

describe('ageFrom', () => {
  it('counts a birthday that has passed this year', () => expect(ageFrom('2000-06-15', today)).toBe(26));
  it('does not count a birthday still to come', () => expect(ageFrom('2000-12-02', today)).toBe(25));
  it('counts a birthday that is today', () => expect(ageFrom('2000-12-01', today)).toBe(26));
});

describe('isProfileDob', () => {
  it('accepts a normal date', () => expect(isProfileDob('2004-03-09', today)).toBe(true));
  it('rejects an impossible date', () => expect(isProfileDob('2004-02-30', today)).toBe(false));
  it('rejects a wrong format', () => expect(isProfileDob('09/03/2004', today)).toBe(false));
  it('rejects a future date', () => expect(isProfileDob('2027-01-01', today)).toBe(false));
  it('rejects someone younger than 5', () => expect(isProfileDob('2023-01-01', today)).toBe(false));
  it('rejects an age over 100', () => expect(isProfileDob('1920-01-01', today)).toBe(false));
});
