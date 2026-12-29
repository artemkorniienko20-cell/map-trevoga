import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AdminLevel, RegionMeta } from '../../shared/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveRegionsPath(): string {
  const candidates = [
    path.resolve(__dirname, '../../shared/regions-index.json'),
    path.resolve(__dirname, '../../../shared/regions-index.json'),
    path.resolve(process.cwd(), 'shared/regions-index.json'),
    path.resolve(process.cwd(), '../shared/regions-index.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Could not find shared/regions-index.json. Run `npm run setup:geo` first.');
}

const allRegions: RegionMeta[] = JSON.parse(fs.readFileSync(resolveRegionsPath(), 'utf8'));
const regionById = new Map<string, RegionMeta>();
const regionsByLevel: Record<AdminLevel, RegionMeta[]> = {
  oblast: [],
  raion: [],
  hromada: [],
};

for (const r of allRegions) {
  regionById.set(r.id, r);
  regionsByLevel[r.level].push(r);
}

export function getAllRegions(): RegionMeta[] {
  return allRegions;
}

export function getRegionById(id: string): RegionMeta | undefined {
  return regionById.get(id);
}

export function getRegionsByLevel(level: AdminLevel): RegionMeta[] {
  return regionsByLevel[level];
}

export function getOblastByName(name: string): RegionMeta | undefined {
  const norm = name.toLowerCase().trim();
  return regionsByLevel.oblast.find(
    (r) =>
      r.name.toLowerCase() === norm ||
      r.name.toLowerCase().includes(norm) ||
      norm.includes(r.name.toLowerCase().replace(/\s+область$/i, ''))
  );
}

export function findRegionByName(name: string, level?: AdminLevel): RegionMeta | undefined {
  const norm = name.toLowerCase().trim();
  const pool = level ? regionsByLevel[level] : allRegions;
  return (
    pool.find((r) => r.name.toLowerCase() === norm) ||
    pool.find((r) => r.name.toLowerCase().includes(norm))
  );
}

export function getChildrenOfOblast(oblastId: string, level?: 'raion' | 'hromada'): RegionMeta[] {
  if (level) {
    return regionsByLevel[level].filter((r) => r.oblastId === oblastId);
  }
  return allRegions.filter((r) => r.oblastId === oblastId && r.level !== 'oblast');
}
