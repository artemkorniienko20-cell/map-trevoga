import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Layers,
  Lock,
  Moon,
  Navigation,
  Play,
  Plus,
  Radar,
  Shield,
  Sun,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ALERT_TYPE_META,
  EVENT_TYPE_META,
  type AdminLevel,
  type EventType,
  type HistoryEntry,
} from '../../../shared/types';
import { NeboskhylMap, type MapLayerOptions } from '../components/NeboskhylMap';
import { useLiveState } from '../hooks/useLiveState';
import { api, setAdminToken } from '../services/api';
import {
  formatDateTime,
  formatDuration,
  formatDurationSec,
  formatRemainingTtl,
  formatTimeShort,
} from '../utils/format';
import { compassLabel, getLivePosition, haversineKm } from '../utils/geoMath';
import {
  isVictoryAnthemPlaying,
  playAlertSiren,
  playVictoryAnthem,
  stopAllSounds,
  stopVictoryAnthem,
  unlockAudio,
  type SoundMode,
} from '../utils/sound';
import { getTargetSvgMarkup } from '../utils/targetIcons';

interface PublicMapPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  isAdmin: boolean;
  onAdminLoginSuccess: () => void;
}

const DEFAULT_USER_POINT = { lat: 50.4501, lng: 30.5234, label: 'Київ' };

const LEGEND_TYPES: EventType[] = [
  'shahed',
  'jet_drone',
  'missile',
  'ballistic',
  'kab',
  'recon_drone',
];

export const PublicMapPage: React.FC<PublicMapPageProps> = ({
  theme,
  onToggleTheme,
  isAdmin,
  onAdminLoginSuccess,
}) => {
  const navigate = useNavigate();
  const [level, setLevel] = useState<AdminLevel>('raion');
  const [tab, setTab] = useState<'targets' | 'threats' | 'feed'>('targets');
  const [soundMode, setSoundMode] = useState<SoundMode>(() => {
    const saved = localStorage.getItem('trevoga_sound_mode') as SoundMode | null;
    if (saved === 'classic' || saved === 'soft' || saved === 'off') return saved;
    return 'classic';
  });
  const [soundModalOpen, setSoundModalOpen] = useState<boolean>(
    () => sessionStorage.getItem('trevoga_sound_prompted') !== '1'
  );
  const [soundDraft, setSoundDraft] = useState<SoundMode>(soundMode);

  // Admin password modal state
  const [adminModalOpen, setAdminModalOpen] = useState<boolean>(false);
  const [adminUser, setAdminUser] = useState<string>('admin');
  const [adminPass, setAdminPass] = useState<string>('');
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminLoading, setAdminLoading] = useState<boolean>(false);

  const [layersOpen, setLayersOpen] = useState(false);
  const [alertAccOpen, setAlertAccOpen] = useState(false);
  const [pickingUserPoint, setPickingUserPoint] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [resetViewNonce, setResetViewNonce] = useState(0);
  const [focusUserNonce, setFocusUserNonce] = useState(0);
  const [focusCoords, setFocusCoords] = useState<{ lat: number; lng: number; zoom?: number; ts: number } | null>(
    null
  );
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [feedFilter, setFeedFilter] = useState<'all' | 'alert' | 'event'>('all');

  const [userPoint, setUserPoint] = useState<{ lat: number; lng: number; label: string }>(() => {
    try {
      const saved = localStorage.getItem('nebo_user_point');
      if (saved) return JSON.parse(saved);
    } catch {}
    return DEFAULT_USER_POINT;
  });

  const [layers, setLayers] = useState<MapLayerOptions>({
    showAlerts: true,
    showForecast: true,
    deadReckoning: true,
    simplifiedTargets: false,
    autoZoomTarget: true,
  });

  const { alerts, events, specialEvent, onlineCount, connected, now } = useLiveState(soundMode);
  const [anthemPlaying, setAnthemPlaying] = useState(false);

  useEffect(() => {
    const id = setInterval(() => {
      setAnthemPlaying(isVictoryAnthemPlaying());
    }, 500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (tab !== 'feed') return;
    api
      .getHistory({ kind: feedFilter, limit: 120 })
      .then(setHistory)
      .catch(console.error);
  }, [tab, feedFilter, alerts.length, events.length]);

  const handleConfirmSound = () => {
    stopAllSounds();
    unlockAudio();
    setSoundMode(soundDraft);
    localStorage.setItem('trevoga_sound_mode', soundDraft);
    sessionStorage.setItem('trevoga_sound_prompted', '1');
    setSoundModalOpen(false);
    if (specialEvent?.type === 'victory' && soundDraft !== 'off') {
      playVictoryAnthem().catch(() => {});
    }
  };

  const handleOpenAdmin = () => {
    if (isAdmin) {
      navigate('/admin');
      return;
    }
    setAdminError(null);
    setAdminPass('');
    setAdminModalOpen(true);
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminLoading(true);
    try {
      const res = await api.login(adminUser, adminPass);
      setAdminToken(res.token);
      onAdminLoginSuccess();
      setAdminModalOpen(false);
      navigate('/admin');
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Невірний пароль');
    } finally {
      setAdminLoading(false);
    }
  };

  const handleGeoLocate = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const pt = {
          lat: Number(pos.coords.latitude.toFixed(4)),
          lng: Number(pos.coords.longitude.toFixed(4)),
          label: 'Моя позиція',
        };
        setUserPoint(pt);
        localStorage.setItem('nebo_user_point', JSON.stringify(pt));
        setFocusUserNonce((n) => n + 1);
      },
      () => {
        setFocusUserNonce((n) => n + 1);
      }
    );
  };

  // Compute live distance from userPoint to each target
  const targetsWithDistance = useMemo(() => {
    return events.map((ev) => {
      const livePos = getLivePosition(ev, now, layers.deadReckoning);
      const distKm = Math.round(
        haversineKm(userPoint.lat, userPoint.lng, livePos.lat, livePos.lng)
      );
      return { ev, livePos, distKm };
    });
  }, [events, now, layers.deadReckoning, userPoint]);

  const nearestTarget = useMemo(() => {
    if (targetsWithDistance.length === 0) return null;
    return targetsWithDistance.reduce((best, cur) => (cur.distKm < best.distKm ? cur : best));
  }, [targetsWithDistance]);

  const dangerNearby = nearestTarget && nearestTarget.distKm <= 50;

  return (
    <div className="nebo-root">
      {/* Full-bleed MapLibre Map */}
      <NeboskhylMap
        theme={theme}
        level={level}
        alerts={alerts}
        events={events}
        now={now}
        layers={layers}
        userPoint={userPoint}
        selectedEventId={selectedEventId}
        mode={pickingUserPoint ? 'pick_user' : 'view'}
        resetViewNonce={resetViewNonce}
        focusUserNonce={focusUserNonce}
        focusCoords={focusCoords}
        onMapPointClick={({ lat, lng, region }) => {
          if (pickingUserPoint) {
            const pt = { lat, lng, label: region?.name || 'Обрана точка' };
            setUserPoint(pt);
            localStorage.setItem('nebo_user_point', JSON.stringify(pt));
            setPickingUserPoint(false);
          }
        }}
        onSelectEvent={(ev) => {
          setSelectedEventId((cur) => (cur === ev.id ? null : ev.id));
          setTab('targets');
          if (layers.autoZoomTarget) {
            const p = getLivePosition(ev, now, layers.deadReckoning);
            setFocusCoords({ lat: p.lat, lng: p.lng, zoom: 7.5, ts: Date.now() });
          }
        }}
      />

      {/* Global Special Event Banner (Victory / New War) */}
      {specialEvent && specialEvent.type !== 'none' && (
        <div className={`special-event-banner ${specialEvent.type}`}>
          <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.01em' }}>
            {specialEvent.title}
          </div>
          {specialEvent.description && (
            <div style={{ fontSize: 13, opacity: 0.92 }}>{specialEvent.description}</div>
          )}
          {specialEvent.type === 'victory' && (
            <div style={{ marginTop: 4, display: 'flex', justifyContent: 'center', gap: 8 }}>
              <button
                type="button"
                className="nebo-pill-btn"
                style={{ background: 'rgba(0,0,0,0.45)', color: '#fff', borderColor: 'rgba(255,255,255,0.35)' }}
                onClick={() => {
                  if (anthemPlaying) {
                    stopVictoryAnthem();
                    setAnthemPlaying(false);
                  } else {
                    playVictoryAnthem().then((ok) => setAnthemPlaying(ok));
                  }
                }}
              >
                {anthemPlaying ? <VolumeX size={14} /> : <Volume2 size={14} />}
                <span>{anthemPlaying ? 'Зупинити Гімн' : 'Увімкнути Гімн України'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Left Floating Glassmorphism Sidebar */}
      <aside className="nebo-sidebar">
        <div className="nebo-header">
          <Link to="/" className="nebo-brand">
            <Radar size={18} color="#3b82f6" />
            <span>Satana Map</span>
          </Link>

          <div className="nebo-live-pill">
            <span className={`nebo-live-dot ${connected ? '' : 'offline'}`} />
            <span>{connected ? 'Наживо · щойно' : 'Офлайн'}</span>
          </div>
        </div>

        {/* Location & Quick Controls Row */}
        <div className="nebo-actions-row">
          <button
            className={`nebo-pill-btn ${!pickingUserPoint ? 'active' : ''}`}
            onClick={handleGeoLocate}
            title="Визначити мою позицію"
          >
            <Navigation size={13} />
            <span>Авто</span>
          </button>

          <button
            className={`nebo-pill-btn ${pickingUserPoint ? 'active' : ''}`}
            onClick={() => setPickingUserPoint((v) => !v)}
            title="Вказати точку на карті"
          >
            <Plus size={13} />
            <span>{pickingUserPoint ? 'Клікніть карту' : 'Додати точку'}</span>
          </button>

          <div style={{ flex: 1 }} />

          <button
            className={`nebo-pill-btn nebo-icon-btn ${soundMode !== 'off' ? 'active' : ''}`}
            onClick={() => {
              setSoundDraft(soundMode);
              setSoundModalOpen(true);
            }}
            title="Налаштування звуку тривоги"
          >
            {soundMode !== 'off' ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>

          <button
            className="nebo-pill-btn nebo-icon-btn"
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Світла тема' : 'Темна тема'}
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <button
            className="nebo-pill-btn"
            onClick={handleOpenAdmin}
            title="Вхід в адмін-панель"
          >
            <Shield size={14} />
            <span>Адмін</span>
          </button>
        </div>

        {/* Big Safety Status Headline */}
        <div className="nebo-status-block">
          <div className="nebo-status-headline">
            <span
              className={`nebo-status-circle ${
                dangerNearby ? 'danger' : alerts.length > 0 ? 'warning' : ''
              }`}
            />
            <span>
              {dangerNearby
                ? `Ціль за ${nearestTarget.distKm} км`
                : alerts.length > 0
                  ? 'Є активні тривоги'
                  : 'Поруч чисто'}
            </span>
          </div>
          <div className="nebo-status-sub">
            {dangerNearby
              ? `#${nearestTarget.ev.trackNumber} ${nearestTarget.ev.title} поблизу (${userPoint.label})`
              : nearestTarget
                ? `Найближча ціль за ${nearestTarget.distKm} км від «${userPoint.label}»`
                : `Цілей у радіусі 50 км від «${userPoint.label}» не фіксується`}
          </div>
        </div>

        {/* Alert Status Accordion */}
        <div className="nebo-accordion">
          <button
            className="nebo-accordion-head"
            onClick={() => setAlertAccOpen((o) => !o)}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: alerts.length > 0 ? '#ef4444' : '#6b7280',
                }}
              />
              <span>
                {alerts.length > 0
                  ? `Тривога · активних зон: ${alerts.length}`
                  : `Без тривоги · ${userPoint.label}`}
              </span>
            </span>
            {alertAccOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>

          {alertAccOpen && (
            <div className="nebo-accordion-body">
              {alerts.length === 0 ? (
                <div style={{ paddingTop: 6 }}>Активних повітряних тривог по Україні немає.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 8 }}>
                  {alerts.map((a) => (
                    <div
                      key={a.regionId}
                      style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}
                    >
                      <span style={{ color: ALERT_TYPE_META[a.alertType].color, fontWeight: 600 }}>
                        {a.regionName}
                      </span>
                      <span className="mono">{formatDuration(a.startedAt, now)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Segmented Tabs: Цілі | Загрози | Стрічка */}
        <div className="nebo-tabs">
          <button
            className={`nebo-tab ${tab === 'targets' ? 'active' : ''}`}
            onClick={() => setTab('targets')}
          >
            <span>Цілі</span>
            <span className="nebo-tab-count">{events.length}</span>
          </button>
          <button
            className={`nebo-tab ${tab === 'threats' ? 'active' : ''}`}
            onClick={() => setTab('threats')}
          >
            <span>Тривоги</span>
            <span className={`nebo-tab-count ${alerts.length > 0 ? 'warn' : ''}`}>
              {alerts.length}
            </span>
          </button>
          <button
            className={`nebo-tab ${tab === 'feed' ? 'active' : ''}`}
            onClick={() => setTab('feed')}
          >
            <span>Стрічка</span>
          </button>
        </div>

        {/* Tab Body */}
        <div className="nebo-body">
          {tab === 'targets' && (
            <>
              {targetsWithDistance.length === 0 ? (
                <div className="empty-state">
                  Повітряних цілей на радарі зараз немає.
                </div>
              ) : (
                targetsWithDistance.map(({ ev, livePos, distKm }) => {
                  const isExpanded = ev.id === selectedEventId;
                  const meta = EVENT_TYPE_META[ev.type] || EVENT_TYPE_META.other;
                  const bgColor = ev.color || meta.color;
                  const ageMin = Math.max(0, Math.floor((now - ev.createdAt) / 60_000));

                  if (isExpanded) {
                    return (
                      <div key={ev.id} className="nebo-target-expanded">
                        <div
                          style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}
                          onClick={() => setSelectedEventId(null)}
                        >
                          <div className="nebo-target-icon" style={{ background: bgColor }}>
                            <span
                              style={{ transform: `rotate(${ev.heading ?? 0}deg)`, display: 'flex' }}
                              dangerouslySetInnerHTML={{ __html: getTargetSvgMarkup(ev.type, 16) }}
                            />
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                              <span className="mono" style={{ color: bgColor }}>
                                #{ev.trackNumber}
                              </span>{' '}
                              {ev.title}
                              {ev.count > 1 && ` ×${ev.count}`}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                              {ev.routeLabel || ev.regionName || 'Курс відстежується'}
                            </div>
                          </div>
                        </div>

                        <div
                          style={{
                            marginTop: 10,
                            paddingTop: 10,
                            borderTop: '1px solid var(--hud-border)',
                          }}
                        >
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            Зафіксовано · {ageMin === 0 ? 'щойно' : `${ageMin} хв тому`} · TTL:{' '}
                            {formatRemainingTtl(ev.expiresAt, now)}
                          </div>
                          <div className="nebo-distance-big mono">
                            {distKm} <span style={{ fontSize: 13, fontWeight: 500 }}>км</span>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            від «{userPoint.label}»
                          </div>
                          <div
                            style={{
                              fontSize: 12,
                              color: 'var(--text-secondary)',
                              marginTop: 6,
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: 8,
                            }}
                          >
                            <span>Курс: {compassLabel(ev.heading)}</span>
                            {ev.speedKmh && <span>· {ev.speedKmh} км/год</span>}
                            {ev.altitudeM && <span>· {ev.altitudeM} м</span>}
                          </div>
                          {ev.description && (
                            <div style={{ fontSize: 12, color: 'var(--text-primary)', marginTop: 6 }}>
                              {ev.description}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={ev.id}
                      className="nebo-target-item"
                      onClick={() => {
                        setSelectedEventId(ev.id);
                        if (layers.autoZoomTarget) {
                          setFocusCoords({ lat: livePos.lat, lng: livePos.lng, zoom: 7.5, ts: Date.now() });
                        }
                      }}
                    >
                      <div className="nebo-target-icon" style={{ background: bgColor }}>
                        <span
                          style={{ transform: `rotate(${ev.heading ?? 0}deg)`, display: 'flex' }}
                          dangerouslySetInnerHTML={{ __html: getTargetSvgMarkup(ev.type, 16) }}
                        />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                          <span className="mono" style={{ color: bgColor }}>
                            #{ev.trackNumber}
                          </span>{' '}
                          {ev.title}
                          {ev.count > 1 && (
                            <span className="mono" style={{ marginLeft: 5, color: bgColor }}>
                              ×{ev.count}
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: 12,
                            color: 'var(--text-secondary)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {ev.routeLabel || ev.regionName || `Курс: ${compassLabel(ev.heading)}`}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                          {distKm} км
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {ageMin === 0 ? 'щойно' : `${ageMin} хв`}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'threats' && (
            <>
              {alerts.length === 0 ? (
                <div className="empty-state">Наразі активних тривог немає.</div>
              ) : (
                alerts.map((a) => {
                  const meta = ALERT_TYPE_META[a.alertType];
                  return (
                    <div
                      key={a.regionId}
                      className="list-item"
                      style={{ borderLeft: `3px solid ${meta.color}` }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>{a.regionName}</div>
                        <div style={{ fontSize: 12, color: meta.color, marginTop: 2 }}>
                          {meta.label}
                        </div>
                        {a.comment && (
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                            {a.comment}
                          </div>
                        )}
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div className="mono" style={{ fontSize: 13, fontWeight: 600 }}>
                          {formatDuration(a.startedAt, now)}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          з {formatTimeShort(a.startedAt)}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {tab === 'feed' && (
            <>
              <div style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
                {(['all', 'event', 'alert'] as const).map((k) => (
                  <button
                    key={k}
                    className={`nebo-pill-btn ${feedFilter === k ? 'active' : ''}`}
                    style={{ fontSize: 11.5, padding: '4px 10px' }}
                    onClick={() => setFeedFilter(k)}
                  >
                    {k === 'all' ? 'Усі' : k === 'event' ? 'Цілі' : 'Тривоги'}
                  </button>
                ))}
              </div>

              {history.length === 0 ? (
                <div className="empty-state">Стрічка подій порожня.</div>
              ) : (
                history.map((h) => (
                  <div key={h.id} className="list-item">
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{h.title}</div>
                      {h.details && (
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                          {h.details}
                        </div>
                      )}
                      {h.durationSec != null && (
                        <div style={{ fontSize: 11.5, color: 'var(--success)', marginTop: 2 }}>
                          Тривалість: {formatDurationSec(h.durationSec)}
                        </div>
                      )}
                    </div>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {formatDateTime(h.createdAt)}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>

        <div className="nebo-footer">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Users size={12} /> {onlineCount} онлайн
          </span>
          <button
            type="button"
            onClick={handleOpenAdmin}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              color: 'var(--text-secondary)',
              fontWeight: 600,
              fontSize: 11.5,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            Адмін-панель →
          </button>
        </div>
      </aside>

      {/* Top-Right Floating Pill Group: Україна | Моя позиція | Шари | Адмін */}
      <div className="nebo-top-right">
        <button
          className="nebo-tr-btn"
          onClick={() => setResetViewNonce((n) => n + 1)}
          title="Показати всю Україну"
        >
          Україна
        </button>
        <button
          className="nebo-tr-btn"
          onClick={() => setFocusUserNonce((n) => n + 1)}
          title="Центрувати на моїй позиції"
        >
          <Crosshair size={16} />
        </button>
        <button
          className={`nebo-tr-btn ${layersOpen ? 'active' : ''}`}
          onClick={() => setLayersOpen((v) => !v)}
          title="Шари карти"
        >
          <Layers size={16} />
        </button>
        <button
          className="nebo-tr-btn"
          onClick={handleOpenAdmin}
          title="Адмін-панель"
          style={{ color: '#60a5fa' }}
        >
          <Shield size={15} />
          <span>Адмін</span>
        </button>
      </div>

      {/* Layers Popover ("Шари карти") */}
      {layersOpen && (
        <div className="nebo-layers-popover">
          <div style={{ fontWeight: 700, fontSize: 13.5 }}>Шари карти</div>

          <div>
            <div className="card-title">Деталізація тривог</div>
            <div className="nebo-tabs" style={{ margin: 0 }}>
              {(['oblast', 'raion', 'hromada'] as AdminLevel[]).map((lvl) => (
                <button
                  key={lvl}
                  className={`nebo-tab ${level === lvl ? 'active' : ''}`}
                  onClick={() => setLevel(lvl)}
                >
                  {lvl === 'oblast' ? 'Області' : lvl === 'raion' ? 'Райони' : 'Громади'}
                </button>
              ))}
            </div>
          </div>

          {(
            [
              ['showAlerts', 'Тривоги на карті'],
              ['showForecast', 'Прогноз і конус (+6 хв)'],
              ['deadReckoning', 'Рух цілей за прогнозом'],
              ['simplifiedTargets', 'Спрощені цілі (силует + висота)'],
              ['autoZoomTarget', 'Наближати карту до цілі'],
            ] as Array<[keyof MapLayerOptions, string]>
          ).map(([key, label]) => (
            <div
              key={key}
              className="nebo-switch-row"
              onClick={() => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
            >
              <span>{label}</span>
              <div className={`nebo-switch ${layers[key] ? 'on' : ''}`} />
            </div>
          ))}

          <div>
            <div className="card-title" style={{ marginTop: 4 }}>
              Типи тривог та статусів
            </div>
            <div className="nebo-legend-grid">
              {(Object.keys(ALERT_TYPE_META) as Array<keyof typeof ALERT_TYPE_META>).map((k) => (
                <div key={k} className="nebo-legend-item">
                  <span
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: 3,
                      background: ALERT_TYPE_META[k].color,
                      flexShrink: 0,
                    }}
                  />
                  <span>{ALERT_TYPE_META[k].shortLabel}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="card-title" style={{ marginTop: 4 }}>
              Типи цілей
            </div>
            <div className="nebo-legend-grid">
              {LEGEND_TYPES.map((t) => (
                <div key={t} className="nebo-legend-item">
                  <span
                    style={{ color: EVENT_TYPE_META[t].color, display: 'flex' }}
                    dangerouslySetInnerHTML={{ __html: getTargetSvgMarkup(t, 15) }}
                  />
                  <span>{EVENT_TYPE_META[t].label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Startup Sound Setup Modal */}
      {soundModalOpen && (
        <div className="nebo-modal-backdrop">
          <div className="nebo-modal">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <Bell size={19} color="#3b82f6" />
                <h2 style={{ margin: 0, fontSize: 17 }}>Звук тривоги та сповіщень</h2>
              </div>
              <button
                className="btn btn-icon"
                onClick={handleConfirmSound}
                title="Закрити"
              >
                <X size={15} />
              </button>
            </div>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--text-secondary)' }}>
              Оберіть звуковий режим карти перед початком моніторингу (його можна змінити у будь-який момент):
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
              {(
                [
                  {
                    id: 'classic',
                    title: 'Класична сирена',
                    desc: 'Гучний сигнал тривоги, звук відбою та радар-пінг нових цілей',
                  },
                  {
                    id: 'soft',
                    title: 'М’які сповіщення',
                    desc: 'Спокійні звукові сигнали без різкої сирени',
                  },
                  {
                    id: 'off',
                    title: 'Без звуку',
                    desc: 'Тільки візуальні оновлення на карті',
                  },
                ] as Array<{ id: SoundMode; title: string; desc: string }>
              ).map((opt) => (
                <div
                  key={opt.id}
                  className={`nebo-sound-option ${soundDraft === opt.id ? 'selected' : ''}`}
                  onClick={() => setSoundDraft(opt.id)}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{opt.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                      {opt.desc}
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="soundMode"
                    checked={soundDraft === opt.id}
                    onChange={() => setSoundDraft(opt.id)}
                  />
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn"
                disabled={soundDraft === 'off'}
                onClick={() => {
                  unlockAudio();
                  playAlertSiren(soundDraft);
                }}
              >
                <Play size={14} />
                <span>Перевірити</span>
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={handleConfirmSound}
              >
                Застосувати та відкрити карту
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Password Prompt Modal */}
      {adminModalOpen && (
        <div
          className="nebo-modal-backdrop"
          onClick={() => setAdminModalOpen(false)}
        >
          <div className="nebo-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <Shield size={19} color="#3b82f6" />
                <h2 style={{ margin: 0, fontSize: 17 }}>Вхід в адмін-панель</h2>
              </div>
              <button
                className="btn btn-icon"
                onClick={() => setAdminModalOpen(false)}
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleAdminSubmit}>
              {adminError && <div className="error-box">{adminError}</div>}

              <div className="form-group">
                <label className="form-label" htmlFor="modal-admin-user">
                  Логін
                </label>
                <input
                  id="modal-admin-user"
                  className="input"
                  value={adminUser}
                  onChange={(e) => setAdminUser(e.target.value)}
                  autoComplete="username"
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="modal-admin-pass">
                  Пароль адміністратора
                </label>
                <input
                  id="modal-admin-pass"
                  type="password"
                  className="input"
                  placeholder="Введіть пароль..."
                  value={adminPass}
                  onChange={(e) => setAdminPass(e.target.value)}
                  autoFocus
                  autoComplete="current-password"
                  required
                />
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setAdminModalOpen(false)}
                >
                  Скасувати
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  disabled={adminLoading}
                >
                  <Lock size={14} />
                  <span>{adminLoading ? 'Перевірка...' : 'Увійти'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
