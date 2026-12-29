import type { MapEvent } from '../../../shared/types';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EARTH_RADIUS_KM = 6371;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLng = (lng2 - lng1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const phi1 = lat1 * DEG2RAD;
  const phi2 = lat2 * DEG2RAD;
  const dLambda = (lng2 - lng1) * DEG2RAD;
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return Math.round(((Math.atan2(y, x) * RAD2DEG) % 360 + 360) % 360);
}

export function destinationPoint(
  lat: number,
  lng: number,
  bearingDegrees: number,
  distanceKm: number
): [number, number] {
  const angularDist = distanceKm / EARTH_RADIUS_KM;
  const bearing = bearingDegrees * DEG2RAD;
  const phi1 = lat * DEG2RAD;
  const lambda1 = lng * DEG2RAD;

  const phi2 = Math.asin(
    Math.sin(phi1) * Math.cos(angularDist) +
      Math.cos(phi1) * Math.sin(angularDist) * Math.cos(bearing)
  );
  const lambda2 =
    lambda1 +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angularDist) * Math.cos(phi1),
      Math.cos(angularDist) - Math.sin(phi1) * Math.sin(phi2)
    );

  return [lambda2 * RAD2DEG, phi2 * RAD2DEG]; // [lng, lat]
}

export function getLivePosition(
  ev: MapEvent,
  now: number,
  enableDeadReckoning: boolean
): { lat: number; lng: number } {
  if (!enableDeadReckoning || ev.heading == null || !ev.speedKmh || ev.speedKmh <= 0) {
    return { lat: ev.lat, lng: ev.lng };
  }
  const elapsedHours = Math.max(0, Math.min((now - ev.createdAt) / 3_600_000, 0.5)); // cap at 30m
  const distKm = ev.speedKmh * elapsedHours;
  if (distKm < 0.05) return { lat: ev.lat, lng: ev.lng };
  const [lng, lat] = destinationPoint(ev.lat, ev.lng, ev.heading, distKm);
  return { lat, lng };
}

export function buildForecastFeatures(
  lat: number,
  lng: number,
  heading: number,
  speedKmh: number,
  color: string,
  id: string
) {
  const minutesAhead = 6;
  const maxDistKm = Math.max(15, Math.min((speedKmh / 60) * minutesAhead, 260));
  const halfAngle = 14; // cone spread degrees

  const arcPoints: [number, number][] = [[lng, lat]];
  for (let a = -halfAngle; a <= halfAngle; a += 4) {
    arcPoints.push(destinationPoint(lat, lng, heading + a, maxDistKm));
  }
  arcPoints.push([lng, lat]);

  const endPt = destinationPoint(lat, lng, heading, maxDistKm);

  const ticks = [2, 4, 6].map((min) => {
    const d = Math.max(5, Math.min((speedKmh / 60) * min, maxDistKm));
    const pt = destinationPoint(lat, lng, heading, d);
    return {
      type: 'Feature' as const,
      properties: { id: `${id}_t${min}`, label: `+${min} хв`, color },
      geometry: { type: 'Point' as const, coordinates: pt },
    };
  });

  return {
    cone: {
      type: 'Feature' as const,
      properties: { id: `${id}_cone`, color },
      geometry: { type: 'Polygon' as const, coordinates: [arcPoints] },
    },
    line: {
      type: 'Feature' as const,
      properties: { id: `${id}_line`, color },
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [lng, lat],
          endPt,
        ],
      },
    },
    ticks,
  };
}

export function compassLabel(deg: number | null): string {
  if (deg == null) return 'невідомий';
  const dirs = ['Пн', 'ПнСх', 'Сх', 'ПдСх', 'Пд', 'ПдЗх', 'Зх', 'ПнЗх'];
  return `${dirs[Math.round(deg / 45) % 8]} (${Math.round(deg)}°)`;
}
