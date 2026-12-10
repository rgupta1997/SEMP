import { describe, expect, it } from 'vitest';
import { poolWinnerLabel } from '@semp/shared';
import { describeSlot, slotTextFor } from './stageTree';

describe('slotTextFor: what fills an empty slot', () => {
  const fixtures = [
    { bracket_position: 0, match_no: 61, stage_sequence: 1 },
    { bracket_position: 0, match_no: 70, stage_sequence: 2 },
  ];
  const text = slotTextFor(fixtures);

  it('names the feeding match by its printed number, in the slot\'s own stage', () => {
    expect(text(poolWinnerLabel(0), 1)).toBe('Winner of #61');
    expect(text(poolWinnerLabel(0), 2)).toBe('Winner of #70');
  });
  it('falls back to describeSlot when the match has no number or is not found', () => {
    expect(text(poolWinnerLabel(5), 1)).toBe(describeSlot(poolWinnerLabel(5)));
    expect(slotTextFor([{ bracket_position: 0, match_no: null }])(poolWinnerLabel(0))).toBe(describeSlot(poolWinnerLabel(0)));
  });
  it('pool qualifiers and play-off slots read as before; no label is no text', () => {
    expect(text('A1', 2)).toBe('1st in Pool A');
    expect(text('L3', 1)).toBe('Loser of match 4');
    expect(text(null, 1)).toBeNull();
  });
});
