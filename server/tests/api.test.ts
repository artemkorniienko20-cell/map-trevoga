import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createTrevogaServer, type TrevogaServerInstance } from '../src/app.js';

describe('Trevoga Backend API', () => {
  let srv: TrevogaServerInstance;
  let baseUrl = '';
  let adminToken = '';

  before(async () => {
    srv = createTrevogaServer({
      dbPath: ':memory:',
      auth: {
        username: 'admin',
        password: 'test-password',
        jwtSecret: 'test-secret',
      },
      enableBackgroundTimers: false,
    });
    await new Promise<void>((resolve) => {
      srv.httpServer.listen(0, () => resolve());
    });
    const addr = srv.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    srv.stopBackgroundTimers();
    srv.io.close();
    await new Promise<void>((resolve) => srv.httpServer.close(() => resolve()));
    srv.db.close();
  });

  it('rejects invalid credentials and issues JWT on valid login', async () => {
    const badRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong' }),
    });
    assert.equal(badRes.status, 401);

    const okRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'test-password' }),
    });
    assert.equal(okRes.status, 200);
    const body = (await okRes.json()) as { token: string };
    assert.ok(body.token);
    adminToken = body.token;
  });

  it('blocks unauthenticated mutations with 401', async () => {
    const res = await fetch(`${baseUrl}/api/alerts/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ regionId: 'obl_0', alertType: 'air_raid' }),
    });
    assert.equal(res.status, 401);
  });

  it('toggles alerts on and off and records history with duration', async () => {
    const onRes = await fetch(`${baseUrl}/api/alerts/toggle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ regionId: 'obl_1', alertType: 'air_raid' }),
    });
    assert.equal(onRes.status, 200);
    const onData = (await onRes.json()) as { active: boolean };
    assert.equal(onData.active, true);

    const stateRes = await fetch(`${baseUrl}/api/state`);
    const state = (await stateRes.json()) as { alerts: Array<{ regionId: string }> };
    assert.equal(state.alerts.length, 1);
    assert.equal(state.alerts[0].regionId, 'obl_1');

    const offRes = await fetch(`${baseUrl}/api/alerts/toggle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ regionId: 'obl_1', alertType: 'air_raid' }),
    });
    assert.equal(offRes.status, 200);
    const offData = (await offRes.json()) as { active: boolean; durationSec: number };
    assert.equal(offData.active, false);
    assert.equal(typeof offData.durationSec, 'number');

    const histRes = await fetch(`${baseUrl}/api/history`);
    const history = (await histRes.json()) as Array<{ action: string }>;
    assert.ok(history.some((h) => h.action === 'started'));
    assert.ok(history.some((h) => h.action === 'ended'));
  });

  it('creates and deletes map events and handles TTL expiration', async () => {
    const createRes = await fetch(`${baseUrl}/api/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        type: 'missile',
        title: 'Ракета на Київ',
        description: 'Курс північно-західний',
        lat: 50.45,
        lng: 30.52,
        ttlMinutes: 15,
      }),
    });
    assert.equal(createRes.status, 201);
    const ev = (await createRes.json()) as { id: string; expiresAt: number };
    assert.ok(ev.id);
    assert.ok(ev.expiresAt > Date.now());

    // Simulate TTL expiry
    const expired = srv.db.deleteExpiredEvents(ev.expiresAt + 1000);
    assert.equal(expired.length, 1);
    assert.equal(expired[0].id, ev.id);
  });

  it('applies bulk actions and presets', async () => {
    const presetsRes = await fetch(`${baseUrl}/api/presets`);
    const presets = (await presetsRes.json()) as Array<{ id: string }>;
    assert.ok(presets.length >= 3);

    const applyRes = await fetch(`${baseUrl}/api/alerts/bulk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: 'apply_preset', presetId: presets[0].id }),
    });
    assert.equal(applyRes.status, 200);
    const applied = (await applyRes.json()) as { activated: number };
    assert.ok(applied.activated > 20);

    const clearRes = await fetch(`${baseUrl}/api/alerts/bulk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: 'all_off' }),
    });
    assert.equal(clearRes.status, 200);
    const cleared = (await clearRes.json()) as { cleared: number };
    assert.ok(cleared.cleared > 20);
  });
});
