import type {
  AdminLevel,
  AlertPreset,
  AlertType,
  AppSettings,
  AppStateSnapshot,
  DataSourceMode,
  EventType,
  GlobalSpecialEvent,
  HistoryEntry,
  MapEvent,
  RegionMeta,
  SpecialEventType,
} from '../../../shared/types';

const TOKEN_KEY = 'trevoga_admin_token';

export function getAdminToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAdminToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getAdminToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && url !== '/api/auth/login') {
      setAdminToken(null);
    }
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  login: (username: string, password: string) =>
    request<{ token: string; username: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  me: () => request<{ authenticated: boolean; username: string }>('/api/auth/me'),

  getState: () => request<AppStateSnapshot>('/api/state'),

  getRegions: (level?: AdminLevel) =>
    request<RegionMeta[]>(level ? `/api/regions?level=${level}` : '/api/regions'),

  getHistory: (params?: { kind?: string; search?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.kind) qs.set('kind', params.kind);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit) qs.set('limit', String(params.limit));
    return request<HistoryEntry[]>(`/api/history?${qs.toString()}`);
  },

  getPresets: () => request<AlertPreset[]>('/api/presets'),

  toggleAlert: (payload: {
    regionId: string;
    alertType: AlertType;
    forceState?: 'on' | 'off';
    comment?: string;
    cascadeOblast?: boolean;
  }) =>
    request<{ active: boolean; regionId: string }>('/api/alerts/toggle', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  bulkAlert: (payload: {
    action: 'all_on' | 'all_off' | 'apply_preset' | 'set_regions';
    alertType?: AlertType;
    presetId?: string;
    regionIds?: string[];
    comment?: string;
  }) =>
    request<Record<string, unknown>>('/api/alerts/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createEvent: (payload: {
    type: EventType;
    title: string;
    description: string;
    lat: number;
    lng: number;
    heading?: number | null;
    speedKmh?: number | null;
    altitudeM?: number | null;
    count?: number;
    color?: string;
    routeLabel?: string;
    regionId?: string | null;
    regionName?: string | null;
    ttlMinutes: number | null;
  }) =>
    request<MapEvent>('/api/events', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateEvent: (id: string, patch: Partial<MapEvent>) =>
    request<MapEvent>(`/api/events/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteEvent: (id: string) =>
    request<{ deleted: boolean }>(`/api/events/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  clearEvents: () =>
    request<{ cleared: number }>('/api/events', {
      method: 'DELETE',
    }),

  createPreset: (payload: {
    name: string;
    description: string;
    alertType: AlertType;
    level: AdminLevel;
    regionIds: string[];
  }) =>
    request<AlertPreset>('/api/presets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deletePreset: (id: string) =>
    request<{ deleted: boolean }>(`/api/presets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  updateSettings: (payload: {
    mode?: DataSourceMode;
    apiToken?: string;
    apiSyncIntervalSec?: number;
  }) =>
    request<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  syncNow: () =>
    request<{ syncedCount: number; error: string | null; settings: AppSettings }>(
      '/api/settings/sync-now',
      { method: 'POST' }
    ),

  triggerSpecialEvent: (payload: {
    type: SpecialEventType;
    title?: string;
    description?: string;
  }) =>
    request<{ specialEvent: GlobalSpecialEvent | null }>('/api/special-event', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
