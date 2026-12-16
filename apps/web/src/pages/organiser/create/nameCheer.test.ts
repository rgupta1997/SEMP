import { describe, expect, it } from 'vitest';
import { looksLikeRealName, nameCheer } from './nameCheer';

describe('looksLikeRealName', () => {
  it.each(['Sports Fest 2027', "Inter IIM '26", 'IPL 2027', 'Annual Sports Day', 'Genesis', 'Corporate Games', 'IIMK Open'])('accepts %s', (n) => {
    expect(looksLikeRealName(n)).toBe(true);
  });

  it.each(['a', 'Spor', 'asdfgh', 'qwerty cup', 'aaaa', 'Sportsss', 'test', 'test 2027', 'xyz abc', 'bcdfg hjk', '2027', 'IPL'])('rejects %s', (n) => {
    expect(looksLikeRealName(n)).toBe(false);
  });
});

describe('nameCheer', () => {
  it('stays quiet for names that do not look real', () => {
    expect(nameCheer('a')).toBeNull();
    expect(nameCheer('asdfgh')).toBeNull();
  });

  it('picks the line from words in the name', () => {
    expect(nameCheer('Inter College Cup 2027')).toBe("That'll look good on the trophies.");
    expect(nameCheer('Premier League')).toBe('Sounds like a proper league.');
    expect(nameCheer('IIMK Open')).toBe('Proper championship feel.');
    expect(nameCheer('Sports Fest 2027')).toBe('Has a nice ring to it.');
  });

  it('falls back to a general line', () => {
    expect(['Solid name.', 'Ready for the scoreboard.']).toContain(nameCheer('Genesis Rising'));
  });
});
