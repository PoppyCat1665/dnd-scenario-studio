import type { MediaAsset } from '../types/scenario';

export interface StarterSoundDef {
  id: string;
  name: string;
  kind: 'sfx' | 'bgm';
  description: string;
}

export const STARTER_SOUNDS: StarterSoundDef[] = [
  { id: 'sfx_hit', name: 'Sword Hit', kind: 'sfx', description: 'Crisp melee impact' },
  { id: 'sfx_magic', name: 'Magic Cast', kind: 'sfx', description: 'Sparkling arcane chime' },
  { id: 'sfx_heal', name: 'Heal Chime', kind: 'sfx', description: 'Warm restorative arpeggio' },
  { id: 'sfx_coin', name: 'Coin Flip', kind: 'sfx', description: 'Bright metallic ping' },
  { id: 'sfx_dice', name: 'Dice Roll', kind: 'sfx', description: 'Quick wooden/polyhedral clack' },
  { id: 'sfx_chest', name: 'Chest Open', kind: 'sfx', description: 'Rewarding treasure fanfare' },
  { id: 'sfx_door', name: 'Door Unlock', kind: 'sfx', description: 'Mechanical latch & chime' },
  { id: 'sfx_trap', name: 'Trap / Hurt', kind: 'sfx', description: 'Low warning buzz' },
  { id: 'sfx_victory', name: 'Victory Fanfare', kind: 'sfx', description: 'Triumphant 4-note chord' },
  { id: 'sfx_ambush', name: 'Ambush Alert', kind: 'sfx', description: 'Tense encounter sting' },
  { id: 'bgm_dungeon', name: 'Dungeon Ambience (Starter)', kind: 'bgm', description: 'Moody subterranean synth loop' },
  { id: 'bgm_battle', name: 'Battle Theme - Normal (Starter)', kind: 'bgm', description: 'Energetic chiptune battle loop' },
  { id: 'bgm_advantage', name: 'Battle Theme - Advantage (Starter)', kind: 'bgm', description: 'Upbeat heroic advantage theme' },
  { id: 'bgm_disadvantage', name: 'Battle Theme - Disadvantage (Starter)', kind: 'bgm', description: 'Tense ambush danger loop' },
  { id: 'bgm_boss', name: 'Boss Battle Theme (Starter)', kind: 'bgm', description: 'Intense dramatic boss showdown' },
  { id: 'bgm_town', name: 'Safe Haven (Starter)', kind: 'bgm', description: 'Calm melodic tavern/enclave loop' },
];

function isAudioAsset(a: MediaAsset): boolean {
  return a.kind === 'audio' || a.kind === 'sfx' || a.kind === 'music';
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private masterVolume = 0.5;
  private currentBgmId: string | null = null;
  private currentResolvedId: string | null = null;
  private bgmAudio: HTMLAudioElement | null = null;
  private bgmInterval: number | null = null;
  private overrides: Record<string, string> = {};

  public setOverrides(overrides?: Record<string, string>) {
    this.overrides = overrides ? { ...overrides } : {};
  }

  private resolveId(id: string | undefined): string | undefined {
    if (!id) return undefined;
    return this.overrides[id] || id;
  }

  private ensureCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) this.ctx = new Ctx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.bgmAudio) {
      this.bgmAudio.muted = m;
    }
  }

  public getVolume(): number {
    return this.masterVolume;
  }

  public setVolume(v: number) {
    this.masterVolume = Math.max(0, Math.min(1, v));
    if (this.bgmAudio) {
      this.bgmAudio.volume = this.masterVolume * 0.65;
    }
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    gainVal = 0.22,
    delay = 0,
    slideToFreq?: number
  ) {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideToFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideToFreq), start + duration);
    }

    const vol = Math.max(0.001, gainVal * this.masterVolume);
    gain.gain.setValueAtTime(vol, start);
    gain.gain.exponentialRampToValueAtTime(0.0008, start + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  public playSound(soundId: string | undefined, mediaPool: MediaAsset[] = [], volume = 1) {
    const resolvedId = this.resolveId(soundId);
    if (!resolvedId || this.muted) return;

    // 1. Check custom uploaded audio in Media Pool
    const asset = mediaPool.find(
      (a) => isAudioAsset(a) && (a.id === resolvedId || a.name.toLowerCase() === resolvedId.toLowerCase())
    );
    if (asset) {
      try {
        const audio = new Audio(asset.dataUrl);
        audio.volume = Math.max(0, Math.min(1, this.masterVolume * volume));
        audio.play().catch(() => {});
      } catch {
        // ignore playback errors
      }
      return;
    }

    // 2. Built-in Web Audio starter SFX
    const v = 0.25 * volume;
    switch (resolvedId) {
      case 'sfx_hit':
        this.playTone(220, 0.11, 'sawtooth', v, 0, 75);
        this.playTone(140, 0.09, 'square', v * 0.7, 0.02, 55);
        break;
      case 'sfx_magic':
        this.playTone(523, 0.14, 'sine', v, 0, 784);
        this.playTone(784, 0.18, 'triangle', v * 0.8, 0.07, 1046);
        break;
      case 'sfx_heal':
        this.playTone(440, 0.14, 'sine', v, 0);
        this.playTone(554, 0.14, 'sine', v, 0.08);
        this.playTone(659, 0.22, 'sine', v, 0.16);
        break;
      case 'sfx_coin':
        this.playTone(988, 0.08, 'sine', v, 0);
        this.playTone(1319, 0.18, 'sine', v, 0.06);
        break;
      case 'sfx_dice':
        this.playTone(320, 0.04, 'triangle', v * 0.8, 0, 180);
        this.playTone(410, 0.04, 'triangle', v * 0.8, 0.06, 210);
        this.playTone(360, 0.05, 'triangle', v * 0.8, 0.12, 240);
        break;
      case 'sfx_chest':
        this.playTone(523, 0.1, 'triangle', v, 0);
        this.playTone(659, 0.1, 'triangle', v, 0.09);
        this.playTone(784, 0.12, 'triangle', v, 0.18);
        this.playTone(1046, 0.26, 'sine', v * 1.1, 0.28);
        break;
      case 'sfx_door':
        this.playTone(260, 0.08, 'square', v * 0.7, 0);
        this.playTone(392, 0.16, 'triangle', v, 0.08);
        break;
      case 'sfx_trap':
        this.playTone(150, 0.18, 'sawtooth', v, 0, 65);
        this.playTone(110, 0.2, 'sawtooth', v * 0.8, 0.08, 50);
        break;
      case 'sfx_victory':
        this.playTone(523, 0.12, 'triangle', v, 0);
        this.playTone(659, 0.12, 'triangle', v, 0.11);
        this.playTone(784, 0.12, 'triangle', v, 0.22);
        this.playTone(1046, 0.38, 'triangle', v * 1.1, 0.34);
        break;
      case 'sfx_ambush':
        this.playTone(330, 0.1, 'sawtooth', v, 0, 440);
        this.playTone(466, 0.18, 'sawtooth', v, 0.09, 220);
        break;
      default:
        break;
    }
  }

  public startBgm(bgmId: string | undefined, mediaPool: MediaAsset[] = []) {
    const nextId = bgmId || null;
    const resolvedId = this.resolveId(nextId ?? undefined) ?? null;
    if (nextId === this.currentBgmId && resolvedId === this.currentResolvedId) return;
    this.stopBgm();
    if (!resolvedId) return;
    this.currentBgmId = nextId;
    this.currentResolvedId = resolvedId;

    // Custom uploaded audio loop
    const asset = mediaPool.find(
      (a) => isAudioAsset(a) && (a.id === resolvedId || a.name.toLowerCase() === resolvedId.toLowerCase())
    );
    if (asset) {
      try {
        const audio = new Audio(asset.dataUrl);
        audio.loop = true;
        audio.volume = this.masterVolume * 0.65;
        audio.muted = this.muted;
        audio.play().catch(() => {});
        this.bgmAudio = audio;
      } catch {
        // ignore
      }
      return;
    }

    // Built-in starter synth BGM loops
    const patterns: Record<string, { notes: number[]; stepMs: number; wave: OscillatorType; dur: number }> = {
      bgm_dungeon: { notes: [146.8, 174.6, 220, 164.8, 130.8, 164.8, 196, 146.8], stepMs: 480, wave: 'sine', dur: 0.42 },
      bgm_battle: { notes: [220, 261.6, 329.6, 293.7, 220, 349.2, 329.6, 261.6], stepMs: 240, wave: 'triangle', dur: 0.2 },
      bgm_advantage: { notes: [261.6, 329.6, 392, 523.3, 392, 440, 523.3, 587.3], stepMs: 210, wave: 'triangle', dur: 0.18 },
      bgm_disadvantage: { notes: [146.8, 155.6, 138.6, 130.8, 146.8, 174.6, 138.6, 123.5], stepMs: 230, wave: 'sawtooth', dur: 0.18 },
      bgm_boss: { notes: [196, 293.7, 233.1, 349.2, 220, 329.6, 261.6, 392], stepMs: 175, wave: 'sawtooth', dur: 0.16 },
      bgm_town: { notes: [261.6, 329.6, 392, 329.6, 293.7, 349.2, 440, 392], stepMs: 420, wave: 'sine', dur: 0.36 },
    };

    const pat = patterns[resolvedId];
    if (!pat) return;
    let idx = 0;
    const step = () => {
      if (!this.muted) {
        this.playTone(pat.notes[idx % pat.notes.length], pat.dur, pat.wave, 0.08);
      }
      idx++;
    };
    step();
    this.bgmInterval = window.setInterval(step, pat.stepMs);
  }

  public stopBgm() {
    this.currentBgmId = null;
    this.currentResolvedId = null;
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.src = '';
      this.bgmAudio = null;
    }
    if (this.bgmInterval !== null) {
      clearInterval(this.bgmInterval);
      this.bgmInterval = null;
    }
  }
}

export const audioEngine = new AudioEngine();
