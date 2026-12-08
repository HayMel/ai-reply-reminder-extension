/**
 * Offscreen audio synthesizer for MV3 notification chimes.
 * Generates clean, pleasant tones via Web Audio API with zero external audio assets.
 */

let audioCtx = null;

function getAudioContext() {
  if (!audioCtx || audioCtx.state === 'closed') {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextCtor();
  }
  return audioCtx;
}

function playTone(ctx, { freq, startOffset, duration, type = 'sine', peakGain = 0.16 }) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t0 = ctx.currentTime + startOffset;

  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);

  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

async function playChime(style = 'gentle') {
  const ctx = getAudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  if (style === 'crisp') {
    // Bright C6 -> G6 bell chime
    playTone(ctx, { freq: 1046.5, startOffset: 0, duration: 0.24, type: 'triangle', peakGain: 0.14 });
    playTone(ctx, { freq: 1567.98, startOffset: 0.1, duration: 0.34, type: 'sine', peakGain: 0.14 });
    return;
  }

  if (style === 'double') {
    // Distinct double-ping for high-priority reminders
    playTone(ctx, { freq: 880, startOffset: 0, duration: 0.16, type: 'sine', peakGain: 0.15 });
    playTone(ctx, { freq: 1174.66, startOffset: 0.11, duration: 0.18, type: 'sine', peakGain: 0.15 });
    playTone(ctx, { freq: 880, startOffset: 0.36, duration: 0.16, type: 'sine', peakGain: 0.15 });
    playTone(ctx, { freq: 1318.51, startOffset: 0.47, duration: 0.28, type: 'sine', peakGain: 0.16 });
    return;
  }

  // Default: 'gentle' — warm rising harmonic triad (E5 -> G#5 -> B5)
  playTone(ctx, { freq: 659.25, startOffset: 0, duration: 0.35, type: 'sine', peakGain: 0.13 });
  playTone(ctx, { freq: 830.61, startOffset: 0.12, duration: 0.35, type: 'sine', peakGain: 0.12 });
  playTone(ctx, { freq: 987.77, startOffset: 0.24, duration: 0.48, type: 'sine', peakGain: 0.13 });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message && message.type === 'PLAY_CHIME') {
    playChime(message.style || 'gentle')
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  return false;
});
