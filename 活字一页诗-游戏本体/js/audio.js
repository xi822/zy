/* 音效层：全部用 WebAudio 实时合成
   不读任何音频文件，断网、双击都能响。首次交互时才创建上下文。 */

var SND = (function () {
  'use strict';

  var ctx = null;
  var master = null;
  var enabled = true;

  function ensure() {
    if (!enabled) return null;
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { enabled = false; return null; }
      try {
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = 0.5;
        master.connect(ctx.destination);
      } catch (e) {
        enabled = false;
        return null;
      }
    }
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
    return ctx;
  }

  function noiseBuffer(dur) {
    var len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  /* 噪声过带通：木块落盘、刷墨、揭纸都靠它 */
  function noise(dur, type, freq, q, peak, delay, sweepTo) {
    if (!ensure()) return;
    var t0 = ctx.currentTime + (delay || 0);
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer(dur);
    var flt = ctx.createBiquadFilter();
    flt.type = type || 'bandpass';
    flt.frequency.setValueAtTime(freq, t0);
    if (sweepTo) flt.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
    flt.Q.value = q || 1;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak || 0.2, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt); flt.connect(g); g.connect(master);
    src.start(t0); src.stop(t0 + dur + 0.02);
  }

  /* 正弦短音：五声音阶取音，避免现代和声味 */
  function tone(freq, dur, peak, delay, type) {
    if (!ensure()) return;
    var t0 = ctx.currentTime + (delay || 0);
    var o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak || 0.12, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  return {
    unlock: function () { ensure(); },
    /* 转盘、取字 */
    tile: function () { noise(0.05, 'bandpass', 1600, 1.4, 0.14); tone(520, 0.06, 0.05); },
    /* 字模落版 */
    place: function () { noise(0.075, 'bandpass', 900, 1.1, 0.24); tone(240, 0.09, 0.07, 0, 'sine'); },
    /* 取回 */
    take: function () { noise(0.06, 'bandpass', 1250, 1.2, 0.12); tone(400, 0.05, 0.04); },
    /* 刷墨，动一下响一下（调用方节流） */
    brush: function () { noise(0.16, 'bandpass', 380, 0.8, 0.10); },
    /* 揭纸 */
    paper: function () { noise(0.34, 'bandpass', 700, 0.7, 0.16, 0, 2600); },
    /* 钤印 */
    stamp: function () { tone(96, 0.20, 0.28, 0, 'sine'); noise(0.08, 'lowpass', 420, 0.8, 0.16); },
    /* 校勘正确 */
    right: function () { tone(659, 0.12, 0.08); tone(988, 0.14, 0.06, 0.08); },
    /* 校勘错误、横刷溢墨 */
    wrong: function () { tone(178, 0.16, 0.10, 0, 'triangle'); noise(0.12, 'lowpass', 300, 0.9, 0.12); },
    /* 成页、结算 */
    done: function () {
      tone(523, 0.18, 0.09);
      tone(659, 0.18, 0.08, 0.12);
      tone(784, 0.30, 0.08, 0.24);
    }
  };
})();
