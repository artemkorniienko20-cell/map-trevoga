import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ActiveAlert, AppSettings, AppStateSnapshot, MapEvent } from '../../../shared/types';
import {
  playAlertSiren,
  playAllClearSound,
  playEventPing,
  type SoundMode,
} from '../utils/sound';

interface SyncPayload extends AppStateSnapshot {
  soundHint?: 'alert_on' | 'alert_off' | 'event_new' | null;
}

export function useLiveState(soundMode: SoundMode | boolean) {
  const [alerts, setAlerts] = useState<ActiveAlert[]>([]);
  const [events, setEvents] = useState<MapEvent[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    mode: 'manual',
    apiTokenConfigured: false,
    apiSyncIntervalSec: 20,
    lastApiSyncAt: null,
    lastApiError: null,
  });
  const [onlineCount, setOnlineCount] = useState<number>(1);
  const [connected, setConnected] = useState<boolean>(false);
  const [now, setNow] = useState<number>(() => Date.now());

  const resolvedMode: SoundMode =
    typeof soundMode === 'boolean' ? (soundMode ? 'classic' : 'off') : soundMode;
  const soundRef = useRef<SoundMode>(resolvedMode);
  soundRef.current = resolvedMode;

  useEffect(() => {
    const ticker = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, []);

  useEffect(() => {
    const socket: Socket = io({
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));

    socket.on('state:sync', (payload: SyncPayload) => {
      setAlerts(payload.alerts || []);
      setEvents(payload.events || []);
      if (payload.settings) setSettings(payload.settings);
      if (typeof payload.onlineCount === 'number') setOnlineCount(payload.onlineCount);

      const mode = soundRef.current;
      if (mode !== 'off' && payload.soundHint) {
        if (payload.soundHint === 'alert_on') playAlertSiren(mode);
        else if (payload.soundHint === 'alert_off') playAllClearSound(mode);
        else if (payload.soundHint === 'event_new') playEventPing(mode);
      }
    });

    socket.on('online:count', (count: number) => {
      if (typeof count === 'number') setOnlineCount(count);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  return { alerts, events, settings, onlineCount, connected, now };
}
