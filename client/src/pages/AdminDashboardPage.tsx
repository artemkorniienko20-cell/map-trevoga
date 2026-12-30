import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  Eye,
  Flame,
  LogOut,
  Moon,
  Plus,
  Radar,
  RefreshCw,
  Settings,
  Shield,
  Sun,
  Trash2,
  Trophy,
  Users,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  ALERT_TYPE_META,
  EVENT_TYPE_META,
  TRACK_COLORS,
  type AdminLevel,
  type AlertPreset,
  type AlertType,
  type DataSourceMode,
  type EventType,
  type RegionMeta,
} from '../../../shared/types';
import { NeboskhylMap, type MapLayerOptions } from '../components/NeboskhylMap';
import { useLiveState } from '../hooks/useLiveState';
import { api, setAdminToken } from '../services/api';
import { formatDuration, formatRemainingTtl, formatTimeShort } from '../utils/format';
import { bearingDeg, compassLabel } from '../utils/geoMath';
import { playVictoryAnthem, stopAllSounds } from '../utils/sound';
import { getTargetSvgMarkup } from '../utils/targetIcons';

interface AdminDashboardPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onLogout: () => void;
}

const ADMIN_MAP_LAYERS: MapLayerOptions = {
  showAlerts: true,
  showForecast: true,
  deadReckoning: true,
  simplifiedTargets: false,
  autoZoomTarget: false,
};

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({
  theme,
  onToggleTheme,
  onLogout,
}) => {
  const [level, setLevel] = useState<AdminLevel>('raion');
  const [tab, setTab] = useState<'targets' | 'alerts' | 'special' | 'presets' | 'settings'>('targets');
  const [specialDesc, setSpecialDesc] = useState('');
  const [selectedAlertType, setSelectedAlertType] = useState<AlertType>('air_raid');
  const [cascadeOblast, setCascadeOblast] = useState<boolean>(false);
  const [regionSearch, setRegionSearch] = useState('');
  const [allRegions, setAllRegions] = useState<RegionMeta[]>([]);
  const [presets, setPresets] = useState<AlertPreset[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [resetViewNonce, setResetViewNonce] = useState(0);
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null);

  // Target / Event launch form
  const [pendingPoint, setPendingPoint] = useState<{
    lat: number;
    lng: number;
    region?: RegionMeta;
  } | null>(null);
  const [eventType, setEventType] = useState<EventType>('shahed');
  const [heading, setHeading] = useState<number>(270);
  const [hasHeading, setHasHeading] = useState<boolean>(true);
  const [speedKmh, setSpeedKmh] = useState<string>('185');
  const [altitudeM, setAltitudeM] = useState<string>('600');
  const [count, setCount] = useState<string>('1');
  const [routeLabel, setRouteLabel] = useState<string>('');
  const [eventDesc, setEventDesc] = useState<string>('');
  const [eventTtl, setEventTtl] = useState<string>('30');
  const [trackColor, setTrackColor] = useState<string>(TRACK_COLORS[0]);

  // Preset form
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');

  // Settings form
  const [modeDraft, setModeDraft] = useState<DataSourceMode>('manual');
  const [tokenDraft, setTokenDraft] = useState('');
  const [intervalDraft, setIntervalDraft] = useState('20');
  const [syncing, setSyncing] = useState(false);

  const { alerts, events, specialEvent, settings, onlineCount, connected, now } = useLiveState(false);

  const showToast = (text: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ text, kind });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3200);
  };

  useEffect(() => {
    api.getRegions().then(setAllRegions).catch(console.error);
    api.getPresets().then(setPresets).catch(console.error);
  }, []);

  useEffect(() => {
    setModeDraft(settings.mode);
    setIntervalDraft(String(settings.apiSyncIntervalSec || 20));
  }, [settings.mode, settings.apiSyncIntervalSec]);

  // Auto-fill typical speed/altitude when changing target type
  const handleEventTypeChange = (nextType: EventType) => {
    setEventType(nextType);
    const meta = EVENT_TYPE_META[nextType];
    setSpeedKmh(meta.defaultSpeedKmh != null ? String(meta.defaultSpeedKmh) : '');
    setAltitudeM(meta.defaultAltitudeM != null ? String(meta.defaultAltitudeM) : '');
    setHasHeading(meta.isAerial);
  };

  const activeAlertById = useMemo(() => {
    const m = new Map<string, AlertType>();
    for (const a of alerts) m.set(a.regionId, a.alertType);
    return m;
  }, [alerts]);

  const searchResults = useMemo(() => {
    const q = regionSearch.trim().toLowerCase();
    if (!q) return allRegions.filter((r) => r.level === level).slice(0, 30);
    return allRegions
      .filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          (r.oblastName || '').toLowerCase().includes(q) ||
          (r.raionName || '').toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [allRegions, regionSearch, level]);

  const handleToggleRegion = async (region: RegionMeta) => {
    try {
      const res = await api.toggleAlert({
        regionId: region.id,
        alertType: selectedAlertType,
        cascadeOblast: cascadeOblast && region.level === 'oblast',
      });
      showToast(res.active ? `Увімкнено: ${region.name}` : `Відбій: ${region.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка оновлення тривоги', 'err');
    }
  };

  const handleMapClickForTarget = (coords: { lat: number; lng: number; region?: RegionMeta }) => {
    if (!pendingPoint) {
      setPendingPoint(coords);
      if (coords.region?.name && !routeLabel) {
        setRouteLabel(`курс → ${coords.region.name}`);
      }
      showToast('Точку старту обрано. Клікніть ще раз, щоб задати курс!');
    } else if (hasHeading) {
      const deg = bearingDeg(pendingPoint.lat, pendingPoint.lng, coords.lat, coords.lng);
      setHeading(deg);
      if (coords.region?.name) {
        const from = pendingPoint.region?.name || 'старт';
        setRouteLabel(`${from} → ${coords.region.name}`);
      }
      showToast(`Курс встановлено: ${compassLabel(deg)}`);
    } else {
      setPendingPoint(coords);
    }
  };

  const handleCreateTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPoint) {
      showToast('Спочатку клікніть по карті, щоб обрати точку старту', 'err');
      return;
    }
    try {
      const ttlNum = eventTtl === 'none' ? null : Number(eventTtl);
      const meta = EVENT_TYPE_META[eventType];
      await api.createEvent({
        type: eventType,
        title: meta.label,
        description: eventDesc.trim(),
        lat: pendingPoint.lat,
        lng: pendingPoint.lng,
        heading: hasHeading ? heading : null,
        speedKmh: speedKmh ? Number(speedKmh) : null,
        altitudeM: altitudeM ? Number(altitudeM) : null,
        count: Math.max(1, Number(count) || 1),
        color: trackColor,
        routeLabel: routeLabel.trim(),
        regionId: pendingPoint.region?.id ?? null,
        regionName: pendingPoint.region?.name ?? null,
        ttlMinutes: ttlNum,
      });
      setPendingPoint(null);
      setRouteLabel('');
      setEventDesc('');
      setTrackColor(TRACK_COLORS[Math.floor(Math.random() * TRACK_COLORS.length)]);
      showToast('Ціль запущено на радар!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка створення цілі', 'err');
    }
  };

  const handleDeleteEvent = async (id: string) => {
    try {
      await api.deleteEvent(id);
      if (selectedEventId === id) setSelectedEventId(null);
      showToast('Ціль знято з радара');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    }
  };

  const handleClearEvents = async () => {
    if (!window.confirm('Прибрати всі активні цілі з радара?')) return;
    try {
      await api.clearEvents();
      showToast('Радар очищено');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    }
  };

  const handleBulkAllOn = async () => {
    if (!window.confirm('Оголосити тривогу по всій Україні?')) return;
    try {
      await api.bulkAlert({ action: 'all_on', alertType: selectedAlertType });
      showToast('Тривогу оголошено по всій Україні');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    }
  };

  const handleBulkAllOff = async () => {
    if (!window.confirm('Зняти всі активні тривоги по всій Україні?')) return;
    try {
      await api.bulkAlert({ action: 'all_off' });
      showToast('Відбій по всій Україні');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    }
  };

  const handleApplyPreset = async (preset: AlertPreset) => {
    try {
      await api.bulkAlert({ action: 'apply_preset', presetId: preset.id });
      showToast(`Запущено пресет «${preset.name}»`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    }
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (alerts.length === 0) {
      showToast('Немає активних тривог для збереження в пресет', 'err');
      return;
    }
    try {
      const created = await api.createPreset({
        name: presetName.trim(),
        description: presetDesc.trim(),
        alertType: selectedAlertType,
        level,
        regionIds: alerts.map((a) => a.regionId),
      });
      setPresets((prev) => [...prev, created]);
      setPresetName('');
      setPresetDesc('');
      showToast(`Пресет «${created.name}» збережено`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    }
  };

  const handleDeletePreset = async (id: string) => {
    try {
      await api.deletePreset(id);
      setPresets((prev) => prev.filter((p) => p.id !== id));
      showToast('Пресет видалено');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.updateSettings({
        mode: modeDraft,
        apiToken: tokenDraft || undefined,
        apiSyncIntervalSec: Number(intervalDraft) || 20,
      });
      setTokenDraft('');
      showToast('Налаштування збережено');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await api.syncNow();
      if (res.error) showToast(res.error, 'err');
      else showToast(`Синхронізовано з API: ${res.syncedCount}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Помилка', 'err');
    } finally {
      setSyncing(false);
    }
  };

  const handleLogoutClick = () => {
    setAdminToken(null);
    onLogout();
  };

  return (
    <div className="nebo-root">
      <NeboskhylMap
        theme={theme}
        level={level}
        alerts={alerts}
        events={events}
        now={now}
        layers={ADMIN_MAP_LAYERS}
        userPoint={null}
        selectedEventId={selectedEventId}
        mode={tab === 'targets' ? 'event' : 'alerts'}
        resetViewNonce={resetViewNonce}
        pendingTarget={
          tab === 'targets' && pendingPoint
            ? {
                lat: pendingPoint.lat,
                lng: pendingPoint.lng,
                heading: hasHeading ? heading : null,
                speedKmh: speedKmh ? Number(speedKmh) : 200,
                color: trackColor,
              }
            : null
        }
        onRegionClick={(region) => {
          if (tab !== 'targets') handleToggleRegion(region);
        }}
        onMapPointClick={handleMapClickForTarget}
        onSelectEvent={(ev) => setSelectedEventId((cur) => (cur === ev.id ? null : ev.id))}
      />

      {toast && (
        <div
          style={{
            position: 'fixed',
            top: 16,
            right: 220,
            zIndex: 60,
            background: toast.kind === 'err' ? 'rgba(127,29,29,0.95)' : 'rgba(20,83,45,0.95)',
            color: '#fff',
            border: `1px solid ${toast.kind === 'err' ? '#ef4444' : '#22c55e'}`,
            padding: '8px 14px',
            borderRadius: 12,
            fontSize: 12.5,
            fontWeight: 600,
            boxShadow: 'var(--shadow)',
          }}
        >
          {toast.text}
        </div>
      )}

      {/* Top-Right Floating Pill */}
      <div className="nebo-top-right">
        <button className="nebo-tr-btn" onClick={() => setResetViewNonce((n) => n + 1)}>
          Україна
        </button>
        <Link to="/" className="nebo-tr-btn" style={{ textDecoration: 'none' }}>
          <Eye size={15} />
          <span>Глядач</span>
        </Link>
        <button className="nebo-tr-btn" onClick={onToggleTheme} title="Змінити тему">
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button className="nebo-tr-btn" onClick={handleLogoutClick} title="Вийти">
          <LogOut size={15} color="#f87171" />
        </button>
      </div>

      {/* Left Floating Glassmorphism Admin Panel */}
      <aside className="nebo-sidebar nebo-sidebar-admin">
        <div className="nebo-header">
          <div className="nebo-brand">
            <Shield size={18} color="#3b82f6" />
            <span>Satana Map · Адмінка</span>
          </div>
          <div className="nebo-live-pill">
            <span className={`nebo-live-dot ${connected ? '' : 'offline'}`} />
            <Users size={11} />
            <span>{onlineCount}</span>
          </div>
        </div>

        {/* Layer selector quick pills */}
        <div className="nebo-actions-row">
          {(['oblast', 'raion', 'hromada'] as AdminLevel[]).map((lvl) => (
            <button
              key={lvl}
              className={`nebo-pill-btn ${level === lvl ? 'active' : ''}`}
              onClick={() => setLevel(lvl)}
            >
              {lvl === 'oblast' ? 'Області' : lvl === 'raion' ? 'Райони' : 'Громади'}
            </button>
          ))}
        </div>

        {/* Admin Tabs */}
        <div className="nebo-tabs">
          <button
            className={`nebo-tab ${tab === 'targets' ? 'active' : ''}`}
            onClick={() => setTab('targets')}
          >
            <Radar size={13} />
            <span>Цілі</span>
            <span className="nebo-tab-count">{events.length}</span>
          </button>
          <button
            className={`nebo-tab ${tab === 'alerts' ? 'active' : ''}`}
            onClick={() => setTab('alerts')}
          >
            <AlertTriangle size={13} />
            <span>Тривоги</span>
            <span className={`nebo-tab-count ${alerts.length > 0 ? 'danger' : ''}`}>
              {alerts.length}
            </span>
          </button>
          <button
            className={`nebo-tab ${tab === 'special' ? 'active' : ''}`}
            onClick={() => setTab('special')}
          >
            <Trophy size={13} />
            <span>Події</span>
          </button>
          <button
            className={`nebo-tab ${tab === 'presets' ? 'active' : ''}`}
            onClick={() => setTab('presets')}
          >
            <Bookmark size={13} />
            <span>Пресети</span>
          </button>
          <button
            className={`nebo-tab ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            <Settings size={13} />
            <span>API</span>
          </button>
        </div>

        <div className="nebo-body">
          {/* TAB 1: TARGETS / RADAR */}
          {tab === 'targets' && (
            <>
              <form className="card" onSubmit={handleCreateTarget}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div className="card-title" style={{ margin: 0 }}>Запуск цілі / події</div>
                  {pendingPoint && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setPendingPoint(null)}
                    >
                      Скинути точку
                    </button>
                  )}
                </div>

                <div
                  style={{
                    fontSize: 12,
                    padding: '7px 10px',
                    borderRadius: 9,
                    background: 'var(--hud-input)',
                    border: `1px solid ${pendingPoint ? '#22c55e' : 'var(--hud-border)'}`,
                    marginBottom: 10,
                    color: pendingPoint ? 'var(--text-primary)' : 'var(--text-muted)',
                  }}
                >
                  {pendingPoint ? (
                    <>
                      📍 Старт: <span className="mono">{pendingPoint.lat}, {pendingPoint.lng}</span>
                      {pendingPoint.region && <div>{pendingPoint.region.name}</div>}
                    </>
                  ) : (
                    '1-й клік по карті — точка старту, 2-й клік — курс польоту'
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div className="form-group">
                    <label className="form-label">Тип цілі</label>
                    <select
                      className="select"
                      value={eventType}
                      onChange={(e) => handleEventTypeChange(e.target.value as EventType)}
                    >
                      {(Object.keys(EVENT_TYPE_META) as EventType[]).map((k) => (
                        <option key={k} value={k}>
                          {EVENT_TYPE_META[k].emoji} {EVENT_TYPE_META[k].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Кількість (×N)</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      className="input mono"
                      value={count}
                      onChange={(e) => setCount(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    <span>
                      <input
                        type="checkbox"
                        checked={hasHeading}
                        onChange={(e) => setHasHeading(e.target.checked)}
                        style={{ marginRight: 6 }}
                      />
                      Курс польоту: <strong className="mono">{hasHeading ? compassLabel(heading) : 'без курсу'}</strong>
                    </span>
                  </label>
                  {hasHeading && (
                    <input
                      type="range"
                      min={0}
                      max={359}
                      value={heading}
                      onChange={(e) => setHeading(Number(e.target.value))}
                      style={{ width: '100%', accentColor: trackColor }}
                    />
                  )}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                  <div className="form-group">
                    <label className="form-label">Швидк. (км/г)</label>
                    <input
                      type="number"
                      className="input mono"
                      placeholder="185"
                      value={speedKmh}
                      onChange={(e) => setSpeedKmh(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Висота (м)</label>
                    <input
                      type="number"
                      className="input mono"
                      placeholder="600"
                      value={altitudeM}
                      onChange={(e) => setAltitudeM(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">TTL</label>
                    <select className="select" value={eventTtl} onChange={(e) => setEventTtl(e.target.value)}>
                      <option value="15">15 хв</option>
                      <option value="30">30 хв</option>
                      <option value="60">1 год</option>
                      <option value="180">3 год</option>
                      <option value="none">Без ліміту</option>
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Колір треку</label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {TRACK_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setTrackColor(c)}
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: '50%',
                          background: c,
                          border: trackColor === c ? '2.5px solid #fff' : '2px solid transparent',
                          cursor: 'pointer',
                        }}
                      />
                    ))}
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Маршрут / напрямок</label>
                  <input
                    className="input"
                    placeholder="Наприклад: Брянська обл. → Полісся"
                    value={routeLabel}
                    onChange={(e) => setRouteLabel(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Примітка</label>
                  <input
                    className="input"
                    placeholder="Додаткова інформація (необов'язково)"
                    value={eventDesc}
                    onChange={(e) => setEventDesc(e.target.value)}
                  />
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  <Plus size={15} />
                  <span>Запустити ціль на радар</span>
                </button>
              </form>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="card-title" style={{ margin: 0 }}>
                  Активні цілі ({events.length})
                </span>
                {events.length > 0 && (
                  <button className="btn btn-sm btn-danger" onClick={handleClearEvents}>
                    Очистити всі
                  </button>
                )}
              </div>

              {events.map((ev) => (
                <div className="list-item" key={ev.id}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    <div className="nebo-target-icon" style={{ background: ev.color, width: 28, height: 28 }}>
                      <span
                        style={{ transform: `rotate(${ev.heading ?? 0}deg)`, display: 'flex' }}
                        dangerouslySetInnerHTML={{ __html: getTargetSvgMarkup(ev.type, 14) }}
                      />
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        <span className="mono" style={{ color: ev.color }}>#{ev.trackNumber}</span>{' '}
                        {ev.title} {ev.count > 1 ? `×${ev.count}` : ''}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {ev.routeLabel || compassLabel(ev.heading)} · {formatRemainingTtl(ev.expiresAt, now)}
                      </div>
                    </div>
                  </div>
                  <button
                    className="btn btn-icon btn-danger"
                    title="Зняти ціль"
                    onClick={() => handleDeleteEvent(ev.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </>
          )}

          {/* TAB 2: ALERTS */}
          {tab === 'alerts' && (
            <>
              <div className="card">
                <div className="card-title">Тип тривоги (клік по карті)</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {(Object.keys(ALERT_TYPE_META) as AlertType[]).map((key) => {
                    const meta = ALERT_TYPE_META[key];
                    const active = selectedAlertType === key;
                    return (
                      <button
                        key={key}
                        className="btn btn-sm"
                        style={{
                          justifyContent: 'flex-start',
                          borderColor: active ? meta.color : 'var(--hud-border)',
                          background: active ? `${meta.color}28` : 'var(--hud-input)',
                        }}
                        onClick={() => setSelectedAlertType(key)}
                      >
                        <span
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: 3,
                            background: meta.color,
                            flexShrink: 0,
                          }}
                        />
                        <span>{meta.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>

                {level === 'oblast' && (
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      marginTop: 10,
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={cascadeOblast}
                      onChange={(e) => setCascadeOblast(e.target.checked)}
                    />
                    <span>Каскадно вмикати всі райони області</span>
                  </label>
                )}
              </div>

              <div className="card">
                <div className="card-title">Масові дії</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-danger" style={{ flex: 1 }} onClick={handleBulkAllOn}>
                    <Zap size={14} />
                    <span>Уся Україна</span>
                  </button>
                  <button className="btn btn-success" style={{ flex: 1 }} onClick={handleBulkAllOff}>
                    <CheckCircle2 size={14} />
                    <span>Відбій всюди</span>
                  </button>
                </div>
              </div>

              <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="card-title" style={{ marginBottom: 0 }}>Пошук регіону</div>
                <input
                  className="input"
                  placeholder="Область, район або громада..."
                  value={regionSearch}
                  onChange={(e) => setRegionSearch(e.target.value)}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 290, overflowY: 'auto' }}>
                  {searchResults.map((r) => {
                    const activeType = activeAlertById.get(r.id);
                    const activeMeta = activeType ? ALERT_TYPE_META[activeType] : null;
                    return (
                      <div
                        key={r.id}
                        className="list-item clickable"
                        style={{
                          padding: '7px 10px',
                          borderLeft: activeMeta ? `3px solid ${activeMeta.color}` : undefined,
                        }}
                        onClick={() => handleToggleRegion(r)}
                      >
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{r.name}</div>
                          {r.oblastName && (
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {[r.raionName, r.oblastName].filter(Boolean).join(' · ')}
                            </div>
                          )}
                        </div>
                        <span
                          className="nebo-tab-count"
                          style={
                            activeMeta
                              ? { background: `${activeMeta.color}33`, color: activeMeta.color }
                              : undefined
                          }
                        >
                          {activeMeta ? activeMeta.shortLabel : 'Вкл'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* TAB 2.5: SPECIAL GLOBAL EVENTS (VICTORY / NEW WAR) */}
          {tab === 'special' && (
            <>
              <div className="card">
                <div className="card-title">Поточна глобальна подія</div>
                {specialEvent && specialEvent.type !== 'none' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: 14,
                        color: specialEvent.type === 'victory' ? '#facc15' : '#f87171',
                      }}
                    >
                      {specialEvent.title}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {specialEvent.description}
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={async () => {
                        try {
                          await api.triggerSpecialEvent({ type: 'none' });
                          stopAllSounds();
                          showToast('Подію скинуто — звичайний режим');
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : 'Помилка', 'err');
                        }
                      }}
                    >
                      <XCircle size={14} />
                      <span>Скинути подію (звичайний режим)</span>
                    </button>
                  </div>
                ) : (
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    Зараз активних глобальних подій немає.
                  </div>
                )}
              </div>

              <div className="card">
                <div className="card-title">Запустити глобальну подію</div>
                <div className="form-group">
                  <label className="form-label">Додатковий текст оголошення (необов'язково)</label>
                  <textarea
                    className="textarea"
                    rows={2}
                    placeholder="Наприклад: Офіційне оголошення..."
                    value={specialDesc}
                    onChange={(e) => setSpecialDesc(e.target.value)}
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{
                      width: '100%',
                      padding: '13px 14px',
                      background:
                        'linear-gradient(135deg, rgba(0,87,183,0.9) 0%, rgba(255,215,0,0.85) 100%)',
                      borderColor: 'rgba(255,215,0,0.7)',
                      color: '#ffffff',
                      fontWeight: 700,
                      textShadow: '0 1px 3px rgba(0,0,0,0.65)',
                    }}
                    onClick={async () => {
                      if (!window.confirm('Запустити подію «Перемога над росією» (увімкнеться Гімн України та знімуться тривоги)?')) {
                        return;
                      }
                      try {
                        await api.triggerSpecialEvent({
                          type: 'victory',
                          description: specialDesc.trim() || undefined,
                        });
                        playVictoryAnthem().catch(() => {});
                        setSpecialDesc('');
                        showToast('🇺🇦 Перемога України! Гімн увімкнено!');
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Помилка', 'err');
                      }
                    }}
                  >
                    <Trophy size={16} />
                    <span>🇺🇦 Перемога від росії (Гімн України)</span>
                  </button>

                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{
                      width: '100%',
                      padding: '13px 14px',
                      fontWeight: 700,
                    }}
                    onClick={async () => {
                      if (!window.confirm('Оголосити глобальну подію «Нова війна» на всій карті?')) {
                        return;
                      }
                      try {
                        await api.triggerSpecialEvent({
                          type: 'new_war',
                          description: specialDesc.trim() || undefined,
                        });
                        setSpecialDesc('');
                        showToast('⚔️ Оголошено: Нова війна!');
                      } catch (err) {
                        showToast(err instanceof Error ? err.message : 'Помилка', 'err');
                      }
                    }}
                  >
                    <Flame size={16} />
                    <span>⚔️ Нова війна</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* TAB 3: PRESETS */}
          {tab === 'presets' && (
            <>
              {presets.map((p) => (
                <div className="list-item" key={p.id}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</div>
                    {p.description && (
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                        {p.description}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                      Регіонів: {p.regionIds.length} · {ALERT_TYPE_META[p.alertType]?.shortLabel}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="btn btn-sm btn-danger" onClick={() => handleApplyPreset(p)}>
                      Пуск
                    </button>
                    <button className="btn btn-sm btn-icon" onClick={() => handleDeletePreset(p.id)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}

              <form className="card" onSubmit={handleSavePreset}>
                <div className="card-title">Зберегти поточні тривоги ({alerts.length})</div>
                <div className="form-group">
                  <input
                    className="input"
                    placeholder="Назва пресету"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group">
                  <input
                    className="input"
                    placeholder="Опис"
                    value={presetDesc}
                    onChange={(e) => setPresetDesc(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  Зберегти пресет
                </button>
              </form>
            </>
          )}

          {/* TAB 4: API */}
          {tab === 'settings' && (
            <form className="card" onSubmit={handleSaveSettings}>
              <div className="card-title">Джерело даних тривог</div>
              <div className="form-group">
                <label className="form-label">Режим</label>
                <select
                  className="select"
                  value={modeDraft}
                  onChange={(e) => setModeDraft(e.target.value as DataSourceMode)}
                >
                  <option value="manual">Ручний (повний контроль адміна)</option>
                  <option value="hybrid">Гібридний (реальний API + ручні цілі й тривоги)</option>
                  <option value="api">Тільки реальний API (alerts.in.ua)</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">
                  Токен api.alerts.in.ua {settings.apiTokenConfigured ? '(налаштовано)' : '(не задано)'}
                </label>
                <input
                  type="password"
                  className="input"
                  placeholder="Вставте токен..."
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label className="form-label">Інтервал опитування (сек)</label>
                <input
                  type="number"
                  min={10}
                  max={300}
                  className="input mono"
                  value={intervalDraft}
                  onChange={(e) => setIntervalDraft(e.target.value)}
                />
              </div>
              {settings.lastApiSyncAt && (
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 8 }}>
                  Оновлено: {formatTimeShort(settings.lastApiSyncAt)} ({formatDuration(settings.lastApiSyncAt, now)} тому)
                </div>
              )}
              {settings.lastApiError && <div className="error-box">{settings.lastApiError}</div>}
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                  Зберегти
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={syncing || modeDraft === 'manual'}
                  onClick={handleSyncNow}
                >
                  <RefreshCw size={14} />
                  <span>{syncing ? '...' : 'Оновити'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </aside>
    </div>
  );
};
