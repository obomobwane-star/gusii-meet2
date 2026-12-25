export interface LocationPreset {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
}

export const KENYA_LOCATION_PRESETS: LocationPreset[] = [
  { id: 'kisii_cbd', label: 'Kisii Town CBD', latitude: -0.6817, longitude: 34.7667 },
  { id: 'milimani_kisii', label: 'Milimani, Kisii', latitude: -0.6736, longitude: 34.7779 },
  { id: 'mwembe_kisii', label: 'Mwembe, Kisii', latitude: -0.6898, longitude: 34.7783 },
  { id: 'daraja_mbili', label: 'Daraja Mbili, Kisii', latitude: -0.6722, longitude: 34.7568 },
  { id: 'nyanchwa_kisii', label: 'Nyanchwa, Kisii', latitude: -0.6789, longitude: 34.7704 },
  { id: 'suneka', label: 'Suneka, Kisii', latitude: -0.6744, longitude: 34.7131 },
  { id: 'ogembo', label: 'Ogembo', latitude: -0.8022, longitude: 34.7253 },
  { id: 'keroka', label: 'Keroka', latitude: -0.7753, longitude: 34.9469 },
  { id: 'nyamira', label: 'Nyamira Town', latitude: -0.5633, longitude: 34.9358 },
  { id: 'migori', label: 'Migori Town', latitude: -1.0634, longitude: 34.4731 },
  { id: 'kisumu', label: 'Kisumu City', latitude: -0.0917, longitude: 34.768 },
  { id: 'nairobi_cbd', label: 'Nairobi CBD', latitude: -1.2864, longitude: 36.8172 },
  { id: 'kilimani', label: 'Kilimani, Nairobi', latitude: -1.2896, longitude: 36.7831 },
  { id: 'westlands', label: 'Westlands, Nairobi', latitude: -1.2676, longitude: 36.8108 },
  { id: 'nakuru', label: 'Nakuru Town', latitude: -0.3031, longitude: 36.08 },
  { id: 'mombasa', label: 'Mombasa Town', latitude: -4.0435, longitude: 39.6682 },
  { id: 'eldoret', label: 'Eldoret Town', latitude: 0.5143, longitude: 35.2698 },
];

export const RADIUS_OPTIONS_KM = [2, 5, 10, 25, 50];

export const SERVICE_REQUEST_OPTIONS = [
  'Coffee & walk',
  'Dinner meetup',
  'Casual hangout',
  'Park / pet playdate',
  'City companion',
  'Event date',
];

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers between two GPS coordinates.
 */
export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function formatDistance(km: number): string {
  if (!Number.isFinite(km) || km < 0) return 'Distance unknown';
  if (km < 1) {
    return `${Math.max(50, Math.round(km * 1000))} m away`;
  }
  return `${km.toFixed(1)} km away`;
}

export function estimateEtaText(km: number): string {
  if (!Number.isFinite(km) || km < 0) return '';
  if (km <= 1.2) {
    const mins = Math.max(2, Math.round(km * 12));
    return `~${mins} min walk`;
  }
  const driveMins = Math.max(4, Math.round(km * 3));
  return `~${driveMins} min drive`;
}

export function findNearestPresetLabel(lat: number, lon: number): string {
  let closest = KENYA_LOCATION_PRESETS[0];
  let minDist = Infinity;
  for (const preset of KENYA_LOCATION_PRESETS) {
    const d = calculateDistanceKm(lat, lon, preset.latitude, preset.longitude);
    if (d < minDist) {
      minDist = d;
      closest = preset;
    }
  }
  return minDist <= 15 ? `Near ${closest.label}` : 'Current GPS location';
}

export function getBrowserLocation(): Promise<{
  latitude: number;
  longitude: number;
  label: string;
}> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('GPS location is not supported on this device. Choose a town below.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const latitude = Math.round(pos.coords.latitude * 100000) / 100000;
        const longitude = Math.round(pos.coords.longitude * 100000) / 100000;
        resolve({
          latitude,
          longitude,
          label: findNearestPresetLabel(latitude, longitude),
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('Location permission denied. Please choose your area from the list.'));
        } else {
          reject(new Error('Could not get GPS location right now. Please choose your area from the list.'));
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  });
}

export function formatTimeAgo(ts?: { toMillis?: () => number } | null): string {
  if (!ts || typeof ts.toMillis !== 'function') return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts.toMillis()) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}
