import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

maplibregl.setWorkerUrl('/maplibre/maplibre-gl-worker.mjs');
import { feature as topoFeature, merge as topoMerge } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import {
  ALERT_TYPE_META,
  EVENT_TYPE_META,
  type ActiveAlert,
  type AdminLevel,
  type MapEvent,
  type RegionMeta,
} from '../../../shared/types';
import { formatDuration } from '../utils/format';
import { buildForecastFeatures, getLivePosition } from '../utils/geoMath';
import { getTargetSvgMarkup } from '../utils/targetIcons';

type RegionFeature = Feature<Geometry, RegionMeta>;
type RegionCollection = FeatureCollection<Geometry, RegionMeta>;

const GEO_CACHE: Partial<Record<AdminLevel, RegionCollection>> = {};
let UKRAINE_BORDER_CACHE: Feature<Geometry> | null = null;

async function loadLevelGeo(level: AdminLevel): Promise<RegionCollection> {
  if (GEO_CACHE[level]) return GEO_CACHE[level]!;
  const fileMap: Record<AdminLevel, string> = {
    oblast: '/geo/oblasts.topo.json',
    raion: '/geo/raions.topo.json',
    hromada: '/geo/hromadas.topo.json',
  };
  const res = await fetch(fileMap[level]);
  if (!res.ok) throw new Error(`Failed to load geo ${level}`);
  const topo = (await res.json()) as Topology<{ regions: GeometryCollection<RegionMeta> }>;
  const fc = topoFeature(topo, topo.objects.regions) as unknown as RegionCollection;
  GEO_CACHE[level] = fc;
  if (level === 'oblast' && !UKRAINE_BORDER_CACHE) {
    const merged = topoMerge(topo, topo.objects.regions.geometries as never);
    UKRAINE_BORDER_CACHE = {
      type: 'Feature',
      properties: {},
      geometry: merged,
    };
  }
  return fc;
}

function getBasemapStyleUrl(theme: 'dark' | 'light'): string {
  return theme === 'dark'
    ? 'https://tiles.openfreemap.org/styles/dark'
    : 'https://tiles.openfreemap.org/styles/positron';
}

export interface MapLayerOptions {
  showAlerts: boolean;
  showForecast: boolean;
  deadReckoning: boolean;
  simplifiedTargets: boolean;
  autoZoomTarget: boolean;
}

export interface NeboskhylMapProps {
  theme: 'dark' | 'light';
  level: AdminLevel;
  alerts: ActiveAlert[];
  events: MapEvent[];
  now: number;
  layers: MapLayerOptions;
  userPoint: { lat: number; lng: number; label: string } | null;
  selectedEventId: string | null;
  mode?: 'view' | 'alerts' | 'event' | 'pick_user';
  pendingTarget?: {
    lat: number;
    lng: number;
    heading: number | null;
    speedKmh: number | null;
    color: string;
  } | null;
  resetViewNonce?: number;
  focusUserNonce?: number;
  focusCoords?: { lat: number; lng: number; zoom?: number; ts: number } | null;
  onRegionClick?: (region: RegionMeta) => void;
  onMapPointClick?: (coords: { lat: number; lng: number; region?: RegionMeta }) => void;
  onSelectEvent?: (ev: MapEvent) => void;
}

const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

export const NeboskhylMap: React.FC<NeboskhylMapProps> = ({
  theme,
  level,
  alerts,
  events,
  now,
  layers,
  userPoint,
  selectedEventId,
  mode = 'view',
  pendingTarget,
  resetViewNonce,
  focusUserNonce,
  focusCoords,
  onRegionClick,
  onMapPointClick,
  onSelectEvent,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [activeGeo, setActiveGeo] = useState<RegionCollection | null>(GEO_CACHE[level] || null);
  const [borderGeo, setBorderGeo] = useState<Feature<Geometry> | null>(UKRAINE_BORDER_CACHE);
  const [hovered, setHovered] = useState<{
    region: RegionMeta;
    x: number;
    y: number;
  } | null>(null);

  const eventMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const tickMarkersRef = useRef<maplibregl.Marker[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const pendingMarkerRef = useRef<maplibregl.Marker | null>(null);

  // Keep latest callbacks in refs so MapLibre click handler never has stale closures
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onRegionClickRef = useRef(onRegionClick);
  onRegionClickRef.current = onRegionClick;
  const onMapPointClickRef = useRef(onMapPointClick);
  onMapPointClickRef.current = onMapPointClick;
  const onSelectEventRef = useRef(onSelectEvent);
  onSelectEventRef.current = onSelectEvent;

  // Load oblasts (for Ukraine outer border) and active level TopoJSON
  useEffect(() => {
    loadLevelGeo('oblast')
      .then(() => {
        if (UKRAINE_BORDER_CACHE) setBorderGeo(UKRAINE_BORDER_CACHE);
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadLevelGeo(level)
      .then((fc) => {
        if (!cancelled) setActiveGeo(fc);
      })
      .catch(console.error);
    return () => {
      cancelled = true;
    };
  }, [level]);

  // Alert lookup for fast styling & tooltip
  const alertLookup = useMemo(() => {
    const byId = new Map<string, ActiveAlert>();
    const partialByOblast = new Map<string, ActiveAlert[]>();
    const partialByRaion = new Map<string, ActiveAlert[]>();

    for (const a of alerts) {
      byId.set(a.regionId, a);
      if (a.level !== 'oblast' && a.oblastId) {
        const list = partialByOblast.get(a.oblastId) || [];
        list.push(a);
        partialByOblast.set(a.oblastId, list);
      }
      if (a.level === 'hromada' && a.raionId) {
        const list = partialByRaion.get(a.raionId) || [];
        list.push(a);
        partialByRaion.set(a.raionId, list);
      }
    }
    return { byId, partialByOblast, partialByRaion };
  }, [alerts]);

  function resolveRegionAlert(region: RegionMeta) {
    const direct = alertLookup.byId.get(region.id);
    if (direct) return { alert: direct, isPartial: false, partialCount: 0 };
    if (region.raionId) {
      const ra = alertLookup.byId.get(region.raionId);
      if (ra) return { alert: ra, isPartial: false, partialCount: 0, inheritedFrom: ra.regionName };
    }
    if (region.oblastId) {
      const oa = alertLookup.byId.get(region.oblastId);
      if (oa) return { alert: oa, isPartial: false, partialCount: 0, inheritedFrom: oa.regionName };
    }
    if (region.level === 'oblast') {
      const ch = alertLookup.partialByOblast.get(region.id);
      if (ch && ch.length > 0) return { alert: ch[0], isPartial: true, partialCount: ch.length };
    }
    if (region.level === 'raion') {
      const ch = alertLookup.partialByRaion.get(region.id);
      if (ch && ch.length > 0) return { alert: ch[0], isPartial: true, partialCount: ch.length };
    }
    return { alert: null, isPartial: false, partialCount: 0 };
  }

  // Enrich activeGeo with computed fill/border styling properties
  const styledRegionsGeo = useMemo<FeatureCollection>(() => {
    if (!activeGeo) return EMPTY_FC;
    return {
      type: 'FeatureCollection',
      features: activeGeo.features.map((f) => {
        const { alert, isPartial } = resolveRegionAlert(f.properties);
        const meta = alert && layers.showAlerts ? ALERT_TYPE_META[alert.alertType] : null;
        return {
          ...f,
          properties: {
            ...f.properties,
            _hasAlert: Boolean(meta),
            _fillColor: meta ? meta.color : '#000000',
            _fillOpacity: meta ? (isPartial ? 0.13 : meta.fillOpacity) : 0.0,
            _lineColor: meta
              ? meta.color
              : theme === 'dark'
                ? 'rgba(148, 163, 184, 0.22)'
                : 'rgba(71, 85, 105, 0.28)',
            _lineWidth: meta ? (isPartial ? 1.2 : 1.65) : level === 'hromada' ? 0.45 : 0.85,
          },
        };
      }),
    };
  }, [activeGeo, alertLookup, layers.showAlerts, theme, level]);

  // Helper to ensure custom sources & layers exist after initial load or theme switch
  const setupCustomLayers = (map: maplibregl.Map) => {
    if (!map.getSource('regions')) {
      map.addSource('regions', { type: 'geojson', data: styledRegionsGeo });
      map.addLayer({
        id: 'regions-fill',
        type: 'fill',
        source: 'regions',
        paint: {
          'fill-color': ['get', '_fillColor'],
          'fill-opacity': ['get', '_fillOpacity'],
        },
      });
      map.addLayer({
        id: 'regions-outline',
        type: 'line',
        source: 'regions',
        paint: {
          'line-color': ['get', '_lineColor'],
          'line-width': ['get', '_lineWidth'],
        },
      });
    }

    if (!map.getSource('ukraine-border')) {
      map.addSource('ukraine-border', {
        type: 'geojson',
        data: borderGeo || EMPTY_FC,
      });
      map.addLayer({
        id: 'ukraine-border-glow',
        type: 'line',
        source: 'ukraine-border',
        paint: {
          'line-color': '#2563eb',
          'line-width': 4.5,
          'line-opacity': 0.28,
          'line-blur': 3,
        },
      });
      map.addLayer({
        id: 'ukraine-border-line',
        type: 'line',
        source: 'ukraine-border',
        paint: {
          'line-color': '#3b82f6',
          'line-width': 1.75,
          'line-opacity': 0.9,
        },
      });
    }

    if (!map.getSource('forecast-cones')) {
      map.addSource('forecast-cones', { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'forecast-cones-fill',
        type: 'fill',
        source: 'forecast-cones',
        paint: {
          'fill-color': ['get', 'color'],
          'fill-opacity': 0.16,
        },
      });
    }

    if (!map.getSource('forecast-lines')) {
      map.addSource('forecast-lines', { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'forecast-lines-dash',
        type: 'line',
        source: 'forecast-lines',
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 2,
          'line-dasharray': [3, 3],
          'line-opacity': 0.85,
        },
      });
    }
  };

  // Initialize MapLibre once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: getBasemapStyleUrl(theme),
      center: [31.15, 48.55],
      zoom: 5.55,
      minZoom: 4,
      maxZoom: 13,
      attributionControl: false,
    });

    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');

    map.on('load', () => {
      setupCustomLayers(map);
      setMapReady(true);
    });

    map.on('mousemove', 'regions-fill', (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f || !f.properties) {
        setHovered(null);
        return;
      }
      const region: RegionMeta = {
        id: String(f.properties.id),
        name: String(f.properties.name),
        level: f.properties.level as AdminLevel,
        oblastId: f.properties.oblastId || undefined,
        oblastName: f.properties.oblastName || undefined,
        raionId: f.properties.raionId || undefined,
        raionName: f.properties.raionName || undefined,
      };
      map.getCanvas().style.cursor =
        modeRef.current === 'event' || modeRef.current === 'pick_user' ? 'crosshair' : 'pointer';
      setHovered({ region, x: e.originalEvent.clientX, y: e.originalEvent.clientY });
    });

    map.on('mouseleave', 'regions-fill', () => {
      map.getCanvas().style.cursor =
        modeRef.current === 'event' || modeRef.current === 'pick_user' ? 'crosshair' : '';
      setHovered(null);
    });

    map.on('click', (e: maplibregl.MapMouseEvent) => {
      const features = map.queryRenderedFeatures(e.point, { layers: ['regions-fill'] });
      const f = features[0];
      const region: RegionMeta | undefined = f?.properties
        ? {
            id: String(f.properties.id),
            name: String(f.properties.name),
            level: f.properties.level as AdminLevel,
            oblastId: f.properties.oblastId || undefined,
            oblastName: f.properties.oblastName || undefined,
            raionId: f.properties.raionId || undefined,
            raionName: f.properties.raionName || undefined,
          }
        : undefined;

      if (modeRef.current === 'event' || modeRef.current === 'pick_user') {
        onMapPointClickRef.current?.({
          lat: Number(e.lngLat.lat.toFixed(4)),
          lng: Number(e.lngLat.lng.toFixed(4)),
          region,
        });
        return;
      }

      if (modeRef.current === 'alerts' && region) {
        onRegionClickRef.current?.(region);
      }
    });

    mapRef.current = map;
    return () => {
      eventMarkersRef.current.forEach((m) => m.remove());
      eventMarkersRef.current.clear();
      tickMarkersRef.current.forEach((m) => m.remove());
      tickMarkersRef.current = [];
      userMarkerRef.current?.remove();
      pendingMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Switch basemap style on theme change
  const prevThemeRef = useRef(theme);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || prevThemeRef.current === theme) return;
    prevThemeRef.current = theme;
    setMapReady(false);
    map.setStyle(getBasemapStyleUrl(theme));
    map.once('style.load', () => {
      setupCustomLayers(map);
      setMapReady(true);
    });
  }, [theme]);

  // Update regions GeoJSON source
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const src = map.getSource('regions') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(styledRegionsGeo);
  }, [styledRegionsGeo, mapReady]);

  // Update Ukraine blue border source
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !borderGeo) return;
    const src = map.getSource('ukraine-border') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(borderGeo);
  }, [borderGeo, mapReady]);

  // Update target markers & forecast cones
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const coneFeatures: Feature[] = [];
    const lineFeatures: Feature[] = [];
    const activeIds = new Set<string>();

    // Clear old ETA tick markers
    tickMarkersRef.current.forEach((m) => m.remove());
    tickMarkersRef.current = [];

    for (const ev of events) {
      activeIds.add(ev.id);
      const pos = getLivePosition(ev, now, layers.deadReckoning);
      const isSelected = ev.id === selectedEventId;
      const meta = EVENT_TYPE_META[ev.type] || EVENT_TYPE_META.other;
      const rotation = ev.heading != null ? ev.heading : 0;

      // Build forecast cone if heading is set and forecast layer is on (or target selected)
      if (ev.heading != null && ev.speedKmh && (layers.showForecast || isSelected)) {
        const fc = buildForecastFeatures(
          pos.lat,
          pos.lng,
          ev.heading,
          ev.speedKmh,
          ev.color || meta.color,
          ev.id
        );
        coneFeatures.push(fc.cone);
        lineFeatures.push(fc.line);

        if (isSelected) {
          for (const t of fc.ticks) {
            const el = document.createElement('div');
            el.className = 'eta-tick-badge';
            el.textContent = t.properties.label;
            const tm = new maplibregl.Marker({ element: el, anchor: 'center' })
              .setLngLat(t.geometry.coordinates as [number, number])
              .addTo(map);
            tickMarkersRef.current.push(tm);
          }
        }
      }

      // Create or update HTML marker
      let marker = eventMarkersRef.current.get(ev.id);
      if (!marker) {
        const root = document.createElement('div');
        root.className = 'target-marker-wrap';
        root.addEventListener('click', (e) => {
          e.stopPropagation();
          onSelectEventRef.current?.(ev);
        });
        marker = new maplibregl.Marker({ element: root, anchor: 'center' })
          .setLngLat([pos.lng, pos.lat])
          .addTo(map);
        eventMarkersRef.current.set(ev.id, marker);
      } else {
        marker.setLngLat([pos.lng, pos.lat]);
      }

      const el = marker.getElement();
      el.className = `target-marker-wrap ${isSelected ? 'selected' : ''}`;

      if (layers.simplifiedTargets) {
        el.innerHTML = `
          <div class="target-simple" style="color:${ev.color || meta.color}">
            <div style="transform:rotate(${rotation}deg);display:flex">${getTargetSvgMarkup(ev.type, 18)}</div>
            ${ev.altitudeM ? `<span class="target-simple-alt">${ev.altitudeM} м</span>` : ''}
          </div>
        `;
      } else {
        el.innerHTML = `
          <div class="target-id-pill">${ev.trackNumber}</div>
          <div class="target-circle" style="background:${ev.color || meta.color};box-shadow:0 0 0 ${isSelected ? '4px rgba(255,255,255,0.45)' : '2px rgba(0,0,0,0.55)'}, 0 4px 12px rgba(0,0,0,0.5)">
            <div style="transform:rotate(${rotation}deg);display:flex;align-items:center;justify-content:center;color:#fff">
              ${getTargetSvgMarkup(ev.type, 15)}
            </div>
          </div>
          ${ev.count > 1 ? `<div class="target-count-badge" style="background:${ev.color || meta.color}">×${ev.count}</div>` : ''}
        `;
      }
    }

    // Remove deleted markers
    for (const [id, marker] of eventMarkersRef.current.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        eventMarkersRef.current.delete(id);
      }
    }

    // Admin pending target preview cone & pin
    if (pendingTarget) {
      if (pendingTarget.heading != null) {
        const fc = buildForecastFeatures(
          pendingTarget.lat,
          pendingTarget.lng,
          pendingTarget.heading,
          pendingTarget.speedKmh || 200,
          pendingTarget.color || '#f59e0b',
          'pending'
        );
        coneFeatures.push(fc.cone);
        lineFeatures.push(fc.line);
      }
      if (!pendingMarkerRef.current) {
        const el = document.createElement('div');
        el.className = 'pending-pin-dot';
        pendingMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
          .setLngLat([pendingTarget.lng, pendingTarget.lat])
          .addTo(map);
      } else {
        pendingMarkerRef.current.setLngLat([pendingTarget.lng, pendingTarget.lat]);
      }
    } else if (pendingMarkerRef.current) {
      pendingMarkerRef.current.remove();
      pendingMarkerRef.current = null;
    }

    const coneSrc = map.getSource('forecast-cones') as maplibregl.GeoJSONSource | undefined;
    const lineSrc = map.getSource('forecast-lines') as maplibregl.GeoJSONSource | undefined;
    coneSrc?.setData({ type: 'FeatureCollection', features: coneFeatures });
    lineSrc?.setData({ type: 'FeatureCollection', features: lineFeatures });
  }, [events, now, layers, selectedEventId, pendingTarget, mapReady]);

  // User position "Тут" marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (!userPoint) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }
    if (!userMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'user-here-marker';
      el.innerHTML = `<div class="user-here-dot"></div><div class="user-here-pill">Тут</div>`;
      userMarkerRef.current = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([userPoint.lng, userPoint.lat])
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat([userPoint.lng, userPoint.lat]);
    }
  }, [userPoint, mapReady]);

  // Camera actions: reset Ukraine view, focus user, focus coords
  useEffect(() => {
    if (!resetViewNonce || !mapRef.current) return;
    mapRef.current.flyTo({ center: [31.15, 48.55], zoom: 5.55, duration: 700 });
  }, [resetViewNonce]);

  useEffect(() => {
    if (!focusUserNonce || !userPoint || !mapRef.current) return;
    mapRef.current.flyTo({ center: [userPoint.lng, userPoint.lat], zoom: 8.2, duration: 700 });
  }, [focusUserNonce]);

  useEffect(() => {
    if (!focusCoords || !mapRef.current) return;
    mapRef.current.flyTo({
      center: [focusCoords.lng, focusCoords.lat],
      zoom: focusCoords.zoom ?? 7.8,
      duration: 650,
    });
  }, [focusCoords]);

  const hoveredInfo = hovered ? resolveRegionAlert(hovered.region) : null;

  return (
    <div className="nebo-map-container">
      <div ref={containerRef} className="nebo-map-canvas" />

      {mode === 'pick_user' && (
        <div className="nebo-mode-banner">
          📍 Клікніть по карті, щоб встановити вашу точку «Тут»
        </div>
      )}

      {mode === 'event' && (
        <div className="nebo-mode-banner" style={{ borderColor: 'rgba(245,158,11,0.55)', color: '#fbbf24' }}>
          🎯 Клікніть точку старту цілі (повторний клік — задає курс польоту)
        </div>
      )}

      {hovered && hoveredInfo && (
        <div
          className="nebo-tooltip"
          style={{
            left: Math.min(hovered.x + 14, window.innerWidth - 280),
            top: Math.min(hovered.y + 14, window.innerHeight - 130),
          }}
        >
          <div className="nebo-tooltip-title">{hovered.region.name}</div>
          {(hovered.region.raionName || hovered.region.oblastName) && (
            <div className="nebo-tooltip-sub">
              {[hovered.region.raionName, hovered.region.oblastName].filter(Boolean).join(' · ')}
            </div>
          )}
          <div className="nebo-tooltip-row">
            {hoveredInfo.alert ? (
              <>
                <span style={{ color: ALERT_TYPE_META[hoveredInfo.alert.alertType].color, fontWeight: 600 }}>
                  {hoveredInfo.isPartial
                    ? `Часткова (${hoveredInfo.partialCount})`
                    : ALERT_TYPE_META[hoveredInfo.alert.alertType].label}
                </span>
                <span className="mono">{formatDuration(hoveredInfo.alert.startedAt, now)}</span>
              </>
            ) : (
              <span style={{ color: '#22c55e', fontWeight: 600 }}>Без тривоги</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
