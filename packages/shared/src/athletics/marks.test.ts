import { describe, expect, it } from 'vitest';
import { formatMetres, formatRaceTime, formatWind, isWindAssisted, parseMetres, parseRaceTime, parseWind, roundRaceTime } from './marks.js';

describe('race times', () => {
  it('reads seconds, minutes and hours into milliseconds', () => {
    expect(parseRaceTime('11.92')).toBe(11920);
    expect(parseRaceTime('11.9')).toBe(11900);
    expect(parseRaceTime('11.921')).toBe(11921);
    expect(parseRaceTime('1:52.3')).toBe(112300);
    expect(parseRaceTime('1:02:03.40')).toBe(3723400);
  });

  it('refuses what is not a time', () => {
    for (const bad of ['', 'abc', '1:75.0', '-3', '11,9']) expect(parseRaceTime(bad)).toBeNull();
  });

  it('rounds up to the timing precision', () => {
    expect(roundRaceTime(11921, 'fully_automatic')).toBe(11930);
    expect(roundRaceTime(11920, 'fully_automatic')).toBe(11920);
    expect(roundRaceTime(11910, 'hand')).toBe(12000);
    expect(roundRaceTime(11900, 'hand')).toBe(11900);
  });

  it('shows tenths for hand timing and hundredths for automatic', () => {
    expect(formatRaceTime(11921, 'fully_automatic')).toBe('11.93');
    expect(formatRaceTime(11910, 'hand')).toBe('12.0');
    expect(formatRaceTime(112300, 'fully_automatic')).toBe('1:52.30');
    expect(formatRaceTime(3723400, 'hand')).toBe('1:02:03.4');
  });
});

describe('distances and heights', () => {
  it('stores whole centimetres, rounding down', () => {
    expect(parseMetres('6.23')).toBe(623);
    expect(parseMetres('6.237')).toBe(623);
    expect(parseMetres('6.2')).toBe(620);
    expect(parseMetres('70')).toBe(7000);
    expect(parseMetres('6.2.1')).toBeNull();
  });

  it('formats centimetres as metres', () => {
    expect(formatMetres(623)).toBe('6.23');
    expect(formatMetres(605)).toBe('6.05');
    expect(formatMetres(185)).toBe('1.85');
  });
});

describe('wind', () => {
  it('reads and shows tenths of a metre per second', () => {
    expect(parseWind('+2.1')).toBe(21);
    expect(parseWind('-0.4')).toBe(-4);
    expect(parseWind('1.5')).toBe(15);
    expect(formatWind(21)).toBe('+2.1');
    expect(formatWind(-4)).toBe('-0.4');
    expect(formatWind(0)).toBe('0.0');
  });

  it('flags only readings above +2.0 as wind-assisted', () => {
    expect(isWindAssisted(20)).toBe(false);
    expect(isWindAssisted(21)).toBe(true);
    expect(isWindAssisted(null)).toBe(false);
  });
});
