/**
 * Geographic bounds and major cities of Samara Oblast (Самарская область).
 */
export const SAMARA_OBLAST_BOUNDS = {
  minLat: 51.75,
  maxLat: 54.70,
  minLon: 47.90,
  maxLon: 52.55
};

export const SAMARA_CITIES = [
  { id: 'samara', name: 'Самара', lat: 53.1959, lon: 50.1002 },
  { id: 'tolyatti', name: 'Тольятти', lat: 53.5078, lon: 49.4204 },
  { id: 'syzran', name: 'Сызрань', lat: 53.1557, lon: 48.4681 },
  { id: 'novokuybyshevsk', name: 'Новокуйбышевск', lat: 53.0996, lon: 49.9477 },
  { id: 'chapaevsk', name: 'Чапаевск', lat: 52.9770, lon: 49.7086 },
  { id: 'zhigulevsk', name: 'Жигулёвск', lat: 53.3978, lon: 49.4962 },
  { id: 'kinel', name: 'Кинель', lat: 53.2253, lon: 50.6211 }
];

/**
 * Checks whether the given coordinates lie within Samara Oblast bounds.
 */
export function isInsideSamaraOblast(lat, lon) {
  if (typeof lat !== 'number' || typeof lon !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;

  return (
    lat >= SAMARA_OBLAST_BOUNDS.minLat &&
    lat <= SAMARA_OBLAST_BOUNDS.maxLat &&
    lon >= SAMARA_OBLAST_BOUNDS.minLon &&
    lon <= SAMARA_OBLAST_BOUNDS.maxLon
  );
}
