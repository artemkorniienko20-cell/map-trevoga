import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { topology } from 'topojson-server';
import { presimplify, simplify, quantile } from 'topojson-simplify';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GEO_OUT = path.join(ROOT, 'client', 'public', 'geo');
const SHARED_OUT = path.join(ROOT, 'shared');

const BASE_URL = 'https://raw.githubusercontent.com/slawomirmatuszak/ukrainian_geodata/main';

function computeBBoxCenter(geometry) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  function walk(coords) {
    if (typeof coords[0] === 'number') {
      const [x, y] = coords;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    } else {
      for (const c of coords) walk(c);
    }
  }
  if (geometry && geometry.coordinates) {
    walk(geometry.coordinates);
  }
  return [
    Number(((minX + maxX) / 2).toFixed(4)),
    Number(((minY + maxY) / 2).toFixed(4)),
  ];
}

function pointInRing(pt, ring) {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInGeometry(pt, geometry) {
  if (!geometry) return false;
  if (geometry.type === 'Polygon') {
    return pointInRing(pt, geometry.coordinates[0]);
  }
  if (geometry.type === 'MultiPolygon') {
    for (const poly of geometry.coordinates) {
      if (pointInRing(pt, poly[0])) return true;
    }
  }
  return false;
}

function findContainingFeature(center, features) {
  for (const f of features) {
    if (pointInGeometry(center, f.geometry)) return f;
  }
  // Fallback: nearest center
  let best = features[0];
  let bestDist = Infinity;
  for (const f of features) {
    const c = f.properties.center;
    const d = (c[0] - center[0]) ** 2 + (c[1] - center[1]) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = f;
    }
  }
  return best;
}

function toCompactTopo(geojson, objectName, keepRatio, quantize = 4000) {
  let topo = topology({ [objectName]: geojson }, quantize);
  if (keepRatio < 1) {
    const pre = presimplify(topo);
    const minWeight = quantile(pre, keepRatio);
    topo = simplify(pre, minWeight);
  }
  // Round coordinates cleanly without destroying decimal degrees
  if (topo.transform) {
    topo.arcs = topo.arcs.map((arc) =>
      arc.map((pt) => [Math.round(pt[0]), Math.round(pt[1])])
    );
  } else {
    topo.arcs = topo.arcs.map((arc) =>
      arc.map((pt) => [Number(pt[0].toFixed(4)), Number(pt[1].toFixed(4))])
    );
  }
  return topo;
}

async function fetchJson(url) {
  console.log(`Downloading ${url}...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function main() {
  fs.mkdirSync(GEO_OUT, { recursive: true });
  fs.mkdirSync(SHARED_OUT, { recursive: true });

  const [oblastRaw, raionRaw, hromadaRaw] = await Promise.all([
    fetchJson(`${BASE_URL}/regiony.geojson`),
    fetchJson(`${BASE_URL}/rayony.geojson`),
    fetchJson(`${BASE_URL}/hromady.geojson`),
  ]);

  // 1. Normalize Oblasts
  const oblastByName = new Map();
  const oblastFeatures = oblastRaw.features.map((f, idx) => {
    const name = String(f.properties?.region || `Область ${idx + 1}`).trim();
    const id = `obl_${idx}`;
    const center = computeBBoxCenter(f.geometry);
    const normalized = {
      type: 'Feature',
      id,
      properties: {
        id,
        name,
        level: 'oblast',
        center,
      },
      geometry: f.geometry,
    };
    oblastByName.set(name.toLowerCase(), normalized);
    return normalized;
  });

  // Build rayon->oblast hint map from hromady
  const raionToOblastHint = new Map();
  for (const h of hromadaRaw.features) {
    const rName = String(h.properties?.rayon || '').trim();
    const oName = String(h.properties?.region || '').trim();
    if (rName && oName && !raionToOblastHint.has(rName.toLowerCase())) {
      raionToOblastHint.set(rName.toLowerCase(), oName);
    }
  }

  // 2. Normalize Raions
  const raionByKey = new Map();
  const raionFeatures = raionRaw.features.map((f, idx) => {
    const name = String(f.properties?.rayon || `Район ${idx + 1}`).trim();
    const id = `rai_${idx}`;
    const center = computeBBoxCenter(f.geometry);

    // Match parent oblast by point-in-polygon first (accurate even for duplicate names), fallback to hint
    let parentOblast = findContainingFeature(center, oblastFeatures);
    if (!parentOblast) {
      const hint = raionToOblastHint.get(name.toLowerCase());
      if (hint) parentOblast = oblastByName.get(hint.toLowerCase());
    }

    const oblastId = parentOblast?.properties.id || null;
    const oblastName = parentOblast?.properties.name || null;

    const normalized = {
      type: 'Feature',
      id,
      properties: {
        id,
        name,
        level: 'raion',
        oblastId,
        oblastName,
        center,
      },
      geometry: f.geometry,
    };
    raionByKey.set(`${(oblastName || '').toLowerCase()}::${name.toLowerCase()}`, normalized);
    raionByKey.set(name.toLowerCase(), normalized);
    return normalized;
  });

  // 3. Normalize Hromadas
  const hromadaFeatures = hromadaRaw.features.map((f, idx) => {
    const rawName = String(f.properties?.hromada || `Громада ${idx + 1}`).trim();
    const name = rawName.replace(/\s+територіальна громада$/i, ' ТГ');
    const id = `hro_${idx}`;
    const center = computeBBoxCenter(f.geometry);

    const oNameRaw = String(f.properties?.region || '').trim();
    const rNameRaw = String(f.properties?.rayon || '').trim();

    let parentOblast = oblastByName.get(oNameRaw.toLowerCase());
    if (!parentOblast) {
      parentOblast = findContainingFeature(center, oblastFeatures);
    }

    let parentRaion =
      raionByKey.get(`${(parentOblast?.properties.name || oNameRaw).toLowerCase()}::${rNameRaw.toLowerCase()}`) ||
      raionByKey.get(rNameRaw.toLowerCase());
    if (!parentRaion) {
      parentRaion = findContainingFeature(center, raionFeatures);
    }

    return {
      type: 'Feature',
      id,
      properties: {
        id,
        name,
        level: 'hromada',
        oblastId: parentOblast?.properties.id || parentRaion?.properties.oblastId || null,
        oblastName: parentOblast?.properties.name || parentRaion?.properties.oblastName || oNameRaw || null,
        raionId: parentRaion?.properties.id || null,
        raionName: parentRaion?.properties.name || rNameRaw || null,
        center,
      },
      geometry: f.geometry,
    };
  });

  const oblastGeo = { type: 'FeatureCollection', features: oblastFeatures };
  const raionGeo = { type: 'FeatureCollection', features: raionFeatures };
  const hromadaGeo = { type: 'FeatureCollection', features: hromadaFeatures };

  // Convert to compact TopoJSON (quantile: smaller keepRatio = more points kept; wait: in topojson-simplify quantile(pre, p) keeps p fraction)
  const oblastTopo = toCompactTopo(oblastGeo, 'regions', 0.5, 5000);
  const raionTopo = toCompactTopo(raionGeo, 'regions', 0.25, 5000);
  const hromadaTopo = toCompactTopo(hromadaGeo, 'regions', 0.15, 5000);

  const writeJson = (filePath, data) => {
    const str = JSON.stringify(data);
    fs.writeFileSync(filePath, str, 'utf8');
    console.log(`Wrote ${path.relative(ROOT, filePath)} (${(str.length / 1024).toFixed(1)} KB)`);
  };

  writeJson(path.join(GEO_OUT, 'oblasts.topo.json'), oblastTopo);
  writeJson(path.join(GEO_OUT, 'raions.topo.json'), raionTopo);
  writeJson(path.join(GEO_OUT, 'hromadas.topo.json'), hromadaTopo);

  // Build flat regions index for server & client search
  const index = [
    ...oblastFeatures.map((f) => f.properties),
    ...raionFeatures.map((f) => f.properties),
    ...hromadaFeatures.map((f) => f.properties),
  ];
  writeJson(path.join(SHARED_OUT, 'regions-index.json'), index);

  console.log(
    `Done! Oblasts: ${oblastFeatures.length}, Raions: ${raionFeatures.length}, Hromadas: ${hromadaFeatures.length}`
  );
}

main().catch((err) => {
  console.error('Failed to prepare geodata:', err);
  process.exit(1);
});
