// 轻量 8-bit Web Audio 像素音效合成器（零外部音频依赖，含静音开关）

const MUTE_KEY = 'civilbox_sfx_muted';

class PixelSfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try {
      this.muted = typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';
    } catch (e) { /* ignore */ }
  }

  isMuted() {
    return !!this.muted;
  }

  setMuted(v) {
    this.muted = !!v;
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch (e) { /* ignore */ }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    if (!this.muted) this.play('tap');
    return this.muted;
  }

  _ensureCtx() {
    if (this.muted || typeof window === 'undefined') return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!this.ctx) {
      try { this.ctx = new AC(); } catch (e) { return null; }
    }
    if (this.ctx.state === 'suspended') {
      try { this.ctx.resume(); } catch (e) { /* ignore */ }
    }
    return this.ctx;
  }

  _tone(freq, freqEnd, dur, type = 'triangle', vol = 0.06, delay = 0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd && freqEnd !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  play(kind = 'tap') {
    if (this.muted) return;
    switch (kind) {
      case 'tap':
        this._tone(540, 390, 0.04, 'triangle', 0.045);
        break;
      case 'tab':
        this._tone(440, 580, 0.05, 'square', 0.025);
        break;
      case 'spawn':
        this._tone(330, 620, 0.09, 'sine', 0.065);
        break;
      case 'bless':
      case 'cast':
        this._tone(523.25, 523.25, 0.09, 'triangle', 0.055, 0);
        this._tone(659.25, 659.25, 0.09, 'triangle', 0.055, 0.055);
        this._tone(783.99, 1046.5, 0.14, 'triangle', 0.05, 0.11);
        break;
      case 'war':
        this._tone(196, 146.8, 0.16, 'sawtooth', 0.04, 0);
        this._tone(293.66, 220, 0.2, 'sawtooth', 0.035, 0.08);
        break;
      case 'peace':
        this._tone(440, 440, 0.1, 'triangle', 0.05, 0);
        this._tone(554.37, 659.25, 0.16, 'triangle', 0.05, 0.07);
        break;
      case 'tech':
        this._tone(587.33, 587.33, 0.07, 'square', 0.022, 0);
        this._tone(739.99, 739.99, 0.07, 'square', 0.022, 0.06);
        this._tone(880, 1174.66, 0.14, 'triangle', 0.04, 0.12);
        break;
      case 'cancel':
        this._tone(360, 220, 0.06, 'triangle', 0.04);
        break;
      default:
        this._tone(480, 380, 0.04, 'triangle', 0.04);
        break;
    }
  }
}

export const sfx = new PixelSfx();
