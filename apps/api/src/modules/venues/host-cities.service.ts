import { citiesLabel, hostCityLabels, sameHostCity, uniqueHostCities, type HostCity } from '@semp/shared';
import type { Prisma } from '../../infra/prisma.js';

// A championship's host cities are DERIVED from its venues: the cities its venues are
// in, in the order the venues were added. Recomputed after every venue change, so the
// line under the title can never claim a city nothing is played in.

/** Recompute `host_cities` (and the joined `venue` text) from the championship's venues. */
export async function syncHostCities(prisma: Prisma, championshipId: string): Promise<void> {
  const venues = await prisma.venues.findMany({
    where: { championship_id: championshipId },
    orderBy: { created_at: 'asc' },
    select: { city: true, city_id: true, geo_cities: { select: { geo_states: { select: { name: true } } } } },
  });
  // Linked venues are told apart by city id, so two Aurangabads stay two.
  const places = uniqueHostCities(venues.map((v): HostCity => ({ name: v.city ?? '', id: v.city_id, state: v.geo_cities?.geo_states?.name })));
  const cities = hostCityLabels(places);
  // Venues exist but none names a city (older ones were added without one): nothing
  // to derive from, so keep what is there rather than wipe it.
  if (venues.length && !cities.length) return;
  await prisma.championships.update({
    where: { id: championshipId },
    data: { host_cities: cities, venue: cities.length ? citiesLabel(cities) : null },
  });
}

/**
 * Make the venues match the wizard's host cities (Create Event, and editing a draft):
 * a placeholder venue for each new city, and an UNTOUCHED placeholder removed for a city
 * taken off the list. A venue anyone has worked on stays. Picked cities match by id.
 */
export async function reconcileCityVenues(prisma: Prisma, championshipId: string, wanted: HostCity[]): Promise<void> {
  const venues = await prisma.venues.findMany({
    where: { championship_id: championshipId },
    select: { id: true, name: true, city: true, city_id: true, address: true, _count: { select: { venue_grounds: true } } },
  });
  const places = uniqueHostCities(wanted);
  const labels = hostCityLabels(places);
  const asCity = (v: (typeof venues)[number]): HostCity => ({ name: v.city ?? '', id: v.city_id });
  // An unlinked venue matches a picked city by name only when that name is not shared.
  const matches = (v: (typeof venues)[number], w: HostCity) => sameHostCity(asCity(v), w)
    && (v.city_id || !w.id || places.filter((p) => sameHostCity({ name: p.name }, w)).length === 1);

  const fresh = places.map((w, i) => ({ w, label: labels[i] })).filter(({ w }) => !venues.some((v) => matches(v, w)));
  if (fresh.length) {
    await prisma.venues.createMany({
      data: fresh.map(({ w, label }) => ({ championship_id: championshipId, name: label, city: w.name, city_id: w.id ?? null })),
    });
  }
  // A venue typed before city search gets the link of the city it names.
  for (const v of venues) {
    const w = places.find((p) => p.id && matches(v, p));
    if (w?.id && v.city_id !== w.id) await prisma.venues.update({ where: { id: v.id }, data: { city_id: w.id } });
  }

  // Untouched = still named after its city ("Aurangabad" or "Aurangabad (Bihar)"), no address, no grounds.
  const dropped = venues.filter((v) => v.city && !places.some((w) => matches(v, w))
    && (v.name.toLowerCase() === v.city.toLowerCase() || v.name.toLowerCase().startsWith(`${v.city.toLowerCase()} (`))
    && !v.address && v._count.venue_grounds === 0);
  for (const v of dropped) {
    // A discipline may still point at it; then it stays, and so does its city.
    try { await prisma.venues.delete({ where: { id: v.id } }); } catch { /* in use - keep */ }
  }

  await syncHostCities(prisma, championshipId);
}
