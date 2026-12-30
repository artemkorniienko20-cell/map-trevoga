import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import {
  ALERT_TYPE_META,
  EVENT_TYPE_META,
  TRACK_COLORS,
  type ActiveAlert,
  type AdminLevel,
  type AlertPreset,
  type AlertType,
  type AppStateSnapshot,
  type DataSourceMode,
  type EventType,
  type GlobalSpecialEvent,
  type MapEvent,
  type SpecialEventType,
} from '../../shared/types.js';
import { createAuthHelpers, type AuthConfig } from './auth.js';
import { createDatabase, type TrevogaDb } from './db.js';
import {
  getAllRegions,
  getChildrenOfOblast,
  getRegionById,
  getRegionsByLevel,
} from './regions.js';
import { syncFromAlertsInUa } from './services/alertsApiSync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface CreateAppOptions {
  dbPath?: string;
  auth: AuthConfig;
  envAlertsApiToken?: string;
  enableBackgroundTimers?: boolean;
}

export interface TrevogaServerInstance {
  app: express.Express;
  httpServer: http.Server;
  io: SocketIOServer;
  db: TrevogaDb;
  stopBackgroundTimers: () => void;
}

const VALID_ALERT_TYPES = new Set<AlertType>([
  'air_raid',
  'artillery_shelling',
  'urban_fights',
  'chemical',
  'nuclear',
  'occupied',
]);

const VALID_EVENT_TYPES = new Set<EventType>([
  'shahed',
  'jet_drone',
  'missile',
  'ballistic',
  'kab',
  'recon_drone',
  'explosion',
  'air_defense',
  'artillery',
  'fire',
  'other',
]);

export function createTrevogaServer(options: CreateAppOptions): TrevogaServerInstance {
  const db = createDatabase(options.dbPath);
  const auth = createAuthHelpers(options.auth);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: '*' },
  });

  function getSpecialEvent(): GlobalSpecialEvent | null {
    const raw = db.getSetting('specialEvent');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as GlobalSpecialEvent;
      if (!parsed || parsed.type === 'none') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function getSnapshot(): AppStateSnapshot {
    return {
      alerts: db.getActiveAlerts(),
      events: db.getActiveEvents(),
      settings: db.getAppSettings(options.envAlertsApiToken),
      specialEvent: getSpecialEvent(),
      onlineCount: io.engine.clientsCount,
      serverTime: Date.now(),
    };
  }

  function broadcastState(
    soundHint?: 'alert_on' | 'alert_off' | 'event_new' | 'victory' | 'new_war' | 'stop_special' | null
  ) {
    io.emit('state:sync', {
      ...getSnapshot(),
      soundHint: soundHint ?? null,
    });
  }

  io.on('connection', (socket) => {
    socket.emit('state:sync', { ...getSnapshot(), soundHint: null });
    io.emit('online:count', io.engine.clientsCount);

    socket.on('disconnect', () => {
      io.emit('online:count', io.engine.clientsCount);
    });
  });

  // --- Auth Routes ---
  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body || {};
    if (username === options.auth.username && password === options.auth.password) {
      const token = auth.signToken(username);
      res.json({ token, username });
      return;
    }
    res.status(401).json({ error: 'Невірний логін або пароль' });
  });

  app.get('/api/auth/me', auth.requireAdmin, (_req, res) => {
    res.json({ authenticated: true, username: options.auth.username });
  });

  // --- Public State & Regions ---
  app.get('/api/state', (_req, res) => {
    res.json(getSnapshot());
  });

  app.get('/api/regions', (req, res) => {
    const level = req.query.level as AdminLevel | undefined;
    if (level && ['oblast', 'raion', 'hromada'].includes(level)) {
      res.json(getRegionsByLevel(level));
      return;
    }
    res.json(getAllRegions());
  });

  app.get('/api/history', (req, res) => {
    const limit = req.query.limit ? Number(req.query.limit) : 150;
    const kind = typeof req.query.kind === 'string' ? req.query.kind : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    res.json(db.getHistory({ limit, kind, search }));
  });

  app.get('/api/presets', (_req, res) => {
    res.json(db.getPresets());
  });

  // --- Admin Alert Routes ---
  app.post('/api/alerts/toggle', auth.requireAdmin, (req, res) => {
    const { regionId, alertType = 'air_raid', forceState, comment, cascadeOblast } = req.body || {};
    if (!regionId || typeof regionId !== 'string') {
      res.status(400).json({ error: 'Не вказано regionId' });
      return;
    }
    if (!VALID_ALERT_TYPES.has(alertType)) {
      res.status(400).json({ error: 'Невідомий тип тривоги' });
      return;
    }

    const region = getRegionById(regionId);
    if (!region) {
      res.status(404).json({ error: 'Регіон не знайдено' });
      return;
    }

    const now = Date.now();
    const existing = db.getActiveAlert(regionId);
    const shouldActivate =
      forceState === 'on'
        ? true
        : forceState === 'off'
          ? false
          : !existing || existing.alertType !== alertType;

    const targetRegions = [region];
    if (cascadeOblast && region.level === 'oblast') {
      targetRegions.push(...getChildrenOfOblast(region.id, 'raion'));
    }

    if (shouldActivate) {
      for (const r of targetRegions) {
        const prev = db.getActiveAlert(r.id);
        const alert: ActiveAlert = {
          regionId: r.id,
          regionName: r.name,
          level: r.level,
          oblastId: r.oblastId ?? (r.level === 'oblast' ? r.id : null),
          raionId: r.raionId ?? (r.level === 'raion' ? r.id : null),
          alertType,
          startedAt: prev?.startedAt ?? now,
          source: 'manual',
          comment: comment || null,
        };
        db.upsertAlert(alert);
      }

      db.addHistory({
        kind: 'alert',
        action: 'started',
        regionId: region.id,
        regionName: region.name,
        alertType,
        title: `${ALERT_TYPE_META[alertType as AlertType].label}: ${region.name}`,
        details: comment || (cascadeOblast ? 'Каскадне ввімкнення по області' : null),
        createdAt: now,
      });

      broadcastState('alert_on');
      res.json({ active: true, regionId, alertType });
    } else {
      let durationSec: number | null = null;
      for (const r of targetRegions) {
        const removed = db.deleteAlert(r.id);
        if (removed && r.id === region.id) {
          durationSec = Math.max(0, Math.round((now - removed.startedAt) / 1000));
        }
      }

      db.addHistory({
        kind: 'alert',
        action: 'ended',
        regionId: region.id,
        regionName: region.name,
        alertType: existing?.alertType ?? alertType,
        title: `Відбій тривоги: ${region.name}`,
        details: null,
        durationSec,
        createdAt: now,
      });

      broadcastState('alert_off');
      res.json({ active: false, regionId, durationSec });
    }
  });

  app.post('/api/alerts/bulk', auth.requireAdmin, (req, res) => {
    const { action, alertType = 'air_raid', presetId, regionIds, comment } = req.body || {};
    const now = Date.now();

    if (action === 'all_off') {
      const removed = db.clearAllAlerts();
      if (removed.length > 0) {
        db.addHistory({
          kind: 'alert',
          action: 'bulk',
          title: `Відбій тривоги по всій Україні (знято: ${removed.length})`,
          details: comment || null,
          createdAt: now,
        });
      }
      broadcastState('alert_off');
      res.json({ cleared: removed.length });
      return;
    }

    if (action === 'all_on') {
      if (!VALID_ALERT_TYPES.has(alertType)) {
        res.status(400).json({ error: 'Невідомий тип тривоги' });
        return;
      }
      const oblasts = getRegionsByLevel('oblast');
      for (const o of oblasts) {
        const prev = db.getActiveAlert(o.id);
        db.upsertAlert({
          regionId: o.id,
          regionName: o.name,
          level: 'oblast',
          oblastId: o.id,
          raionId: null,
          alertType,
          startedAt: prev?.startedAt ?? now,
          source: 'manual',
          comment: comment || 'Масова тривога по всій Україні',
        });
      }
      db.addHistory({
        kind: 'alert',
        action: 'bulk',
        alertType,
        title: `${ALERT_TYPE_META[alertType as AlertType].label} по всій Україні`,
        details: comment || `Активовано для ${oblasts.length} регіонів`,
        createdAt: now,
      });
      broadcastState('alert_on');
      res.json({ activated: oblasts.length });
      return;
    }

    if (action === 'apply_preset') {
      const preset = db.getPreset(presetId);
      if (!preset) {
        res.status(404).json({ error: 'Пресет не знайдено' });
        return;
      }
      let count = 0;
      for (const id of preset.regionIds) {
        const r = getRegionById(id);
        if (!r) continue;
        const prev = db.getActiveAlert(r.id);
        db.upsertAlert({
          regionId: r.id,
          regionName: r.name,
          level: r.level,
          oblastId: r.oblastId ?? (r.level === 'oblast' ? r.id : null),
          raionId: r.raionId ?? (r.level === 'raion' ? r.id : null),
          alertType: preset.alertType,
          startedAt: prev?.startedAt ?? now,
          source: 'manual',
          comment: `Пресет: ${preset.name}`,
        });
        count++;
      }
      db.addHistory({
        kind: 'alert',
        action: 'bulk',
        alertType: preset.alertType,
        title: `Запущено сценарій «${preset.name}»`,
        details: `Активовано регіонів: ${count}`,
        createdAt: now,
      });
      broadcastState('alert_on');
      res.json({ activated: count, preset: preset.name });
      return;
    }

    if (action === 'set_regions' && Array.isArray(regionIds)) {
      let count = 0;
      for (const id of regionIds) {
        const r = getRegionById(id);
        if (!r) continue;
        const prev = db.getActiveAlert(r.id);
        db.upsertAlert({
          regionId: r.id,
          regionName: r.name,
          level: r.level,
          oblastId: r.oblastId ?? (r.level === 'oblast' ? r.id : null),
          raionId: r.raionId ?? (r.level === 'raion' ? r.id : null),
          alertType,
          startedAt: prev?.startedAt ?? now,
          source: 'manual',
          comment: comment || null,
        });
        count++;
      }
      db.addHistory({
        kind: 'alert',
        action: 'bulk',
        alertType,
        title: `Масова активація тривоги (${count} регіонів)`,
        details: comment || null,
        createdAt: now,
      });
      broadcastState('alert_on');
      res.json({ activated: count });
      return;
    }

    res.status(400).json({ error: 'Невідома масова дія' });
  });

  // --- Admin Event Routes ---
  app.post('/api/events', auth.requireAdmin, (req, res) => {
    const {
      type = 'shahed',
      title,
      description = '',
      lat,
      lng,
      heading = null,
      speedKmh = null,
      altitudeM = null,
      count = 1,
      color,
      routeLabel = '',
      regionId,
      regionName,
      ttlMinutes,
    } = req.body || {};

    if (!VALID_EVENT_TYPES.has(type)) {
      res.status(400).json({ error: 'Невідомий тип події/цілі' });
      return;
    }
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Координати lat та lng обовʼязкові' });
      return;
    }

    const now = Date.now();
    const meta = EVENT_TYPE_META[type as EventType];
    const ttlMs =
      ttlMinutes != null && Number(ttlMinutes) > 0 ? Number(ttlMinutes) * 60 * 1000 : null;
    const finalTitle = (typeof title === 'string' && title.trim()) || meta.label;
    const resolvedRegion = regionId ? getRegionById(regionId) : undefined;
    const trackNumber = db.nextTrackNumber();
    const assignedColor =
      typeof color === 'string' && color.trim()
        ? color.trim()
        : TRACK_COLORS[trackNumber % TRACK_COLORS.length];

    const finalHeading =
      heading != null && Number.isFinite(Number(heading))
        ? ((Number(heading) % 360) + 360) % 360
        : null;
    const finalSpeed =
      speedKmh != null && Number.isFinite(Number(speedKmh))
        ? Number(speedKmh)
        : meta.defaultSpeedKmh;
    const finalAlt =
      altitudeM != null && Number.isFinite(Number(altitudeM))
        ? Number(altitudeM)
        : meta.defaultAltitudeM;
    const finalCount = Math.max(1, Math.min(99, Math.round(Number(count) || 1)));

    const event: MapEvent = {
      id: `evt_${crypto.randomUUID().slice(0, 8)}`,
      trackNumber,
      type,
      title: finalTitle,
      description: String(description || '').trim(),
      lat,
      lng,
      heading: finalHeading,
      speedKmh: finalSpeed,
      altitudeM: finalAlt,
      count: finalCount,
      color: assignedColor,
      routeLabel: String(routeLabel || '').trim() || (resolvedRegion?.name ? `район ${resolvedRegion.name}` : ''),
      regionId: resolvedRegion?.id ?? regionId ?? null,
      regionName: resolvedRegion?.name ?? regionName ?? null,
      createdAt: now,
      expiresAt: ttlMs ? now + ttlMs : null,
    };

    db.insertEvent(event);
    db.addHistory({
      kind: 'event',
      action: 'created',
      regionId: event.regionId,
      regionName: event.regionName,
      eventType: event.type,
      title: `#${event.trackNumber} ${event.title}${event.count > 1 ? ` ×${event.count}` : ''}`,
      details: event.routeLabel || event.description || null,
      createdAt: now,
    });

    broadcastState('event_new');
    res.status(201).json(event);
  });

  app.patch('/api/events/:id', auth.requireAdmin, (req, res) => {
    const id = String(req.params.id);
    const patch: Partial<MapEvent> = {};
    const b = req.body || {};
    if (typeof b.lat === 'number' && Number.isFinite(b.lat)) patch.lat = b.lat;
    if (typeof b.lng === 'number' && Number.isFinite(b.lng)) patch.lng = b.lng;
    if (b.heading === null || (typeof b.heading === 'number' && Number.isFinite(b.heading))) {
      patch.heading = b.heading === null ? null : ((b.heading % 360) + 360) % 360;
    }
    if (typeof b.speedKmh === 'number' && Number.isFinite(b.speedKmh)) patch.speedKmh = b.speedKmh;
    if (typeof b.altitudeM === 'number' && Number.isFinite(b.altitudeM)) patch.altitudeM = b.altitudeM;
    if (typeof b.count === 'number' && Number.isFinite(b.count)) patch.count = Math.max(1, Math.round(b.count));
    if (typeof b.routeLabel === 'string') patch.routeLabel = b.routeLabel.trim();
    if (typeof b.description === 'string') patch.description = b.description.trim();

    const updated = db.updateEvent(id, patch);
    if (!updated) {
      res.status(404).json({ error: 'Ціль/подію не знайдено' });
      return;
    }
    broadcastState(null);
    res.json(updated);
  });

  app.delete('/api/events/:id', auth.requireAdmin, (req, res) => {
    const removed = db.deleteEvent(String(req.params.id));
    if (!removed) {
      res.status(404).json({ error: 'Подію не знайдено' });
      return;
    }
    db.addHistory({
      kind: 'event',
      action: 'deleted',
      regionId: removed.regionId,
      regionName: removed.regionName,
      eventType: removed.type,
      title: `Прибрано подію: ${removed.title}`,
      createdAt: Date.now(),
    });
    broadcastState(null);
    res.json({ deleted: true, id: removed.id });
  });

  app.delete('/api/events', auth.requireAdmin, (_req, res) => {
    const removed = db.clearAllEvents();
    if (removed.length > 0) {
      db.addHistory({
        kind: 'event',
        action: 'bulk',
        title: `Очищено всі події на карті (${removed.length})`,
        createdAt: Date.now(),
      });
    }
    broadcastState(null);
    res.json({ cleared: removed.length });
  });

  // --- Admin Presets ---
  app.post('/api/presets', auth.requireAdmin, (req, res) => {
    const { name, description = '', alertType = 'air_raid', level = 'oblast', regionIds } = req.body || {};
    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Назва пресету обовʼязкова' });
      return;
    }
    if (!Array.isArray(regionIds) || regionIds.length === 0) {
      res.status(400).json({ error: 'Потрібно обрати хоча б один регіон' });
      return;
    }
    const preset: AlertPreset = {
      id: `preset_${crypto.randomUUID().slice(0, 8)}`,
      name: name.trim(),
      description: String(description || '').trim(),
      alertType: VALID_ALERT_TYPES.has(alertType) ? alertType : 'air_raid',
      level,
      regionIds,
      createdAt: Date.now(),
    };
    db.upsertPreset(preset);
    res.status(201).json(preset);
  });

  app.delete('/api/presets/:id', auth.requireAdmin, (req, res) => {
    const ok = db.deletePreset(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Пресет не знайдено' });
      return;
    }
    res.json({ deleted: true });
  });

  // --- Admin Special Global Events (Victory / New War) ---
  app.post('/api/special-event', auth.requireAdmin, (req, res) => {
    const { type = 'none', title, description = '' } = req.body || {};
    if (!['none', 'victory', 'new_war'].includes(type)) {
      res.status(400).json({ error: 'Невідома глобальна подія' });
      return;
    }

    const now = Date.now();
    const specialType = type as SpecialEventType;

    if (specialType === 'none') {
      db.setSetting('specialEvent', '');
      db.addHistory({
        kind: 'system',
        action: 'ended',
        title: 'Глобальну подію завершено (звичайний режим)',
        createdAt: now,
      });
      broadcastState('stop_special');
      res.json({ specialEvent: null });
      return;
    }

    if (specialType === 'victory') {
      // Clear all alerts and targets for peaceful sky on victory
      db.clearAllAlerts();
      db.clearAllEvents();
      const ev: GlobalSpecialEvent = {
        type: 'victory',
        title: (typeof title === 'string' && title.trim()) || '🇺🇦 ПЕРЕМОГА УКРАЇНИ НАД РОСІЄЮ!',
        description:
          String(description || '').trim() ||
          'Усі тривоги скасовано. Мирне небо над усією Україною! Слава Україні!',
        triggeredAt: now,
      };
      db.setSetting('specialEvent', JSON.stringify(ev));
      db.addHistory({
        kind: 'system',
        action: 'started',
        title: ev.title,
        details: ev.description,
        createdAt: now,
      });
      broadcastState('victory');
      res.json({ specialEvent: ev });
      return;
    }

    // new_war
    const ev: GlobalSpecialEvent = {
      type: 'new_war',
      title: (typeof title === 'string' && title.trim()) || '⚔️ УВАГА: НОВА ВІЙНА!',
      description:
        String(description || '').trim() ||
        'Оголошено стан підвищеної небезпеки. Слідкуйте за сигналами тривоги та перейдіть в укриття!',
      triggeredAt: now,
    };
    db.setSetting('specialEvent', JSON.stringify(ev));
    db.addHistory({
      kind: 'system',
      action: 'started',
      title: ev.title,
      details: ev.description,
      createdAt: now,
    });
    broadcastState('new_war');
    res.json({ specialEvent: ev });
  });

  // --- Admin Settings & API Sync ---
  app.put('/api/settings', auth.requireAdmin, async (req, res) => {
    const { mode, apiToken, apiSyncIntervalSec } = req.body || {};
    if (mode && ['manual', 'api', 'hybrid'].includes(mode)) {
      db.setSetting('mode', mode as DataSourceMode);
    }
    if (typeof apiToken === 'string') {
      db.setSetting('apiToken', apiToken.trim());
    }
    if (apiSyncIntervalSec != null && Number(apiSyncIntervalSec) >= 10) {
      db.setSetting('apiSyncIntervalSec', String(Math.round(Number(apiSyncIntervalSec))));
    }

    if (mode === 'api' || mode === 'hybrid') {
      await syncFromAlertsInUa(db, options.envAlertsApiToken);
    }

    broadcastState(null);
    res.json(db.getAppSettings(options.envAlertsApiToken));
  });

  app.post('/api/settings/sync-now', auth.requireAdmin, async (_req, res) => {
    const result = await syncFromAlertsInUa(db, options.envAlertsApiToken);
    broadcastState(null);
    res.json({ ...result, settings: db.getAppSettings(options.envAlertsApiToken) });
  });

  // Serve built client in production
  const clientDistCandidates = [
    path.resolve(__dirname, '../../client/dist'),
    path.resolve(__dirname, '../../../../client/dist'),
    path.resolve(process.cwd(), 'client/dist'),
    path.resolve(process.cwd(), '../client/dist'),
  ];
  const clientDistPath = clientDistCandidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
  if (clientDistPath) {
    app.use(express.static(clientDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  // --- Background Timers (TTL Cleaner + API Sync) ---
  let ttlTimer: NodeJS.Timeout | null = null;
  let apiSyncTimer: NodeJS.Timeout | null = null;
  let lastApiPollAt = 0;

  if (options.enableBackgroundTimers !== false) {
    ttlTimer = setInterval(() => {
      const expired = db.deleteExpiredEvents(Date.now());
      if (expired.length > 0) {
        for (const ev of expired) {
          db.addHistory({
            kind: 'event',
            action: 'expired',
            regionId: ev.regionId,
            regionName: ev.regionName,
            eventType: ev.type,
            title: `Подія завершена (TTL): ${ev.title}`,
            createdAt: Date.now(),
          });
        }
        broadcastState(null);
      }
    }, 5_000);

    apiSyncTimer = setInterval(async () => {
      const settings = db.getAppSettings(options.envAlertsApiToken);
      if (settings.mode === 'manual') return;
      const now = Date.now();
      if (now - lastApiPollAt < settings.apiSyncIntervalSec * 1000) return;
      lastApiPollAt = now;
      await syncFromAlertsInUa(db, options.envAlertsApiToken);
      broadcastState(null);
    }, 5_000);
  }

  return {
    app,
    httpServer,
    io,
    db,
    stopBackgroundTimers: () => {
      if (ttlTimer) clearInterval(ttlTimer);
      if (apiSyncTimer) clearInterval(apiSyncTimer);
    },
  };
}
