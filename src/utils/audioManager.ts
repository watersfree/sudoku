import { AudioCue, AudioSettings, AudioScene, BgmTheme } from '../types';
import { hapticsService } from './haptics';

const SETTINGS_KEY = 'sudoku_audio_settings_v1';

const DEFAULT_SETTINGS: AudioSettings = {
  masterMuted: false,
  masterVolume: 1.0,
  sfxEnabled: true,
  sfxVolume: 0.65,
  bgmEnabled: false,
  bgmVolume: 0.18,
  bgmTheme: 'bowls',
  hapticsEnabled: true
};

class AudioManager {
  private ctx: AudioContext | null = null;
  private settings: AudioSettings = { ...DEFAULT_SETTINGS };
  
  // Gain & Space nodes
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private sfxDryGain: GainNode | null = null;
  private reverbConvolver: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;
  private bgmReverbConvolver: ConvolverNode | null = null;
  private bgmReverbGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private sharedNoiseBuffer: AudioBuffer | null = null;

  // D Major Pentatonic scale frequencies for numbers 1..9 (D3 to A4 across 2 octaves)
  private readonly PENTATONIC_PITCHES: Record<number, number> = {
    1: 146.83, // D3
    2: 164.81, // E3
    3: 185.00, // F#3
    4: 220.00, // A3
    5: 246.94, // B3
    6: 293.66, // D4
    7: 329.63, // E4
    8: 369.99, // F#4
    9: 440.00, // A4
  };
  
  // BGM-specific properties
  private droneOsc1: OscillatorNode | null = null;
  private droneOsc2: OscillatorNode | null = null;
  private droneGain: GainNode | null = null;
  private activeBgmSources = new Set<AudioScheduledSourceNode>();
  private bgmTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private bgmMantraStep: number = 0;
  private bgmActive: boolean = false;
  private bgmReplayMultiplier: number = 1.0; // Drops to 0.35 during replay
  private currentScene: AudioScene = 'home';
  private remainingEmptyCells: number = 40;
  private suspendTimeoutId: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.loadSettings();
    // Proactively hook unlock listeners on user interaction
    if (typeof window !== 'undefined') {
      const removeUnlockListeners = () => {
        window.removeEventListener('click', unlock);
        window.removeEventListener('keydown', unlock);
        window.removeEventListener('touchstart', unlock);
      };
      const unlock = () => {
        this.initContext();
        if (!this.ctx) return;
        if (this.ctx.state === 'running') {
          removeUnlockListeners();
          this.resumeBgmOnForeground();
          return;
        }
        if (this.ctx.state === 'suspended') {
          this.ctx.resume().then(() => {
            if (this.ctx?.state === 'running') {
              removeUnlockListeners();
              this.resumeBgmOnForeground();
            }
          }).catch(err => console.warn('Could not resume context:', err));
        }
      };
      window.addEventListener('click', unlock);
      window.addEventListener('keydown', unlock);
      window.addEventListener('touchstart', unlock);

      // Handle visibility changes to auto fade out/in and conserve power on background
      document.addEventListener('visibilitychange', () => {
        if (this.suspendTimeoutId) {
          clearTimeout(this.suspendTimeoutId);
          this.suspendTimeoutId = null;
        }

        if (document.hidden) {
          // Fade out quickly over 0.25s
          this.fadeBgm(0, 0.25);
          this.stopBgm(0.25);
          // Wait for fade-out to finish before suspending audio context so nothing gets frozen mid-sound
          this.suspendTimeoutId = setTimeout(() => {
            if (document.hidden && this.ctx && this.ctx.state === 'running') {
              this.ctx.suspend().catch(err => console.warn('Could not suspend audio context:', err));
            }
          }, 300);
        } else {
          if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume().then(() => {
              this.resumeBgmOnForeground();
            }).catch(err => console.warn('Could not resume audio context:', err));
          } else {
            this.resumeBgmOnForeground();
          }
        }
      });
    }
  }

  private loadSettings() {
    try {
      const saved = localStorage.getItem(SETTINGS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<AudioSettings>;
        this.settings = {
          masterMuted: typeof parsed.masterMuted === 'boolean' ? parsed.masterMuted : DEFAULT_SETTINGS.masterMuted,
          masterVolume: typeof parsed.masterVolume === 'number' && Number.isFinite(parsed.masterVolume)
            ? Math.max(0, Math.min(1, parsed.masterVolume))
            : (DEFAULT_SETTINGS.masterVolume ?? 1.0),
          sfxEnabled: typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : DEFAULT_SETTINGS.sfxEnabled,
          sfxVolume: typeof parsed.sfxVolume === 'number' && Number.isFinite(parsed.sfxVolume)
            ? Math.max(0, Math.min(1, parsed.sfxVolume))
            : DEFAULT_SETTINGS.sfxVolume,
          bgmEnabled: typeof parsed.bgmEnabled === 'boolean' ? parsed.bgmEnabled : DEFAULT_SETTINGS.bgmEnabled,
          bgmVolume: typeof parsed.bgmVolume === 'number' && Number.isFinite(parsed.bgmVolume)
            ? Math.max(0, Math.min(1, parsed.bgmVolume))
            : DEFAULT_SETTINGS.bgmVolume,
          bgmTheme: (parsed.bgmTheme === 'bowls' || parsed.bgmTheme === 'piano' || parsed.bgmTheme === 'rain')
            ? parsed.bgmTheme
            : DEFAULT_SETTINGS.bgmTheme,
          hapticsEnabled: typeof parsed.hapticsEnabled === 'boolean'
            ? parsed.hapticsEnabled
            : hapticsService.isEnabled(),
        };
      } else {
        this.settings.hapticsEnabled = hapticsService.isEnabled();
      }
      if (typeof this.settings.hapticsEnabled === 'boolean') {
        hapticsService.setEnabled(this.settings.hapticsEnabled);
      }
    } catch (e) {
      console.warn('Failed to load audio settings', e);
    }
  }

  public saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch (e) {
      console.warn('Failed to save audio settings', e);
    }
    this.updateGainValues();
  }

  public getSettings(): AudioSettings {
    return { ...this.settings };
  }

  public updateSettings(newSettings: Partial<AudioSettings>) {
    const oldTheme = this.settings.bgmTheme;
    this.settings = {
      ...this.settings,
      ...newSettings,
      masterVolume: newSettings.masterVolume === undefined
        ? (this.settings.masterVolume ?? 1.0)
        : Math.max(0, Math.min(1, newSettings.masterVolume)),
      sfxVolume: newSettings.sfxVolume === undefined
        ? this.settings.sfxVolume
        : Math.max(0, Math.min(1, newSettings.sfxVolume)),
      bgmVolume: newSettings.bgmVolume === undefined
        ? this.settings.bgmVolume
        : Math.max(0, Math.min(1, newSettings.bgmVolume)),
      bgmTheme: newSettings.bgmTheme || this.settings.bgmTheme || 'bowls',
      hapticsEnabled: newSettings.hapticsEnabled === undefined
        ? this.settings.hapticsEnabled
        : Boolean(newSettings.hapticsEnabled),
    };
    if (this.settings.hapticsEnabled !== undefined) {
      hapticsService.setEnabled(this.settings.hapticsEnabled);
    }
    const themeChanged = newSettings.bgmTheme && newSettings.bgmTheme !== oldTheme;
    this.saveSettings();
    
    // Start or stop BGM loop based on new settings
    if (
      this.settings.bgmEnabled &&
      !this.settings.masterMuted &&
      (this.currentScene === 'game' || this.currentScene === 'replay')
    ) {
      if (themeChanged && this.bgmActive) {
        this.stopBgm();
      }
      this.startBgm();
      this.fadeBgm(this.settings.bgmVolume * this.bgmReplayMultiplier, 0.3);
    } else {
      this.stopBgm();
    }
  }

  public setRemainingEmptyCells(count: number) {
    this.remainingEmptyCells = Math.max(0, Math.min(81, count));
  }

  private resumeBgmOnForeground() {
    if (
      this.settings.bgmEnabled &&
      !this.settings.masterMuted &&
      (this.currentScene === 'game' || this.currentScene === 'replay')
    ) {
      this.startBgm();
      this.fadeBgm(this.settings.bgmVolume * this.bgmReplayMultiplier, 0.5);
    }
  }

  private getSharedNoiseBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (!this.sharedNoiseBuffer || this.sharedNoiseBuffer.sampleRate !== this.ctx.sampleRate) {
      const duration = 1.0;
      const bufferSize = Math.floor(this.ctx.sampleRate * duration);
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.sharedNoiseBuffer = buffer;
    }
    return this.sharedNoiseBuffer;
  }

  private buildImpulseResponse(durationSec: number, decayRate: number): AudioBuffer {
    const rate = this.ctx!.sampleRate;
    const length = Math.floor(rate * durationSec);
    const impulse = this.ctx!.createBuffer(2, length, rate);
    const left = impulse.getChannelData(0);
    const right = impulse.getChannelData(1);

    for (let i = 0; i < length; i++) {
      const n = i / length;
      const decay = Math.exp(-n * decayRate);
      left[i] = (Math.random() * 2 - 1) * decay;
      right[i] = (Math.random() * 2 - 1) * decay;
    }
    return impulse;
  }

  private cancelAndHoldGain(param: AudioParam, time: number) {
    if (typeof param.cancelAndHoldAtTime === 'function') {
      param.cancelAndHoldAtTime(time);
    } else {
      const currentValue = param.value;
      param.cancelScheduledValues(time);
      param.setValueAtTime(currentValue, time);
    }
  }

  public duckBgm(duckMultiplier: number = 0.5, holdDuration: number = 0.12, recoverDuration: number = 0.4) {
    if (!this.ctx || !this.bgmGain || !this.settings.bgmEnabled || this.settings.masterMuted) return;
    const t = this.ctx.currentTime;
    const currentBase = this.settings.bgmVolume * this.bgmReplayMultiplier;
    const duckedVol = currentBase * duckMultiplier;

    this.cancelAndHoldGain(this.bgmGain.gain, t);
    this.bgmGain.gain.linearRampToValueAtTime(duckedVol, t + 0.03);
    this.bgmGain.gain.setValueAtTime(duckedVol, t + holdDuration);
    this.bgmGain.gain.linearRampToValueAtTime(currentBase, t + holdDuration + recoverDuration);
  }

  private initContext() {
    if (this.ctx) return;
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      this.ctx = new AudioContextClass();
      
      // Setup node hierarchy
      this.masterGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.bgmGain = this.ctx.createGain();
      this.compressor = this.ctx.createDynamicsCompressor();

      // Configure DynamicsCompressor for master output protection (avoid clipping)
      const t = this.ctx.currentTime;
      this.compressor.threshold.setValueAtTime(-12, t);
      this.compressor.knee.setValueAtTime(30, t);
      this.compressor.ratio.setValueAtTime(4, t);
      this.compressor.attack.setValueAtTime(0.003, t);
      this.compressor.release.setValueAtTime(0.25, t);
      
      // Setup SFX dry/wet reverb space routing (natural wooden room acoustics)
      const impulseBuffer = this.buildImpulseResponse(0.65, 3.2);
      this.reverbConvolver = this.ctx.createConvolver();
      this.reverbConvolver.buffer = impulseBuffer;

      this.reverbGain = this.ctx.createGain();
      this.reverbGain.gain.setValueAtTime(0.14, t); // 14% wet reverb send

      // Dedicated BGM reverb bus routed upstream of bgmGain so volume/mute/ducking/fades apply to wet tail too
      this.bgmReverbConvolver = this.ctx.createConvolver();
      this.bgmReverbConvolver.buffer = impulseBuffer;

      this.bgmReverbGain = this.ctx.createGain();
      this.bgmReverbGain.gain.setValueAtTime(0.14, t);

      this.sfxDryGain = this.ctx.createGain();
      this.sfxDryGain.gain.setValueAtTime(0.86, t); // 86% dry

      this.sfxGain.connect(this.sfxDryGain);
      this.sfxDryGain.connect(this.masterGain);

      this.sfxGain.connect(this.reverbConvolver);
      this.reverbConvolver.connect(this.reverbGain);
      this.reverbGain.connect(this.masterGain);

      this.bgmReverbConvolver.connect(this.bgmReverbGain);
      this.bgmReverbGain.connect(this.bgmGain);

      this.bgmGain.connect(this.masterGain);
      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);
      
      this.updateGainValues();
      
      // If BGM is enabled and context is already unlocked, start it now
      if (
        this.ctx.state === 'running' &&
        this.settings.bgmEnabled &&
        !this.settings.masterMuted &&
        (this.currentScene === 'game' || this.currentScene === 'replay')
      ) {
        this.startBgm();
      }
    } catch (e) {
      console.warn('Web Audio API is not supported in this browser.', e);
    }
  }

  private updateGainValues(includeBgm: boolean = true) {
    if (!this.masterGain || !this.sfxGain || !this.bgmGain || !this.ctx) return;
    const t = this.ctx.currentTime;
    
    // Master mute & volume (smooth transition to avoid zipper clicks)
    const masterVol = this.settings.masterVolume ?? 1.0;
    const targetMaster = this.settings.masterMuted ? 0 : masterVol;
    this.cancelAndHoldGain(this.masterGain.gain, t);
    this.masterGain.gain.setTargetAtTime(targetMaster, t, 0.02);
    
    // SFX Gain
    const targetSfx = this.settings.sfxEnabled ? this.settings.sfxVolume : 0;
    this.cancelAndHoldGain(this.sfxGain.gain, t);
    this.sfxGain.gain.setTargetAtTime(targetSfx, t, 0.02);
    
    // BGM Gain
    if (includeBgm) {
      const targetBgm = this.settings.bgmEnabled ? (this.settings.bgmVolume * this.bgmReplayMultiplier) : 0;
      this.cancelAndHoldGain(this.bgmGain.gain, t);
      this.bgmGain.gain.setTargetAtTime(targetBgm, t, 0.02);
    }
  }

  private fadeBgm(targetVolume: number, duration: number) {
    if (!this.ctx || !this.bgmGain) return;
    const currTime = this.ctx.currentTime;
    this.cancelAndHoldGain(this.bgmGain.gain, currTime);
    this.bgmGain.gain.linearRampToValueAtTime(targetVolume, currTime + Math.max(0.01, duration));
  }

  private playPlaceAudio(num?: number) {
    if (this.settings.masterMuted || !this.settings.sfxEnabled) return;
    this.initContext();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const t = this.ctx.currentTime;
    // Map number 1..9 to D-Major pentatonic scale (D3..A4 across two octaves)
    const basePitch = (num && this.PENTATONIC_PITCHES[num]) ? this.PENTATONIC_PITCHES[num] : 220;
    // Keep randomized variance subtle: ±2% pitch, ±10% gain
    const pitchJitter = 1 + (Math.random() - 0.5) * 0.04;
    const gainJitter = 1 + (Math.random() - 0.5) * 0.20;

    this.synthWoodClick(t, basePitch * pitchJitter, 0.12, 0.82 * gainJitter, true);
  }

  public playPlace(num?: number) {
    // 1. Tactile feedback triggers even when sound is muted/disabled
    void hapticsService.lightImpact();
    this.playPlaceAudio(num);
  }

  private playUnitCompleteAudio(multiCount: number = 1) {
    if (this.settings.masterMuted || !this.settings.sfxEnabled) return;
    this.initContext();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const t = this.ctx.currentTime;
    // BGM ducking: drop 6dB for ~150ms then recover
    this.duckBgm(0.5, 0.15, 0.35);
    this.synthUnitCompleteArpeggio(t, multiCount);
  }

  public playUnitComplete(multiCount: number = 1) {
    // 1. Tactile feedback triggers even when sound is muted/disabled
    void hapticsService.mediumImpact();
    this.playUnitCompleteAudio(multiCount);
  }

  private triggerHapticsForCue(cue: AudioCue) {
    switch (cue) {
      case 'number_pick':
      case 'undo':
      case 'redo':
      case 'blocked':
      case 'invalid':
        void hapticsService.selectionImpact();
        break;
      case 'place':
      case 'note':
      case 'erase':
      case 'checkpoint':
        void hapticsService.lightImpact();
        break;
      case 'conflict':
        void hapticsService.warningNotification();
        break;
      case 'unit_complete':
      case 'stack_complete':
      case 'climax_genius':
      case 'climax_kintsugi':
      case 'climax_chain':
        void hapticsService.mediumImpact();
        break;
      default:
        break;
    }
  }

  public playCue(cue: AudioCue) {
    // 1. Haptic feedback triggers regardless of audio mute status
    this.triggerHapticsForCue(cue);

    // 2. Audio checks: skip synthesis if muted or disabled
    if (this.settings.masterMuted || !this.settings.sfxEnabled) return;

    this.initContext();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const t = this.ctx.currentTime;

    switch (cue) {
      case 'number_pick':
        this.synthWoodClick(t, 260, 0.08, 0.4);
        break;
      case 'place':
        this.playPlaceAudio();
        break;
      case 'note':
        this.synthPencilScratch(t);
        break;
      case 'erase':
        this.synthPaperSweep(t);
        break;
      case 'blocked':
      case 'invalid':
        this.synthWoodThudShort(t);
        break;
      case 'conflict':
        this.synthConflictDissonance(t);
        break;
      case 'unit_complete':
        this.playUnitCompleteAudio(1);
        break;
      case 'undo':
        this.synthSweep(t, false);
        break;
      case 'redo':
        this.synthSweep(t, true);
        break;
      case 'hint':
        this.synthChime(t, 880, 0.6, 0.05);
        break;
      case 'answer_assistance':
        this.synthDualToneChime(t, 440, 587, 1.2, 0.4);
        break;
      case 'checkpoint':
        this.synthCheckpointSnap(t);
        break;
      case 'stack_complete':
        this.duckBgm(0.5, 0.18, 0.4);
        this.synthCardLanding(t);
        break;
      case 'rewind':
        this.synthRewindSweep(t);
        break;
      case 'replay_pulse':
        this.synthReplayPulse(t);
        break;
      case 'climax_genius':
        this.duckBgm(0.4, 0.3, 0.6);
        this.synthGlassArpeggio(t);
        break;
      case 'climax_kintsugi':
        this.duckBgm(0.4, 0.3, 0.6);
        this.synthCeramicRinging(t);
        break;
      case 'climax_chain':
        this.duckBgm(0.4, 0.3, 0.6);
        this.synthGlassArpeggio(t);
        break;
    }
  }

  // --- SHORT SFX SYNTHESIZERS ---

  private synthWoodClick(t: number, pitch: number, duration: number, gainVal: number, hasFelt: boolean = false) {
    if (!this.ctx || !this.sfxGain) return;
    
    const osc = this.ctx.createOscillator();
    const gainNode = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(pitch, t);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.4, t + duration);

    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(gainVal, t + 0.003);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(hasFelt ? 350 : 800, t);

    osc.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc.start(t);
    osc.stop(t + duration);

    // Add a tiny noise click for transient
    if (!hasFelt) {
      this.synthNoiseTransient(t, 0.01, 1500, gainVal * 0.4);
    }
  }

  private synthNoiseTransient(t: number, duration: number, bandCutoff: number, gainVal: number) {
    if (!this.ctx || !this.sfxGain) return;
    const noiseBuffer = this.getSharedNoiseBuffer();
    if (!noiseBuffer) return;

    const noiseNode = this.ctx.createBufferSource();
    noiseNode.buffer = noiseBuffer;
    noiseNode.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(bandCutoff, t);
    filter.Q.setValueAtTime(1.5, t);

    const gainNode = this.ctx.createGain();
    gainNode.gain.setValueAtTime(gainVal, t);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    noiseNode.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    const offset = Math.random() * noiseBuffer.duration;
    noiseNode.start(t, offset);
    noiseNode.stop(t + duration);
  }

  private synthPencilScratch(t: number) {
    if (!this.ctx || !this.sfxGain) return;
    const duration = 0.06;
    const noiseBuffer = this.getSharedNoiseBuffer();
    if (!noiseBuffer) return;

    const source = this.ctx.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(2000, t);

    const gainNode = this.ctx.createGain();
    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(0.12, t + 0.005);
    gainNode.gain.linearRampToValueAtTime(0.06, t + 0.03);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    source.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    const offset = Math.random() * noiseBuffer.duration;
    source.start(t, offset);
    source.stop(t + duration);
  }

  private synthPaperSweep(t: number) {
    if (!this.ctx || !this.sfxGain) return;
    const duration = 0.16;
    const noiseBuffer = this.getSharedNoiseBuffer();
    if (!noiseBuffer) return;

    const source = this.ctx.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1000, t);
    filter.frequency.exponentialRampToValueAtTime(600, t + duration);
    filter.Q.setValueAtTime(1.2, t);

    const gainNode = this.ctx.createGain();
    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(0.15, t + 0.04);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    source.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    const offset = Math.random() * noiseBuffer.duration;
    source.start(t, offset);
    source.stop(t + duration);
  }

  private synthWoodThudShort(t: number, pitch: number = 220, duration: number = 0.045, gainVal: number = 0.28) {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gainNode = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, t);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.5, t + duration);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(260, t);

    gainNode.gain.setValueAtTime(gainVal, t);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc.start(t);
    osc.stop(t + duration);
  }

  private synthConflictDissonance(t: number) {
    if (!this.ctx || !this.sfxGain) return;
    const duration = 0.22;
    [82, 87].forEach(f => {
      const osc = this.ctx!.createOscillator();
      const gainNode = this.ctx!.createGain();
      const filter = this.ctx!.createBiquadFilter();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(160, t);

      gainNode.gain.setValueAtTime(0, t);
      gainNode.gain.linearRampToValueAtTime(0.32, t + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(this.sfxGain!);

      osc.start(t);
      osc.stop(t + duration);
    });
  }

  private synthUnitCompleteArpeggio(t: number, multiCount: number) {
    if (!this.ctx || !this.sfxGain) return;
    // Ascending D-Major triad: D4 (293.66), F#4 (369.99), A4 (440.00)
    const baseNotes = [293.66, 369.99, 440.00];
    baseNotes.forEach((freq, idx) => {
      const noteTime = t + idx * 0.055;
      const osc = this.ctx!.createOscillator();
      const gainNode = this.ctx!.createGain();
      const filter = this.ctx!.createBiquadFilter();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, noteTime);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, noteTime);

      const duration = 0.42;
      gainNode.gain.setValueAtTime(0, noteTime);
      gainNode.gain.linearRampToValueAtTime(0.35, noteTime + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.001, noteTime + duration);

      osc.connect(filter);
      filter.connect(gainNode);
      gainNode.connect(this.sfxGain!);

      osc.start(noteTime);
      osc.stop(noteTime + duration);
    });

    // Multi-unit overtone chord for simultaneous lines combo
    if (multiCount >= 2) {
      const overtones = multiCount >= 3 ? [587.33, 739.99, 880.00] : [587.33, 880.00];
      overtones.forEach((freq, idx) => {
        const noteTime = t + 0.08 + idx * 0.05;
        const osc = this.ctx!.createOscillator();
        const gainNode = this.ctx!.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, noteTime);

        const duration = 0.55;
        gainNode.gain.setValueAtTime(0, noteTime);
        gainNode.gain.linearRampToValueAtTime(0.22, noteTime + 0.02);
        gainNode.gain.exponentialRampToValueAtTime(0.001, noteTime + duration);

        osc.connect(gainNode);
        gainNode.connect(this.sfxGain!);

        osc.start(noteTime);
        osc.stop(noteTime + duration);
      });
    }
  }

  private synthSweep(t: number, goesUp: boolean) {
    if (!this.ctx || !this.sfxGain) return;
    const duration = 0.15;
    const osc = this.ctx.createOscillator();
    const gainNode = this.ctx.createGain();

    osc.type = 'triangle';
    const startFreq = goesUp ? 350 : 700;
    const endFreq = goesUp ? 700 : 350;

    osc.frequency.setValueAtTime(startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(endFreq, t + duration);

    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(0.15, t + 0.02);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc.start(t);
    osc.stop(t + duration);
  }

  private synthChime(t: number, freq: number, duration: number, gainVal: number) {
    if (!this.ctx || !this.sfxGain) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gainNode = this.ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, t);

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2.01, t); // tiny detune for sparkle

    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(gainVal, t + 0.01);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + duration);
    osc2.stop(t + duration);
  }

  private synthDualToneChime(t: number, f1: number, f2: number, duration: number, gainVal: number) {
    if (!this.ctx || !this.sfxGain) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gainNode = this.ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(f1, t);

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(f2, t);

    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(gainVal, t + 0.05);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc1.connect(gainNode);
    osc2.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + duration);
    osc2.stop(t + duration);
  }

  private synthCheckpointSnap(t: number) {
    // Snap sound: two clicks very close together
    this.synthWoodClick(t, 180, 0.05, 0.4, true);
    this.synthWoodClick(t + 0.035, 140, 0.07, 0.5, true);
  }

  private synthCardLanding(t: number) {
    // Elegant card-dealing/sliding sound effect with rapid descending pitch clicks
    this.synthWoodClick(t, 260, 0.08, 0.45, true);
    this.synthWoodClick(t + 0.04, 220, 0.07, 0.50, true);
    this.synthWoodClick(t + 0.08, 180, 0.06, 0.55, true);
    this.synthWoodClick(t + 0.12, 140, 0.05, 0.60, true);
  }

  private synthRewindSweep(t: number) {
    if (!this.ctx || !this.sfxGain) return;
    const duration = 0.8;
    const noiseBuffer = this.getSharedNoiseBuffer();
    if (!noiseBuffer) return;

    const source = this.ctx.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(100, t);
    filter.frequency.exponentialRampToValueAtTime(1600, t + duration);
    filter.Q.setValueAtTime(1.5, t);

    const gainNode = this.ctx.createGain();
    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(0.2, t + duration * 0.8);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    source.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    const offset = Math.random() * noiseBuffer.duration;
    source.start(t, offset);
    source.stop(t + duration);
  }

  private synthReplayPulse(t: number) {
    if (!this.ctx || !this.sfxGain) return;
    const duration = 0.04;
    const osc = this.ctx.createOscillator();
    const gainNode = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(65, t);

    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(0.12, t + 0.002);
    gainNode.gain.exponentialRampToValueAtTime(0.001, t + duration);

    osc.connect(gainNode);
    gainNode.connect(this.sfxGain);

    osc.start(t);
    osc.stop(t + duration);
  }

  private synthGlassArpeggio(t: number) {
    const freqs = [392.00, 493.88, 587.33, 783.99, 987.77]; // G4, B4, D5, G5, B5 (Warm, elegant lowered octaves)
    freqs.forEach((freq, idx) => {
      this.synthChime(t + idx * 0.08, freq, 0.45, 0.10); // Softer volume (0.10 instead of 0.22) and wider spacing
    });
  }

  private synthCeramicRinging(t: number) {
    if (!this.ctx || !this.sfxGain) return;
    const baseFreq = 329.63; // E4: warm, meditative base pitch (down from 1100)
    const duration = 2.0; // Slightly longer, more lingering sustain
    const ratios = [1.0, 1.5, 2.0, 2.5]; // Balanced musical harmonic ratios
    
    const gainNode = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    
    // Slow, soft swell attack to remove any piercing snap/pop
    gainNode.gain.setValueAtTime(0, t);
    gainNode.gain.linearRampToValueAtTime(0.18, t + 0.12); // Smooth 120ms attack, softer volume
    gainNode.gain.exponentialRampToValueAtTime(0.0005, t + duration);
    
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(800, t); // Warm high cutoff
    filter.Q.setValueAtTime(2, t);

    filter.connect(gainNode);
    gainNode.connect(this.sfxGain);

    ratios.forEach((ratio, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      // Slight detune/vibrato for that genuine rich metallic/ceramic ring
      const freq = baseFreq * ratio;
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.linearRampToValueAtTime(freq + (idx % 2 === 0 ? 1.5 : -1.5), t + duration);
      
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + duration);
    });
  }

  // --- PROCEDURAL BGM ENGINE 《Quiet Grid / 静默方格》 ---

  public setAudioScene(scene: AudioScene) {
    this.currentScene = scene;
    if (scene === 'replay') {
      this.bgmReplayMultiplier = 0.35;
      if (this.settings.bgmEnabled && !this.settings.masterMuted) {
        this.startBgm();
        this.fadeBgm(this.settings.bgmVolume * this.bgmReplayMultiplier, 0.35);
      }
    } else if (scene === 'game') {
      this.bgmReplayMultiplier = 1.0;
      if (this.settings.bgmEnabled && !this.settings.masterMuted) {
        this.startBgm();
        this.fadeBgm(this.settings.bgmVolume, 0.5);
      }
    } else {
      this.bgmReplayMultiplier = 1.0;
      this.fadeBgm(0, 0.8);
      this.stopBgm();
    }
  }

  private startBgm() {
    this.initContext();
    if (!this.ctx || this.ctx.state !== 'running' || this.bgmActive) return;
    this.bgmActive = true;
    
    // Create soft warm drone oscillators
    try {
      const t = this.ctx.currentTime;
      this.droneGain = this.ctx.createGain();
      this.droneGain.gain.setValueAtTime(0, t);
      this.droneGain.connect(this.bgmGain!);
      
      // Fade in drone
      this.droneGain.gain.linearRampToValueAtTime(0.25, t + 1.5);

      // Drone Oscillator 1 (D2 = 73.42 Hz)
      this.droneOsc1 = this.ctx.createOscillator();
      this.droneOsc1.type = 'sine';
      this.droneOsc1.frequency.setValueAtTime(73.42, t);

      // Drone Oscillator 2 (A2 = 110.00 Hz)
      this.droneOsc2 = this.ctx.createOscillator();
      this.droneOsc2.type = 'triangle';
      this.droneOsc2.frequency.setValueAtTime(110.00, t);

      const droneFilter = this.ctx.createBiquadFilter();
      droneFilter.type = 'lowpass';
      droneFilter.frequency.setValueAtTime(140, t);

      this.droneOsc1.connect(droneFilter);
      this.droneOsc2.connect(droneFilter);
      droneFilter.connect(this.droneGain);

      this.droneOsc1.start(t);
      this.droneOsc2.start(t);

      // Start the Custom Mantra singing bowl player with natural breathing interval
      this.bgmMantraStep = 0;
      this.scheduleNextMantraNote();

      this.updateGainValues(false);
    } catch (err) {
      this.bgmActive = false;
      console.warn('Failed to start BGM drone:', err);
    }
  }

  private stopBgm(fadeSec: number = 0.8) {
    this.bgmActive = false;
    if (this.bgmTimeoutId) {
      clearTimeout(this.bgmTimeoutId);
      this.bgmTimeoutId = null;
    }
    
    // Fade out and stop drone on Web Audio timeline (no JS timer race)
    const fade = Math.max(0.05, fadeSec);
    if (this.ctx && this.droneGain) {
      const t = this.ctx.currentTime;
      this.cancelAndHoldGain(this.droneGain.gain, t);
      this.droneGain.gain.linearRampToValueAtTime(0, t + fade);
      
      const stopAt = t + fade + 0.05;
      try {
        this.droneOsc1?.stop(stopAt);
      } catch {}
      try {
        this.droneOsc2?.stop(stopAt);
      } catch {}
      
      this.droneOsc1 = null;
      this.droneOsc2 = null;
      this.droneGain = null;
    }

    const stopTime = this.ctx ? this.ctx.currentTime + fade : 0;
    for (const source of this.activeBgmSources) {
      try {
        if (this.ctx) {
          source.stop(stopTime);
        } else {
          source.stop();
        }
      } catch {
        // The node may already have reached its scheduled stop time.
      }
    }
    this.activeBgmSources.clear();
  }

  private scheduleNextMantraNote() {
    if (!this.bgmActive || !this.ctx || this.ctx.state !== 'running') return;
    
    // Calculate progress ratio (0 = initial empty board, 1 = near complete)
    const progress = 1 - Math.min(1, Math.max(0, this.remainingEmptyCells / 64));

    const theme = this.settings.bgmTheme || 'bowls';
    if (theme === 'piano') {
      this.playPianoNote(progress);
    } else if (theme === 'rain') {
      this.playQuietWhisperAmbience(progress);
    } else {
      this.playSingingBowlNote(progress);
    }
    
    // Dynamic breathing interval:
    // For 'rain' (静谧细语), provide unhurried, spacious breathing gaps (5.2s~6.8s) matching the singing bowl's cadence
    let minDelay = 4200 - progress * 1400;
    let jitter = 1400;
    if (theme === 'rain') {
      minDelay = 5200 - progress * 1000;
      jitter = 1500;
    }
    const delayMs = minDelay + Math.random() * jitter;
    
    this.bgmTimeoutId = setTimeout(() => {
      this.scheduleNextMantraNote();
    }, delayMs);
  }

  // --- Theme 1: Tibetan Singing Bowls (Acoustic resonance, purely pentatonic) ---
  private playSingingBowlNote(progress: number) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.bgmGain || !this.bgmActive) return;
    if (this.settings.masterMuted || !this.settings.bgmEnabled) return;

    const t = this.ctx.currentTime;
    // Pure D-Pentatonic fundamental frequencies across two octaves (non-religious)
    const basePitches = [146.83, 164.81, 220.00, 246.94, 293.66, 329.63, 440.00];
    const pitch = basePitches[this.bgmMantraStep % basePitches.length];
    this.bgmMantraStep = (this.bgmMantraStep + 1) % basePitches.length;

    try {
      const gainNode = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      
      let panner: StereoPannerNode | null = null;
      if (this.ctx.createStereoPanner) {
        panner = this.ctx.createStereoPanner();
        panner.pan.setValueAtTime((Math.random() * 1.0) - 0.5, t);
      }

      filter.type = 'lowpass';
      // Lowpass cutoff expands gently as puzzle progresses
      const cutoff = 550 + progress * 280 + Math.random() * 320;
      filter.frequency.setValueAtTime(cutoff, t);
      filter.frequency.exponentialRampToValueAtTime(cutoff * 0.45, t + 4.5);
      filter.Q.setValueAtTime(4 + Math.random() * 3, t);

      const oscillators: OscillatorNode[] = [];
      const partials = [
        { ratio: 1.0,  volume: 0.65, detune: 0 },
        { ratio: 1.5,  volume: 0.35, detune: (Math.random() - 0.5) * 1.2 },
        { ratio: 2.0,  volume: 0.45, detune: (Math.random() - 0.5) * 1.8 },
        { ratio: 2.73, volume: 0.22, detune: (Math.random() - 0.5) * 2.5 },
        { ratio: 3.41, volume: 0.16, detune: (Math.random() - 0.5) * 3.0 },
      ];

      partials.forEach(p => {
        if (!this.ctx) return;
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();

        o.type = Math.random() > 0.65 ? 'triangle' : 'sine';
        o.frequency.setValueAtTime(pitch * p.ratio, t);
        
        if (p.detune !== 0) {
          o.frequency.setValueAtTime(pitch * p.ratio + p.detune, t);
          o.frequency.linearRampToValueAtTime(pitch * p.ratio - p.detune, t + 2.5);
          o.frequency.linearRampToValueAtTime(pitch * p.ratio + p.detune, t + 5.0);
        }

        g.gain.setValueAtTime(0, t);
        const attackTime = 0.2 + Math.random() * 0.35;
        g.gain.linearRampToValueAtTime(p.volume, t + attackTime);
        const duration = 4.8 + Math.random() * 1.2;
        g.gain.exponentialRampToValueAtTime(0.0005, t + duration);

        o.connect(g);
        g.connect(filter);
        oscillators.push(o);
      });

      gainNode.gain.setValueAtTime(0, t);
      gainNode.gain.linearRampToValueAtTime(0.38, t + 0.45);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, t + 5.8);

      if (panner) {
        filter.connect(panner);
        panner.connect(gainNode);
      } else {
        filter.connect(gainNode);
      }
      gainNode.connect(this.bgmGain);

      oscillators.forEach(o => {
        this.activeBgmSources.add(o);
        o.addEventListener('ended', () => {
          this.activeBgmSources.delete(o);
        }, { once: true });
        o.start(t);
        o.stop(t + 6.0);
      });
    } catch (e) {
      console.warn('Could not schedule singing bowl note:', e);
    }
  }

  // --- Theme 2: Ambient Lo-Fi Felt Piano ---
  private playPianoNote(progress: number) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.bgmGain || !this.bgmActive) return;
    if (this.settings.masterMuted || !this.settings.bgmEnabled) return;

    const t = this.ctx.currentTime;
    // Four gentle Lo-Fi chords: Dmaj9, Bm9, Gmaj7, Asus4
    const chords = [
      [146.83, 220.00, 277.18, 329.63, 440.00], // D, A, C#, E, A
      [123.47, 185.00, 246.94, 293.66, 369.99], // B, F#, B, D, F#
      [196.00, 246.94, 293.66, 369.99, 440.00], // G, B, D, F#, A
      [146.83, 220.00, 293.66, 329.63, 440.00], // D, A, D, E, A
    ];
    const chord = chords[this.bgmMantraStep % chords.length];
    this.bgmMantraStep = (this.bgmMantraStep + 1) % chords.length;

    try {
      chord.forEach((freq, i) => {
        if (!this.ctx) return;
        const noteTime = t + i * (0.08 + Math.random() * 0.04);
        const osc = this.ctx.createOscillator();
        const gainNode = this.ctx.createGain();
        const filter = this.ctx.createBiquadFilter();

        osc.type = i === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, noteTime);

        filter.type = 'lowpass';
        const cutoff = 650 + progress * 350;
        filter.frequency.setValueAtTime(cutoff, noteTime);
        filter.frequency.exponentialRampToValueAtTime(cutoff * 0.5, noteTime + 3.0);

        const duration = 3.6 + Math.random() * 0.8;
        gainNode.gain.setValueAtTime(0, noteTime);
        gainNode.gain.linearRampToValueAtTime(0.18 / (i + 1), noteTime + 0.04);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, noteTime + duration);

        osc.connect(filter);
        filter.connect(gainNode);
        gainNode.connect(this.bgmGain!);

        this.activeBgmSources.add(osc);
        osc.addEventListener('ended', () => {
          this.activeBgmSources.delete(osc);
        }, { once: true });

        osc.start(noteTime);
        osc.stop(noteTime + duration);
      });
    } catch (e) {
      console.warn('Could not schedule lo-fi piano note:', e);
    }
  }

  // --- Theme 3: 静谧细语 · 云海仙山 (Inspired by 原神·庆云顶《云海之上》, Ethereal Chinese Pentatonic Ambient) ---
  private playQuietWhisperAmbience(progress: number) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.bgmGain || !this.bgmActive) return;
    if (this.settings.masterMuted || !this.settings.bgmEnabled) return;

    const t = this.ctx.currentTime;

    // Spacious, unhurried D-Major Pentatonic phrases with wide breathing gaps mirroring the Singing Bowls
    // Notes: D4 (293.66), F#4 (369.99), A4 (440.00), B4 (493.88),
    //        D5 (587.33), E5 (659.25), F#5 (739.99), A5 (880.00), B5 (987.77), D6 (1174.66)
    interface WhisperNote {
      freq: number;
      offset: number;
      gain: number;
    }

    const phrases: { rootFreq: number; notes: WhisperNote[] }[] = [
      // 0. 云起：F#5 仙音初响，A5 悠悠相和 (F#5 -> A5)
      {
        rootFreq: 146.83, // D3
        notes: [
          { freq: 739.99, offset: 0.00, gain: 0.22 },
          { freq: 880.00, offset: 1.90, gain: 0.19 },
        ],
      },
      // 1. 绝壁：B5 峰回路转，D6 破云初曦 (B5 -> D6)
      {
        rootFreq: 123.47, // B2
        notes: [
          { freq: 987.77, offset: 0.00, gain: 0.21 },
          { freq: 1174.66, offset: 1.85, gain: 0.24 },
        ],
      },
      // 2. 远眺：A5 凌虚独照，悠远留白 (A5 -> F#5)
      {
        rootFreq: 196.00, // G3
        notes: [
          { freq: 880.00, offset: 0.00, gain: 0.24 },
          { freq: 739.99, offset: 2.10, gain: 0.18 },
        ],
      },
      // 3. 仙踪：E5 沉思，D5 悠然归风 (E5 -> D5)
      {
        rootFreq: 110.00, // A2
        notes: [
          { freq: 659.25, offset: 0.00, gain: 0.20 },
          { freq: 587.33, offset: 1.95, gain: 0.22 },
        ],
      },
      // 4. 金顶：D5 温暖，B4 幽深静思 (D5 -> B4)
      {
        rootFreq: 146.83, // D3
        notes: [
          { freq: 587.33, offset: 0.00, gain: 0.22 },
          { freq: 493.88, offset: 2.05, gain: 0.18 },
        ],
      },
      // 5. 溪云：F#4 琴韵低吟，A4 仙露凝华 (F#4 -> A4)
      {
        rootFreq: 123.47, // B2
        notes: [
          { freq: 369.99, offset: 0.00, gain: 0.20 },
          { freq: 440.00, offset: 1.85, gain: 0.20 },
        ],
      },
      // 6. 破雾：A4 扶摇，D5 登仙极目 (A4 -> D5)
      {
        rootFreq: 196.00, // G3
        notes: [
          { freq: 440.00, offset: 0.00, gain: 0.20 },
          { freq: 587.33, offset: 1.90, gain: 0.23 },
        ],
      },
      // 7. 归真：D6 绝响回甘，F#5 绵延千古 (D6 -> F#5)
      {
        rootFreq: 146.83, // D3
        notes: [
          { freq: 1174.66, offset: 0.00, gain: 0.23 },
          { freq: 739.99, offset: 2.10, gain: 0.19 },
        ],
      },
    ];

    const currentPhrase = phrases[this.bgmMantraStep % phrases.length];
    this.bgmMantraStep = (this.bgmMantraStep + 1) % phrases.length;

    try {
      // 1. Soft airy mountain mist whisper with long 7-second breath (shared noise buffer)
      const noiseBuffer = this.getSharedNoiseBuffer();
      if (noiseBuffer) {
        const noiseSource = this.ctx.createBufferSource();
        noiseSource.buffer = noiseBuffer;
        noiseSource.loop = true;

        const bandpass = this.ctx.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.frequency.setValueAtTime(420 + progress * 100, t);
        bandpass.Q.setValueAtTime(2.4, t);

        const noiseGain = this.ctx.createGain();
        const noiseDuration = 7.0;
        noiseGain.gain.setValueAtTime(0, t);
        noiseGain.gain.linearRampToValueAtTime(0.026, t + 1.8);
        noiseGain.gain.linearRampToValueAtTime(0.020, t + 4.0);
        noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + noiseDuration);

        noiseSource.connect(bandpass);
        bandpass.connect(noiseGain);
        noiseGain.connect(this.bgmGain);

        this.activeBgmSources.add(noiseSource);
        noiseSource.addEventListener('ended', () => {
          this.activeBgmSources.delete(noiseSource);
        }, { once: true });

        noiseSource.start(t, Math.random() * noiseBuffer.duration);
        noiseSource.stop(t + noiseDuration);
      }

      // 2. Plucked Zither/Guzheng Root resonance: deep 7.8s lingering acoustic anchor
      const rootOsc = this.ctx.createOscillator();
      const rootGain = this.ctx.createGain();
      const rootFilter = this.ctx.createBiquadFilter();

      rootOsc.type = 'triangle';
      rootOsc.frequency.setValueAtTime(currentPhrase.rootFreq, t);

      rootFilter.type = 'lowpass';
      rootFilter.frequency.setValueAtTime(280 + progress * 80, t);

      const rootDur = 7.8;
      rootGain.gain.setValueAtTime(0, t);
      rootGain.gain.linearRampToValueAtTime(0.13, t + 0.025);
      rootGain.gain.exponentialRampToValueAtTime(0.06, t + 1.2);
      rootGain.gain.exponentialRampToValueAtTime(0.0001, t + rootDur);

      rootOsc.connect(rootFilter);
      rootFilter.connect(rootGain);
      rootGain.connect(this.bgmGain);

      this.activeBgmSources.add(rootOsc);
      rootOsc.addEventListener('ended', () => {
        this.activeBgmSources.delete(rootOsc);
      }, { once: true });

      rootOsc.start(t);
      rootOsc.stop(t + rootDur);

      // 3. Ethereal High Piano & Singing Strings: dual-detuned beating chorus with 7.5s long tail
      currentPhrase.notes.forEach((note, idx) => {
        if (!this.ctx) return;
        const noteTime = t + 0.20 + note.offset;

        // Dual detuned string oscillators for natural chorus beating
        const oscA = this.ctx.createOscillator();
        const oscB = this.ctx.createOscillator();
        const oscOvertone = this.ctx.createOscillator();
        const noteGain = this.ctx.createGain();
        const noteFilter = this.ctx.createBiquadFilter();

        oscA.type = 'triangle';
        oscB.type = 'sine';
        oscOvertone.type = 'sine';

        // Subtle 0.22 Hz detuning causes slow ~2.3s shimmering acoustic wave
        oscA.frequency.setValueAtTime(note.freq - 0.22, noteTime);
        oscB.frequency.setValueAtTime(note.freq + 0.22, noteTime);
        oscOvertone.frequency.setValueAtTime(note.freq * 2, noteTime);

        // Gentle acoustic lowpass filter sweeping from crisp strike to warm lingering tone
        noteFilter.type = 'lowpass';
        const cutoff = 1250 + progress * 500 + (note.freq > 700 ? 450 : 0);
        noteFilter.frequency.setValueAtTime(cutoff, noteTime);
        noteFilter.frequency.exponentialRampToValueAtTime(460, noteTime + 4.8);

        // Long lingering sustain: two-stage decay over 7.5 seconds
        const noteDur = 7.4 + Math.random() * 0.8;
        const effGain = note.gain * (0.85 + progress * 0.3);
        noteGain.gain.setValueAtTime(0, noteTime);
        // Soft singing hammer attack
        noteGain.gain.linearRampToValueAtTime(effGain, noteTime + 0.015);
        // Natural string bloom to warm body
        noteGain.gain.exponentialRampToValueAtTime(effGain * 0.62, noteTime + 0.75);
        // Long lingering tail
        noteGain.gain.exponentialRampToValueAtTime(0.0001, noteTime + noteDur);

        oscA.connect(noteFilter);
        oscB.connect(noteFilter);
        oscOvertone.connect(noteFilter);
        noteFilter.connect(noteGain);

        // Stereo spatial panner
        if (this.ctx.createStereoPanner) {
          const panner = this.ctx.createStereoPanner();
          const panVal = ((idx / Math.max(1, currentPhrase.notes.length - 1)) - 0.5) * 0.65;
          panner.pan.setValueAtTime(panVal, noteTime);
          noteGain.connect(panner);
          panner.connect(this.bgmGain!);

          // High 40% reverb send into dedicated BGM 0.65s convolution bus (governed by bgmGain)
          if (this.bgmReverbConvolver) {
            const sendGain = this.ctx.createGain();
            sendGain.gain.setValueAtTime(0.40, noteTime);
            panner.connect(sendGain);
            sendGain.connect(this.bgmReverbConvolver);
          }
        } else {
          noteGain.connect(this.bgmGain!);
          if (this.bgmReverbConvolver) {
            const sendGain = this.ctx.createGain();
            sendGain.gain.setValueAtTime(0.40, noteTime);
            noteGain.connect(sendGain);
            sendGain.connect(this.bgmReverbConvolver);
          }
        }

        const oscs = [oscA, oscB, oscOvertone];
        oscs.forEach(osc => {
          this.activeBgmSources.add(osc);
          osc.addEventListener('ended', () => {
            this.activeBgmSources.delete(osc);
          }, { once: true });
          osc.start(noteTime);
          osc.stop(noteTime + noteDur);
        });
      });
    } catch (e) {
      console.warn('Could not schedule quiet whisper ambience:', e);
    }
  }
}

export const audioManager = new AudioManager();
