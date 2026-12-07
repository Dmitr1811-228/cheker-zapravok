export type OperationalStatus =
  | 'WORKING'
  | 'LIKELY_WORKING'
  | 'UNKNOWN'
  | 'LIKELY_CLOSED'
  | 'CLOSED';

export type ReportStatus = 'WORKING' | 'CLOSED' | 'NO_FUEL' | 'QUEUE';

export interface Station {
  id: string;
  name: string;
  brand?: string;
  address?: string;
  lat: number;
  lon: number;
  distanceMeters: number;
  status: OperationalStatus;
  confidence: number;
  reasons: string[];
  fuels: string[];
  openingHours?: string;
  is24h?: boolean;
  lastUpdated?: string;
  sources?: string[];
  rating?: number | null;
  ratingCount?: number;
  ratingSource?: string;
  yandexMapsUrl?: string;
  fuelUnverified?: boolean;
  driveTimeMinutes?: number | null;
  routeDistanceMeters?: number | null;
  trafficNote?: string;
}

export interface NearbyResponse {
  stations: Station[];
  total: number;
  center: {
    lat: number;
    lon: number;
  };
  radiusMeters: number;
  generatedAt?: string;
}

export interface ReportPayload {
  status: ReportStatus;
  fuelType?: string;
  rating?: number;
  comment?: string;
  lat?: number;
  lon?: number;
}

export interface ReportResponse {
  ok: boolean;
  stationId: string;
  updatedStatus?: OperationalStatus;
  confidence?: number;
  updatedRating?: number | null;
  updatedRatingCount?: number;
  message?: string;
}

export interface CityPreset {
  id: string;
  label: string;
  lat: number;
  lon: number;
}
