import type { ActiveAlert, AlertType } from '../../../shared/types.js';
import type { TrevogaDb } from '../db.js';
import { findRegionByName, getOblastByName } from '../regions.js';

interface ExternalAlertItem {
  id: number;
  location_title?: string;
  location_type?: string;
  location_oblast?: string;
  alert_type?: string;
  started_at?: string;
}

function mapExternalAlertType(type?: string): AlertType {
  switch (type) {
    case 'artillery_shelling':
      return 'artillery_shelling';
    case 'urban_fights':
      return 'urban_fights';
    case 'chemical':
      return 'chemical';
    case 'nuclear':
      return 'nuclear';
    default:
      return 'air_raid';
  }
}

export async function syncFromAlertsInUa(
  db: TrevogaDb,
  envToken: string | undefined
): Promise<{ syncedCount: number; error: string | null }> {
  const mode = db.getSetting('mode') || 'manual';
  if (mode === 'manual') {
    return { syncedCount: 0, error: null };
  }

  const token = db.getSetting('apiToken') || envToken || '';
  if (!token) {
    const err = 'Не задано токен alerts.in.ua (ALERTS_API_TOKEN)';
    db.setSetting('lastApiError', err);
    return { syncedCount: 0, error: err };
  }

  try {
    const res = await fetch('https://api.alerts.in.ua/v1/alerts/active.json', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} від api.alerts.in.ua`);
    }

    const payload = (await res.json()) as { alerts?: ExternalAlertItem[] };
    const externalAlerts = Array.isArray(payload.alerts) ? payload.alerts : [];

    // Clear previous API-sourced alerts (in 'api' mode also clear manual, in 'hybrid' keep manual)
    if (mode === 'api') {
      db.clearAllAlerts();
    } else {
      db.deleteAlertsBySource('api');
    }

    const existingManualIds = new Set(
      db
        .getActiveAlerts()
        .filter((a) => a.source === 'manual')
        .map((a) => a.regionId)
    );

    let syncedCount = 0;
    for (const item of externalAlerts) {
      const title = item.location_title || item.location_oblast || '';
      if (!title) continue;

      let matched =
        item.location_type === 'oblast'
          ? getOblastByName(title)
          : item.location_type === 'raion'
            ? findRegionByName(title, 'raion')
            : item.location_type === 'hromada'
              ? findRegionByName(title, 'hromada')
              : getOblastByName(title) || findRegionByName(title);

      if (!matched && item.location_oblast) {
        matched = getOblastByName(item.location_oblast);
      }
      if (!matched) continue;
      if (mode === 'hybrid' && existingManualIds.has(matched.id)) continue;

      const startedAt = item.started_at ? Date.parse(item.started_at) || Date.now() : Date.now();
      const alert: ActiveAlert = {
        regionId: matched.id,
        regionName: matched.name,
        level: matched.level,
        oblastId: matched.oblastId ?? (matched.level === 'oblast' ? matched.id : null),
        raionId: matched.raionId ?? (matched.level === 'raion' ? matched.id : null),
        alertType: mapExternalAlertType(item.alert_type),
        startedAt,
        source: 'api',
        comment: 'Синхронізовано з alerts.in.ua',
      };
      db.upsertAlert(alert);
      syncedCount++;
    }

    db.setSetting('lastApiSyncAt', String(Date.now()));
    db.setSetting('lastApiError', '');
    return { syncedCount, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    db.setSetting('lastApiError', message);
    return { syncedCount: 0, error: message };
  }
}
