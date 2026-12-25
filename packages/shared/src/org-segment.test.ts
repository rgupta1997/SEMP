import { describe, expect, it } from 'vitest';
import { ORG_SEGMENT, ORG_SEGMENT_LABELS } from './enums.js';
import { createOrganizationSchema, updateOrganizationSchema } from './schemas.js';
import { GROWTH_SEGMENT_KEYS } from './growth.js';

const base = { name: 'Northfield Institute', short_name: 'NFI', city: 'Pune' };

describe('organisation type', () => {
  it('accepts the four types and nothing else', () => {
    for (const s of ORG_SEGMENT) expect(createOrganizationSchema.safeParse({ ...base, segment: s }).success).toBe(true);
    expect(createOrganizationSchema.safeParse({ ...base, segment: 'university' }).success).toBe(false);
  });
  it('is optional on the API (the database defaults to other) and on edit', () => {
    expect(createOrganizationSchema.safeParse(base).success).toBe(true);
    expect(updateOrganizationSchema.parse({ name: 'X' }).segment).toBeUndefined();
  });
  it('matches the growth segment figures one to one', () => {
    expect(ORG_SEGMENT.map((s) => `segment_${s}`)).toEqual([...GROWTH_SEGMENT_KEYS]);
    expect(Object.keys(ORG_SEGMENT_LABELS)).toEqual([...ORG_SEGMENT]);
  });
});
