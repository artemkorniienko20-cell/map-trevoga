export type AdminLevel = 'oblast' | 'raion' | 'hromada';

export type AlertType =
  | 'air_raid'
  | 'artillery_shelling'
  | 'urban_fights'
  | 'chemical'
  | 'nuclear'
  | 'occupied';

export type EventType =
  | 'shahed'
  | 'jet_drone'
  | 'missile'
  | 'ballistic'
  | 'kab'
  | 'recon_drone'
  | 'explosion'
  | 'air_defense'
  | 'artillery'
  | 'fire'
  | 'other';

export type DataSourceMode = 'manual' | 'api' | 'hybrid';

export type SpecialEventType = 'none' | 'victory' | 'new_war';

export interface GlobalSpecialEvent {
  type: SpecialEventType;
  title: string;
  description: string;
  triggeredAt: number;
}

export interface RegionMeta {
  id: string;
  name: string;
  level: AdminLevel;
  oblastId?: string;
  oblastName?: string;
  raionId?: string;
  raionName?: string;
  center?: [number, number]; // [lng, lat]
}

export interface ActiveAlert {
  regionId: string;
  regionName: string;
  level: AdminLevel;
  oblastId?: string | null;
  raionId?: string | null;
  alertType: AlertType;
  startedAt: number; // epoch ms
  source: 'manual' | 'api';
  comment?: string | null;
}

export interface MapEvent {
  id: string;
  trackNumber: number; // e.g. 101, 102...
  type: EventType;
  title: string;
  description: string;
  lat: number;
  lng: number;
  heading: number | null; // 0-359 degrees (0 = North, 90 = East)
  speedKmh: number | null; // e.g. 185 for shahed, 450 jet, 850 missile
  altitudeM: number | null; // e.g. 900
  count: number; // group size e.g. 1, 2, 3
  color: string; // distinct track hex color
  routeLabel: string; // e.g. "Брянська обл. → Полісся"
  regionId?: string | null;
  regionName?: string | null;
  createdAt: number; // epoch ms
  expiresAt: number | null; // epoch ms or null
}

export interface HistoryEntry {
  id: number;
  kind: 'alert' | 'event' | 'system';
  action: 'started' | 'ended' | 'created' | 'deleted' | 'expired' | 'bulk';
  regionId?: string | null;
  regionName?: string | null;
  alertType?: AlertType | null;
  eventType?: EventType | null;
  title: string;
  details?: string | null;
  durationSec?: number | null;
  createdAt: number;
}

export interface AlertPreset {
  id: string;
  name: string;
  description: string;
  alertType: AlertType;
  regionIds: string[];
  level: AdminLevel;
  createdAt: number;
}

export interface AppSettings {
  mode: DataSourceMode;
  apiTokenConfigured: boolean;
  apiSyncIntervalSec: number;
  lastApiSyncAt: number | null;
  lastApiError: string | null;
}

export interface AppStateSnapshot {
  alerts: ActiveAlert[];
  events: MapEvent[];
  settings: AppSettings;
  specialEvent: GlobalSpecialEvent | null;
  onlineCount: number;
  serverTime: number;
}

export const TRACK_COLORS = [
  '#14b8a6', // teal
  '#2563eb', // royal blue
  '#ec4899', // magenta
  '#9333ea', // purple
  '#b47b4e', // bronze/amber
  '#0ea5e9', // sky blue
  '#f97316', // orange
  '#ef4444', // red
];

export const ALERT_TYPE_META: Record<
  AlertType,
  { label: string; shortLabel: string; color: string; fillOpacity: number; description: string }
> = {
  air_raid: {
    label: 'Повітряна тривога',
    shortLabel: 'Повітряна',
    color: '#ef4444',
    fillOpacity: 0.24,
    description: 'Загроза ракетного або авіаційного удару',
  },
  artillery_shelling: {
    label: 'Загроза артобстрілу',
    shortLabel: 'Артобстріл',
    color: '#eab308',
    fillOpacity: 0.22,
    description: 'Загроза артилерійського обстрілу / прифронтова загроза',
  },
  urban_fights: {
    label: 'Вуличні бої',
    shortLabel: 'Вуличні бої',
    color: '#f97316',
    fillOpacity: 0.25,
    description: 'Активні бойові дії в межах населеного пункту',
  },
  chemical: {
    label: 'Хімічна загроза',
    shortLabel: 'Хімічна',
    color: '#84cc16',
    fillOpacity: 0.24,
    description: 'Загроза хімічного ураження',
  },
  nuclear: {
    label: 'Ядерна тривога',
    shortLabel: 'Ядерна',
    color: '#c026d3',
    fillOpacity: 0.3,
    description: 'Загроза ядерного удару або радіаційного зараження',
  },
  occupied: {
    label: 'Окупована територія',
    shortLabel: 'Окупована',
    color: '#991b1b',
    fillOpacity: 0.36,
    description: 'Тимчасово окупована територія України',
  },
};

export const EVENT_TYPE_META: Record<
  EventType,
  {
    label: string;
    color: string;
    emoji: string;
    defaultSpeedKmh: number | null;
    defaultAltitudeM: number | null;
    isAerial: boolean;
  }
> = {
  shahed: {
    label: 'Шахед',
    color: '#14b8a6',
    emoji: '🛩️',
    defaultSpeedKmh: 185,
    defaultAltitudeM: 600,
    isAerial: true,
  },
  jet_drone: {
    label: 'Реактивний',
    color: '#ec4899',
    emoji: '✈️',
    defaultSpeedKmh: 450,
    defaultAltitudeM: 900,
    isAerial: true,
  },
  missile: {
    label: 'Крилата ракета',
    color: '#ef4444',
    emoji: '🚀',
    defaultSpeedKmh: 850,
    defaultAltitudeM: 300,
    isAerial: true,
  },
  ballistic: {
    label: 'Балістика',
    color: '#dc2626',
    emoji: '☄️',
    defaultSpeedKmh: 3600,
    defaultAltitudeM: 15000,
    isAerial: true,
  },
  kab: {
    label: 'КАБ',
    color: '#f97316',
    emoji: '💣',
    defaultSpeedKmh: 650,
    defaultAltitudeM: 4000,
    isAerial: true,
  },
  recon_drone: {
    label: 'Розвіддрон',
    color: '#9333ea',
    emoji: '📡',
    defaultSpeedKmh: 110,
    defaultAltitudeM: 2500,
    isAerial: true,
  },
  explosion: {
    label: 'Вибух',
    color: '#ef4444',
    emoji: '💥',
    defaultSpeedKmh: null,
    defaultAltitudeM: null,
    isAerial: false,
  },
  air_defense: {
    label: 'Робота ППО',
    color: '#38bdf8',
    emoji: '🛡️',
    defaultSpeedKmh: null,
    defaultAltitudeM: null,
    isAerial: false,
  },
  artillery: {
    label: 'Артобстріл',
    color: '#fb923c',
    emoji: '🔥',
    defaultSpeedKmh: null,
    defaultAltitudeM: null,
    isAerial: false,
  },
  fire: {
    label: 'Пожежа',
    color: '#f59e0b',
    emoji: '🔥',
    defaultSpeedKmh: null,
    defaultAltitudeM: null,
    isAerial: false,
  },
  other: {
    label: 'Ціль',
    color: '#64748b',
    emoji: '⚠️',
    defaultSpeedKmh: 200,
    defaultAltitudeM: null,
    isAerial: true,
  },
};
