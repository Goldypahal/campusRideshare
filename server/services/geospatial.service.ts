import rrulePkg from "rrule";
const { RRule } = rrulePkg;
import { env } from "../env";

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface GeocodedLocation {
  label: string;
  lat: number;
  lng: number;
  source: "provided" | "database_place" | "landmark_registry" | "nominatim" | "estimated";
  verified: boolean;
}

export interface RouteCalculationResult {
  distanceKm: number;
  durationMins: number;
  polyline: string | null;
  source: "osrm" | "valhalla" | "estimated";
}

export interface RouteOverlapResult {
  overlapPercentage: number;
  pickupDeviationKm: number;
  destDeviationKm: number;
  detourKm: number;
  estimatedTravelMins: number;
}

// Verified default campus landmark registry
export const CAMPUS_LANDMARKS: Record<string, Coordinates> = {
  "hostel a": { lat: 30.758, lng: 76.768 },
  "hostel b": { lat: 30.76, lng: 76.77 },
  "hostel c": { lat: 30.762, lng: 76.769 },
  "academic block 1": { lat: 30.755, lng: 76.766 },
  "academic block 2": { lat: 30.757, lng: 76.767 },
  "main gate": { lat: 30.751, lng: 76.762 },
  "library": { lat: 30.756, lng: 76.765 },
  "sector 17": { lat: 30.7398, lng: 76.7827 },
  "sector 17 bus stand": { lat: 30.7398, lng: 76.7827 },
  "chandigarh railway station": { lat: 30.7046, lng: 76.8242 },
  "railway station": { lat: 30.7046, lng: 76.8242 },
  "airport": { lat: 30.6735, lng: 76.7885 },
  "ixc airport": { lat: 30.6735, lng: 76.7885 },
  "housing zone north": { lat: 30.765, lng: 76.772 },
  "housing zone south": { lat: 30.748, lng: 76.758 },
};

const geocodeCache = new Map<string, { value: GeocodedLocation; expiresAt: number }>();
const routeCache = new Map<string, { value: RouteCalculationResult; expiresAt: number }>();

/**
 * Calculates Haversine distance in kilometers between two coordinates.
 */
export function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Synchronous coordinate resolver for fast internal matching scoring.
 * Never used for commercial external cab handoff.
 */
export function resolveCoordinates(
  locationStr: string,
  providedLat?: number | null,
  providedLng?: number | null
): Coordinates {
  if (providedLat != null && providedLng != null) {
    return { lat: providedLat, lng: providedLng };
  }

  const normalized = locationStr.toLowerCase().trim();
  for (const [key, coords] of Object.entries(CAMPUS_LANDMARKS)) {
    if (normalized.includes(key) || key.includes(normalized)) {
      return coords;
    }
  }

  let hash = 0;
  for (let i = 0; i < normalized.length; i++) {
    hash = (hash << 5) - hash + normalized.charCodeAt(i);
  }
  const offsetLat = ((Math.abs(hash) % 100) - 50) * 0.0005;
  const offsetLng = ((Math.abs(hash >> 2) % 100) - 50) * 0.0005;

  return {
    lat: 30.755 + offsetLat,
    lng: 76.765 + offsetLng,
  };
}

/**
 * Async geocoding provider abstraction (Nominatim OpenStreetMap + local DB places).
 * Explicitly labels `source` and `verified` instead of inventing unverified coordinates.
 */
export async function geocodeLocation(
  query: string,
  providedLat?: number | null,
  providedLng?: number | null
): Promise<GeocodedLocation | null> {
  if (providedLat != null && providedLng != null) {
    return { label: query, lat: providedLat, lng: providedLng, source: "provided", verified: true };
  }

  const normalized = query.toLowerCase().trim();
  if (!normalized) return null;

  for (const [key, coords] of Object.entries(CAMPUS_LANDMARKS)) {
    if (normalized === key || normalized.includes(key)) {
      return { label: query, lat: coords.lat, lng: coords.lng, source: "landmark_registry", verified: true };
    }
  }

  const cached = geocodeCache.get(normalized);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  if (env.GEO_LIVE_LOOKUP_ENABLED && env.GEOCODING_PROVIDER_URL) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const url = `${env.GEOCODING_PROVIDER_URL.replace(/\/$/, "")}/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3500);
        try {
          const res = await fetch(url, {
            headers: { "User-Agent": env.GEOCODING_USER_AGENT },
            signal: controller.signal,
          });
          if (res.ok) {
            const rows = (await res.json()) as Array<{ lat: string; lon: string; display_name?: string }>;
            if (rows.length > 0) {
              const resolved: GeocodedLocation = {
                label: rows[0].display_name || query,
                lat: parseFloat(rows[0].lat),
                lng: parseFloat(rows[0].lon),
                source: "nominatim",
                verified: true,
              };
              geocodeCache.set(normalized, { value: resolved, expiresAt: Date.now() + 3600_000 });
              return resolved;
            }
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        // Retry once then return null
      }
    }
  }

  return null;
}

export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<{ displayName: string; source: "nominatim" | "estimated" }> {
  if (env.GEO_LIVE_LOOKUP_ENABLED && env.GEOCODING_PROVIDER_URL) {
    try {
      const url = `${env.GEOCODING_PROVIDER_URL.replace(/\/$/, "")}/reverse?format=json&lat=${lat}&lon=${lng}`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": env.GEOCODING_USER_AGENT },
          signal: controller.signal,
        });
        if (res.ok) {
          const body = (await res.json()) as { display_name?: string };
          if (body.display_name) {
            return { displayName: body.display_name, source: "nominatim" };
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Fallback below
    }
  }
  return { displayName: `${lat.toFixed(4)}, ${lng.toFixed(4)}`, source: "estimated" };
}

/**
 * Route calculation abstraction backed by OSRM when enabled, with honest Haversine estimation fallback.
 */
export async function calculateRouteWithProvider(
  origin: Coordinates,
  dest: Coordinates
): Promise<RouteCalculationResult> {
  const cacheKey = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${dest.lat.toFixed(4)},${dest.lng.toFixed(4)}`;
  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  if (env.GEO_LIVE_LOOKUP_ENABLED && env.OSRM_BASE_URL) {
    try {
      const base = env.OSRM_BASE_URL.replace(/\/$/, "");
      const url = `${base}/route/v1/driving/${origin.lng},${origin.lat};${dest.lng},${dest.lat}?overview=simplified`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (res.ok) {
          const data = (await res.json()) as {
            routes?: Array<{ distance: number; duration: number; geometry?: string }>;
          };
          const route = data.routes?.[0];
          if (route) {
            const result: RouteCalculationResult = {
              distanceKm: Math.round((route.distance / 1000) * 100) / 100,
              durationMins: Math.max(3, Math.round(route.duration / 60)),
              polyline: route.geometry || null,
              source: "osrm",
            };
            routeCache.set(cacheKey, { value: result, expiresAt: Date.now() + 1800_000 });
            return result;
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Fallback to clearly-tagged estimated route
    }
  }

  const straightKm = haversineDistance(origin.lat, origin.lng, dest.lat, dest.lng);
  const roadFactorKm = Math.round(Math.max(1.2, straightKm * 1.25) * 100) / 100;
  return {
    distanceKm: roadFactorKm,
    durationMins: Math.max(5, Math.round((roadFactorKm / 30) * 60)),
    polyline: null,
    source: "estimated",
  };
}

/**
 * Calculates route overlap percentage, pickup/destination deviation, and detour km.
 */
export function calculateRouteOverlap(
  driverOrigin: Coordinates,
  driverDest: Coordinates,
  passengerOrigin: Coordinates,
  passengerDest: Coordinates
): RouteOverlapResult {
  const driverTotalDist = haversineDistance(
    driverOrigin.lat,
    driverOrigin.lng,
    driverDest.lat,
    driverDest.lng
  );

  const passengerTotalDist = haversineDistance(
    passengerOrigin.lat,
    passengerOrigin.lng,
    passengerDest.lat,
    passengerDest.lng
  );

  const pickupDev = haversineDistance(
    driverOrigin.lat,
    driverOrigin.lng,
    passengerOrigin.lat,
    passengerOrigin.lng
  );

  const destDev = haversineDistance(
    driverDest.lat,
    driverDest.lng,
    passengerDest.lat,
    passengerDest.lng
  );

  const detourKm = Math.round((pickupDev + destDev) * 100) / 100;
  const maxPossibleDist = Math.max(driverTotalDist, passengerTotalDist, 0.1);
  const penaltyFactor = pickupDev * 0.15 + destDev * 0.15;
  const rawOverlap = Math.max(0, 1 - penaltyFactor / maxPossibleDist);
  const overlapPercentage = Math.min(100, Math.round(rawOverlap * 100));
  const estimatedTravelMins = Math.max(5, Math.round((driverTotalDist / 30) * 60));

  return {
    overlapPercentage,
    pickupDeviationKm: pickupDev,
    destDeviationKm: destDev,
    detourKm,
    estimatedTravelMins,
  };
}

/**
 * Generate RFC 5545 RRULE occurrence ISO YYYY-MM-DD dates excluding exception dates.
 */
export function expandRecurringRideDates(params: {
  startDateIso: string;
  rruleString: string;
  endDate?: Date | null;
  maxOccurrences?: number;
  exceptionDates?: string[];
}): string[] {
  const dtstart = new Date(`${params.startDateIso}T00:00:00Z`);
  if (Number.isNaN(dtstart.getTime())) {
    throw new Error("Invalid start date for recurring ride");
  }

  const parsedOptions = RRule.parseString(params.rruleString);
  parsedOptions.dtstart = dtstart;
  if (params.endDate && !parsedOptions.until) {
    parsedOptions.until = params.endDate;
  }
  if (!parsedOptions.until && !parsedOptions.count) {
    parsedOptions.count = Math.min(params.maxOccurrences || 10, 30);
  }

  const rule = new RRule(parsedOptions);
  const exceptions = new Set(params.exceptionDates || []);
  const dates = rule
    .all((_, idx) => idx < (params.maxOccurrences || 30))
    .map((d) => d.toISOString().slice(0, 10))
    .filter((iso) => !exceptions.has(iso));

  return Array.from(new Set(dates));
}
