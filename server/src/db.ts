import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type {
  ActiveAlert,
  AdminLevel,
  AlertPreset,
  AlertType,
  AppSettings,
  DataSourceMode,
  EventType,
  HistoryEntry,
  MapEvent,
} from '../../shared/types.js';
import { getOblastByName, getRegionsByLevel } from './regions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface TrevogaDb {
  raw: DatabaseSync;
  getActiveAlerts(): ActiveAlert[];
  getActiveAlert(regionId: string): ActiveAlert | undefined;
  upsertAlert(alert: ActiveAlert): void;
  deleteAlert(regionId: string): ActiveAlert | undefined;
  deleteAlertsBySource(source: 'manual' | 'api'): ActiveAlert[];
  clearAllAlerts(): ActiveAlert[];
  getActiveEvents(): MapEvent[];
  getEvent(id: string): MapEvent | undefined;
  nextTrackNumber(): number;
  insertEvent(event: MapEvent): void;
  updateEvent(id: string, patch: Partial<MapEvent>): MapEvent | undefined;
  deleteEvent(id: string): MapEvent | undefined;
  clearAllEvents(): MapEvent[];
  deleteExpiredEvents(now: number): MapEvent[];
  addHistory(entry: Omit<HistoryEntry, 'id'>): HistoryEntry;
  getHistory(opts?: { limit?: number; kind?: string; search?: string }): HistoryEntry[];
  getPresets(): AlertPreset[];
  getPreset(id: string): AlertPreset | undefined;
  upsertPreset(preset: AlertPreset): void;
  deletePreset(id: string): boolean;
  getSetting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
  getAppSettings(envToken: string | undefined): AppSettings;
  close(): void;
}

export function createDatabase(dbPath?: string): TrevogaDb {
  const finalPath = dbPath || path.resolve(__dirname, '../data/trevoga.db');
  if (finalPath !== ':memory:') {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true });
  }

  const db = new DatabaseSync(finalPath);
  db.exec(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS active_alerts (
      region_id TEXT PRIMARY KEY,
      region_name TEXT NOT NULL,
      level TEXT NOT NULL,
      oblast_id TEXT,
      raion_id TEXT,
      alert_type TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      comment TEXT
    );

    CREATE TABLE IF NOT EXISTS map_events (
      id TEXT PRIMARY KEY,
      track_number INTEGER NOT NULL DEFAULT 100,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      heading REAL,
      speed_kmh REAL,
      altitude_m REAL,
      count INTEGER NOT NULL DEFAULT 1,
      color TEXT NOT NULL DEFAULT '#14b8a6',
      route_label TEXT NOT NULL DEFAULT '',
      region_id TEXT,
      region_name TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS history_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      action TEXT NOT NULL,
      region_id TEXT,
      region_name TEXT,
      alert_type TEXT,
      event_type TEXT,
      title TEXT NOT NULL,
      details TEXT,
      duration_sec INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS presets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      alert_type TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'oblast',
      region_ids TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Safe migrations for existing trevoga.db
  const existingCols = (
    db.prepare(`PRAGMA table_info(map_events)`).all() as Array<{ name: string }>
  ).map((c) => c.name);
  const addColIfMissing = (name: string, def: string) => {
    if (!existingCols.includes(name)) {
      db.exec(`ALTER TABLE map_events ADD COLUMN ${name} ${def}`);
    }
  };
  addColIfMissing('track_number', 'INTEGER NOT NULL DEFAULT 100');
  addColIfMissing('heading', 'REAL');
  addColIfMissing('speed_kmh', 'REAL');
  addColIfMissing('altitude_m', 'REAL');
  addColIfMissing('count', 'INTEGER NOT NULL DEFAULT 1');
  addColIfMissing('color', "TEXT NOT NULL DEFAULT '#14b8a6'");
  addColIfMissing('route_label', "TEXT NOT NULL DEFAULT ''");

  // Seed default settings
  const initSetting = db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`);
  initSetting.run('mode', 'manual');
  initSetting.run('apiSyncIntervalSec', '20');
  initSetting.run('apiToken', '');
  initSetting.run('lastApiSyncAt', '');
  initSetting.run('lastApiError', '');
  initSetting.run('lastTrackNumber', '100');

  // Seed default presets if empty
  const presetCountRow = db.prepare(`SELECT COUNT(*) as cnt FROM presets`).get() as { cnt: number };
  if (presetCountRow.cnt === 0) {
    const allOblastIds = getRegionsByLevel('oblast').map((o) => o.id);
    const eastCenterNames = [
      'Харківська',
      'Донецька',
      'Луганська',
      'Дніпропетровська',
      'Запорізька',
      'Полтавська',
      'Сумська',
      'Чернігівська',
      'Кіровоградська',
      'Черкаська',
    ];
    const southNames = ['Одеська', 'Миколаївська', 'Херсонська', 'Запорізька', 'Крим'];

    const resolveIds = (names: string[]) =>
      names
        .map((n) => getOblastByName(n)?.id)
        .filter((id): id is string => Boolean(id));

    const insertPreset = db.prepare(
      `INSERT INTO presets (id, name, description, alert_type, level, region_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    const now = Date.now();
    insertPreset.run(
      'preset_all_ukraine',
      'Тривога по всій Україні',
      'Повітряна тривога на території всіх областей (зліт МіГ-31К / масована атака)',
      'air_raid',
      'oblast',
      JSON.stringify(allOblastIds),
      now
    );
    insertPreset.run(
      'preset_east_center',
      'Загроза балістики: Схід і Центр',
      'Східні, північно-східні та центральні області України',
      'air_raid',
      'oblast',
      JSON.stringify(resolveIds(eastCenterNames)),
      now
    );
    insertPreset.run(
      'preset_south_sea',
      'Загроза з Чорного моря: Південь',
      'Південні області України',
      'air_raid',
      'oblast',
      JSON.stringify(resolveIds(southNames)),
      now
    );
  }

  const mapAlertRow = (row: Record<string, unknown>): ActiveAlert => ({
    regionId: String(row.region_id),
    regionName: String(row.region_name),
    level: row.level as AdminLevel,
    oblastId: (row.oblast_id as string | null) ?? null,
    raionId: (row.raion_id as string | null) ?? null,
    alertType: row.alert_type as AlertType,
    startedAt: Number(row.started_at),
    source: (row.source as 'manual' | 'api') || 'manual',
    comment: (row.comment as string | null) ?? null,
  });

  const mapEventRow = (row: Record<string, unknown>): MapEvent => ({
    id: String(row.id),
    trackNumber: Number(row.track_number ?? 100),
    type: row.type as EventType,
    title: String(row.title),
    description: String(row.description || ''),
    lat: Number(row.lat),
    lng: Number(row.lng),
    heading: row.heading != null ? Number(row.heading) : null,
    speedKmh: row.speed_kmh != null ? Number(row.speed_kmh) : null,
    altitudeM: row.altitude_m != null ? Number(row.altitude_m) : null,
    count: Math.max(1, Number(row.count ?? 1)),
    color: String(row.color || '#14b8a6'),
    routeLabel: String(row.route_label || ''),
    regionId: (row.region_id as string | null) ?? null,
    regionName: (row.region_name as string | null) ?? null,
    createdAt: Number(row.created_at),
    expiresAt: row.expires_at != null ? Number(row.expires_at) : null,
  });

  const mapHistoryRow = (row: Record<string, unknown>): HistoryEntry => ({
    id: Number(row.id),
    kind: row.kind as HistoryEntry['kind'],
    action: row.action as HistoryEntry['action'],
    regionId: (row.region_id as string | null) ?? null,
    regionName: (row.region_name as string | null) ?? null,
    alertType: (row.alert_type as AlertType | null) ?? null,
    eventType: (row.event_type as EventType | null) ?? null,
    title: String(row.title),
    details: (row.details as string | null) ?? null,
    durationSec: row.duration_sec != null ? Number(row.duration_sec) : null,
    createdAt: Number(row.created_at),
  });

  return {
    raw: db,

    getActiveAlerts() {
      const rows = db.prepare(`SELECT * FROM active_alerts ORDER BY started_at DESC`).all() as Record<string, unknown>[];
      return rows.map(mapAlertRow);
    },

    getActiveAlert(regionId: string) {
      const row = db.prepare(`SELECT * FROM active_alerts WHERE region_id = ?`).get(regionId) as Record<string, unknown> | undefined;
      return row ? mapAlertRow(row) : undefined;
    },

    upsertAlert(alert: ActiveAlert) {
      db.prepare(
        `INSERT INTO active_alerts (region_id, region_name, level, oblast_id, raion_id, alert_type, started_at, source, comment)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(region_id) DO UPDATE SET
           region_name = excluded.region_name,
           level = excluded.level,
           oblast_id = excluded.oblast_id,
           raion_id = excluded.raion_id,
           alert_type = excluded.alert_type,
           source = excluded.source,
           comment = excluded.comment`
      ).run(
        alert.regionId,
        alert.regionName,
        alert.level,
        alert.oblastId ?? null,
        alert.raionId ?? null,
        alert.alertType,
        alert.startedAt,
        alert.source,
        alert.comment ?? null
      );
    },

    deleteAlert(regionId: string) {
      const existing = this.getActiveAlert(regionId);
      if (existing) {
        db.prepare(`DELETE FROM active_alerts WHERE region_id = ?`).run(regionId);
      }
      return existing;
    },

    deleteAlertsBySource(source: 'manual' | 'api') {
      const rows = db.prepare(`SELECT * FROM active_alerts WHERE source = ?`).all(source) as Record<string, unknown>[];
      db.prepare(`DELETE FROM active_alerts WHERE source = ?`).run(source);
      return rows.map(mapAlertRow);
    },

    clearAllAlerts() {
      const existing = this.getActiveAlerts();
      db.prepare(`DELETE FROM active_alerts`).run();
      return existing;
    },

    getActiveEvents() {
      const rows = db.prepare(`SELECT * FROM map_events ORDER BY created_at DESC`).all() as Record<string, unknown>[];
      return rows.map(mapEventRow);
    },

    getEvent(id: string) {
      const row = db.prepare(`SELECT * FROM map_events WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
      return row ? mapEventRow(row) : undefined;
    },

    nextTrackNumber() {
      const cur = Number(this.getSetting('lastTrackNumber') || '100');
      const next = (Number.isFinite(cur) ? cur : 100) + 1;
      this.setSetting('lastTrackNumber', String(next));
      return next;
    },

    insertEvent(event: MapEvent) {
      db.prepare(
        `INSERT INTO map_events (
          id, track_number, type, title, description, lat, lng,
          heading, speed_kmh, altitude_m, count, color, route_label,
          region_id, region_name, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        event.id,
        event.trackNumber,
        event.type,
        event.title,
        event.description,
        event.lat,
        event.lng,
        event.heading ?? null,
        event.speedKmh ?? null,
        event.altitudeM ?? null,
        event.count ?? 1,
        event.color,
        event.routeLabel || '',
        event.regionId ?? null,
        event.regionName ?? null,
        event.createdAt,
        event.expiresAt ?? null
      );
    },

    updateEvent(id: string, patch: Partial<MapEvent>) {
      const existing = this.getEvent(id);
      if (!existing) return undefined;
      const merged: MapEvent = { ...existing, ...patch, id };
      db.prepare(
        `UPDATE map_events SET
          type = ?, title = ?, description = ?, lat = ?, lng = ?,
          heading = ?, speed_kmh = ?, altitude_m = ?, count = ?,
          color = ?, route_label = ?, region_id = ?, region_name = ?,
          expires_at = ?
         WHERE id = ?`
      ).run(
        merged.type,
        merged.title,
        merged.description,
        merged.lat,
        merged.lng,
        merged.heading ?? null,
        merged.speedKmh ?? null,
        merged.altitudeM ?? null,
        merged.count,
        merged.color,
        merged.routeLabel,
        merged.regionId ?? null,
        merged.regionName ?? null,
        merged.expiresAt ?? null,
        id
      );
      return merged;
    },

    deleteEvent(id: string) {
      const existing = this.getEvent(id);
      if (existing) {
        db.prepare(`DELETE FROM map_events WHERE id = ?`).run(id);
      }
      return existing;
    },

    clearAllEvents() {
      const existing = this.getActiveEvents();
      db.prepare(`DELETE FROM map_events`).run();
      return existing;
    },

    deleteExpiredEvents(now: number) {
      const rows = db
        .prepare(`SELECT * FROM map_events WHERE expires_at IS NOT NULL AND expires_at <= ?`)
        .all(now) as Record<string, unknown>[];
      if (rows.length > 0) {
        db.prepare(`DELETE FROM map_events WHERE expires_at IS NOT NULL AND expires_at <= ?`).run(now);
      }
      return rows.map(mapEventRow);
    },

    addHistory(entry: Omit<HistoryEntry, 'id'>) {
      const res = db
        .prepare(
          `INSERT INTO history_log (kind, action, region_id, region_name, alert_type, event_type, title, details, duration_sec, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entry.kind,
          entry.action,
          entry.regionId ?? null,
          entry.regionName ?? null,
          entry.alertType ?? null,
          entry.eventType ?? null,
          entry.title,
          entry.details ?? null,
          entry.durationSec ?? null,
          entry.createdAt
        );
      return { ...entry, id: Number(res.lastInsertRowid) };
    },

    getHistory(opts = {}) {
      const limit = Math.min(Math.max(opts.limit || 150, 1), 500);
      const clauses: string[] = [];
      const params: (string | number)[] = [];
      if (opts.kind && opts.kind !== 'all') {
        clauses.push(`kind = ?`);
        params.push(opts.kind);
      }
      if (opts.search && opts.search.trim()) {
        clauses.push(`(LOWER(title) LIKE ? OR LOWER(COALESCE(region_name, '')) LIKE ? OR LOWER(COALESCE(details, '')) LIKE ?)`);
        const like = `%${opts.search.trim().toLowerCase()}%`;
        params.push(like, like, like);
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      params.push(limit);
      const rows = db
        .prepare(`SELECT * FROM history_log ${where} ORDER BY created_at DESC, id DESC LIMIT ?`)
        .all(...params) as Record<string, unknown>[];
      return rows.map(mapHistoryRow);
    },

    getPresets() {
      const rows = db.prepare(`SELECT * FROM presets ORDER BY created_at ASC`).all() as Record<string, unknown>[];
      return rows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        description: String(row.description || ''),
        alertType: row.alert_type as AlertType,
        level: (row.level as AdminLevel) || 'oblast',
        regionIds: JSON.parse(String(row.region_ids || '[]')),
        createdAt: Number(row.created_at),
      }));
    },

    getPreset(id: string) {
      const row = db.prepare(`SELECT * FROM presets WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
      if (!row) return undefined;
      return {
        id: String(row.id),
        name: String(row.name),
        description: String(row.description || ''),
        alertType: row.alert_type as AlertType,
        level: (row.level as AdminLevel) || 'oblast',
        regionIds: JSON.parse(String(row.region_ids || '[]')),
        createdAt: Number(row.created_at),
      };
    },

    upsertPreset(preset: AlertPreset) {
      db.prepare(
        `INSERT INTO presets (id, name, description, alert_type, level, region_ids, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           description = excluded.description,
           alert_type = excluded.alert_type,
           level = excluded.level,
           region_ids = excluded.region_ids`
      ).run(
        preset.id,
        preset.name,
        preset.description,
        preset.alertType,
        preset.level,
        JSON.stringify(preset.regionIds),
        preset.createdAt
      );
    },

    deletePreset(id: string) {
      const res = db.prepare(`DELETE FROM presets WHERE id = ?`).run(id);
      return Number(res.changes) > 0;
    },

    getSetting(key: string) {
      const row = db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as { value: string } | undefined;
      return row?.value;
    },

    setSetting(key: string, value: string) {
      db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
        key,
        value
      );
    },

    getAppSettings(envToken: string | undefined): AppSettings {
      const mode = (this.getSetting('mode') as DataSourceMode) || 'manual';
      const dbToken = this.getSetting('apiToken') || '';
      const apiSyncIntervalSec = Number(this.getSetting('apiSyncIntervalSec') || '20');
      const lastSyncRaw = this.getSetting('lastApiSyncAt');
      const lastErrRaw = this.getSetting('lastApiError');
      return {
        mode,
        apiTokenConfigured: Boolean(dbToken || envToken),
        apiSyncIntervalSec: Number.isFinite(apiSyncIntervalSec) ? apiSyncIntervalSec : 20,
        lastApiSyncAt: lastSyncRaw ? Number(lastSyncRaw) : null,
        lastApiError: lastErrRaw || null,
      };
    },

    close() {
      db.close();
    },
  };
}
