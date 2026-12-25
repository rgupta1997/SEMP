import { Router } from 'express';
import { z } from 'zod';
import { GEO_SEARCH_LIMIT, GEO_SEARCH_MAX_CHARS, HOST_CITIES_MAX } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';
import { asyncHandler } from '../../http/middleware/error.js';
import { ValidationError } from '../../shared/errors.js';
import { getGeoCities, searchGeoCities } from './geo.service.js';

// The city list changes only on a re-import, so browsers may keep an answer for a while.
const CACHE = 'private, max-age=300';

const querySchema = z.union([
  z.object({ q: z.string().max(GEO_SEARCH_MAX_CHARS) }),
  // Names for ids already saved (an edit form opening): "1277333,1275339".
  z.object({ ids: z.string().regex(/^\d+(,\d+)*$/).transform((s) => s.split(',').map(Number)).pipe(z.array(z.number().int().positive()).max(HOST_CITIES_MAX * 2)) }),
]);

export function makeGeoRouter(prisma: Prisma): Router {
  const router = Router();

  // GET /geo/cities?q=bang  -> best matches;  GET /geo/cities?ids=1,2 -> those cities.
  router.get('/cities', asyncHandler(async (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) throw new ValidationError('Send q (text to search) or ids (comma-separated)');
    const cities = 'q' in parsed.data
      ? await searchGeoCities(prisma, parsed.data.q, GEO_SEARCH_LIMIT)
      : await getGeoCities(prisma, parsed.data.ids);
    res.set('Cache-Control', CACHE).json(cities);
  }));

  return router;
}
