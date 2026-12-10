import { describe, expect, it } from 'vitest';
import { colouredCount } from './report';

describe('colouredCount', () => {
  it('colours everyone when there are no more sides than colours', () => expect(colouredCount([5, 4, 4], 7)).toBe(3));
  it('colours the top N when the cut falls between different values', () => expect(colouredCount([9, 8, 7, 6, 5, 4, 3, 2, 1], 7)).toBe(7));
  it('leaves a tie at the cut grey as a group', () => expect(colouredCount([10, 8, 8, 6, 6, 6, 6, 6, 4], 7)).toBe(3));
  it('colours nobody when the whole top is level past the cut', () => expect(colouredCount([3, 3, 3, 3, 3, 3, 3, 3], 7)).toBe(0));
});
