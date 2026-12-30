export type SoundMode = 'classic' | 'soft' | 'off';

let audioCtx: AudioContext | null = null;
let activeNodes: Array<{ stop?: () => void; disconnect: () => void }> = [];
let victoryAudio: HTMLAudioElement | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) audioCtx = new AudioCtx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function unlockAudio(): void {
  getCtx();
}

export function stopVictoryAnthem(): void {
  if (victoryAudio) {
    try {
      victoryAudio.pause();
      victoryAudio.currentTime = 0;
    } catch {}
  }
}

export function isVictoryAnthemPlaying(): boolean {
  return Boolean(victoryAudio && !victoryAudio.paused && !victoryAudio.ended);
}

export async function playVictoryAnthem(): Promise<boolean> {
  stopAllSounds();
  if (typeof window === 'undefined') return false;
  if (!victoryAudio) {
    victoryAudio = new Audio('/audio/victory-anthem.mp4');
    victoryAudio.preload = 'auto';
  }
  victoryAudio.currentTime = 0;
  victoryAudio.volume = 0.85;
  try {
    await victoryAudio.play();
    return true;
  } catch {
    return false;
  }
}

export function stopAllSounds(): void {
  stopVictoryAnthem();
  for (const node of activeNodes) {
    try {
      node.stop?.();
    } catch {}
    try {
      node.disconnect();
    } catch {}
  }
  activeNodes = [];
}

/**
 * Realistic Ukrainian civil-defense rotary siren (S-40 style)
 * using dual detuned horn oscillators, resonant megaphone filter,
 * subtle rotor vibrato, and urban echo tail.
 */
export function playAlertSiren(mode: SoundMode = 'classic'): void {
  if (mode === 'off') return;
  stopAllSounds();

  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  if (mode === 'soft') {
    // Gentle 2-tone notification without harsh siren
    [520, 660].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.22;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.1, start + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.38);
      activeNodes.push(osc, gain);
    });
    return;
  }

  // Classic realistic air-raid siren: 2 full wail cycles (~9.6 seconds)
  const cycles = 2;
  const riseDur = 2.1;
  const holdDur = 0.7;
  const fallDur = 1.9;
  const cycleDur = riseDur + holdDur + fallDur;
  const totalDur = cycles * cycleDur + 0.4;

  // Master gain + soft limiter/compressor
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);

  // Megaphone / outdoor horn resonant filter
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.Q.setValueAtTime(3.2, now);
  lowpass.frequency.setValueAtTime(650, now);

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'peaking';
  bandpass.frequency.setValueAtTime(880, now);
  bandpass.Q.setValueAtTime(1.8, now);
  bandpass.gain.setValueAtTime(5.5, now);

  // Subtle city-echo delay
  const delay = ctx.createDelay(0.5);
  delay.delayTime.setValueAtTime(0.24, now);
  const echoGain = ctx.createGain();
  echoGain.gain.setValueAtTime(0.22, now);

  // 3 oscillators: main horn sawtooth, detuned 2nd sawtooth, and lower rotor body triangle
  const osc1 = ctx.createOscillator();
  osc1.type = 'sawtooth';

  const osc2 = ctx.createOscillator();
  osc2.type = 'sawtooth';
  osc2.detune.setValueAtTime(8, now);

  const oscSub = ctx.createOscillator();
  oscSub.type = 'triangle';

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0.35, now);

  // Subtle rotor flutter (LFO on frequency)
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(6.5, now);
  const lfoGain = ctx.createGain();
  lfoGain.gain.setValueAtTime(3.2, now);
  lfo.connect(lfoGain);
  lfoGain.connect(osc1.frequency);
  lfoGain.connect(osc2.frequency);

  // Schedule realistic rotary pitch & volume sweeps
  const baseLow = 175;
  const peakHigh = 535;

  for (let c = 0; c < cycles; c++) {
    const t0 = now + c * cycleDur;
    const tPeak = t0 + riseDur;
    const tHoldEnd = tPeak + holdDur;
    const tEnd = tHoldEnd + fallDur;

    // Main pitch sweep (exponential feels like a real spinning motor)
    osc1.frequency.setValueAtTime(c === 0 ? 130 : baseLow, t0);
    osc1.frequency.exponentialRampToValueAtTime(peakHigh, tPeak);
    osc1.frequency.setValueAtTime(peakHigh, tHoldEnd);
    osc1.frequency.exponentialRampToValueAtTime(baseLow, tEnd);

    osc2.frequency.setValueAtTime(c === 0 ? 130 : baseLow, t0);
    osc2.frequency.exponentialRampToValueAtTime(peakHigh, tPeak);
    osc2.frequency.setValueAtTime(peakHigh, tHoldEnd);
    osc2.frequency.exponentialRampToValueAtTime(baseLow, tEnd);

    // Sub-octave rotor body
    oscSub.frequency.setValueAtTime((c === 0 ? 130 : baseLow) * 0.5, t0);
    oscSub.frequency.exponentialRampToValueAtTime(peakHigh * 0.5, tPeak);
    oscSub.frequency.setValueAtTime(peakHigh * 0.5, tHoldEnd);
    oscSub.frequency.exponentialRampToValueAtTime(baseLow * 0.5, tEnd);

    // Filter opens up as siren reaches peak pitch
    lowpass.frequency.setValueAtTime(550, t0);
    lowpass.frequency.exponentialRampToValueAtTime(1650, tPeak);
    lowpass.frequency.setValueAtTime(1650, tHoldEnd);
    lowpass.frequency.exponentialRampToValueAtTime(620, tEnd);

    // Dynamic loudness swells with RPM
    master.gain.linearRampToValueAtTime(0.16, tPeak);
    master.gain.setValueAtTime(0.16, tHoldEnd);
    master.gain.linearRampToValueAtTime(c === cycles - 1 ? 0.0001 : 0.075, tEnd);
  }

  // Routing: oscillators -> filters -> master -> destination (+ echo send)
  osc1.connect(lowpass);
  osc2.connect(lowpass);
  oscSub.connect(subGain);
  subGain.connect(lowpass);

  lowpass.connect(bandpass);
  bandpass.connect(master);

  master.connect(ctx.destination);
  master.connect(delay);
  delay.connect(echoGain);
  echoGain.connect(ctx.destination);

  osc1.start(now);
  osc2.start(now);
  oscSub.start(now);
  lfo.start(now);

  osc1.stop(now + totalDur);
  osc2.stop(now + totalDur);
  oscSub.stop(now + totalDur);
  lfo.stop(now + totalDur);

  activeNodes.push(
    osc1,
    osc2,
    oscSub,
    lfo,
    lfoGain,
    subGain,
    lowpass,
    bandpass,
    delay,
    echoGain,
    master
  );
}

export function playAllClearSound(mode: SoundMode = 'classic'): void {
  if (mode === 'off') return;
  stopAllSounds();
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [523.25, 659.25, 783.99]; // Calm C5-E5-G5 all-clear chime

  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = now + idx * 0.16;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.09, start + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.45);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.48);
    activeNodes.push(osc, gain);
  });
}

export function playEventPing(mode: SoundMode = 'classic'): void {
  if (mode === 'off') return;
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = mode === 'soft' ? 'sine' : 'triangle';
  osc.frequency.setValueAtTime(880, now);
  osc.frequency.exponentialRampToValueAtTime(580, now + 0.25);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(mode === 'soft' ? 0.06 : 0.11, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.3);
}
