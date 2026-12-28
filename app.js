(() => {
  'use strict';

  /* ============================================================
     1. Constants & Shared State
     ============================================================ */
  const DIVS_X = 10;
  const DIVS_Y = 8;
  const VOLTS_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10]; // V/div (1-2-5)
  const TIMEBASE_STEPS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]; // ms/div (1-2-5)
  const ROLL_THRESHOLD_MS = 50;                          // >= 50 ms/div enters ROLL mode (20 ms stays Y-T)
  const ROLL_RATE_HZ = 1000;                             // 1 ms (min, max) bins per second
  const ROLL_SECONDS = 12;                               // 12-second circular buffer
  const ROLL_CAPACITY = ROLL_RATE_HZ * ROLL_SECONDS;     // 12000 bins
  const MONITOR_GAIN_LEVEL = 0.05;                       // safe 5% gain
  const OSCILLATOR_NOMINAL_GAIN = 0.80;                  // 80% full-scale at 1.00x pre-amp
  const SCHMITT_HYSTERESIS_MAX = 0.025;                  // 2.5% full-scale Schmitt hysteresis band
  const SIGNAL_THRESHOLD = 0.008;
  const CLIP_THRESHOLD = 0.98;                           // true pre-gain raw clipping threshold
  const PHOSPHOR_BG_SOLID = 'rgb(2, 12, 5)';

  // FFT & Tuner constants
  const FFT_SIZE = 16384;
  const PREGAIN_FFT_SIZE = 512;
  const FFT_MIN_FREQ = 20;
  const FFT_MAX_FREQ = 20000;
  const FFT_MIN_DB = -100;
  const FFT_MAX_DB = 0;
  const FFT_GRID_FREQS = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  const FFT_GRID_LABELS = ['50', '100', '200', '500', '1k', '2k', '5k', '10k', '20k'];
  const FFT_DB_TICKS = [0, -20, -40, -60, -80, -100];
  const PEAK_HOLD_DECAY_DB_PER_SEC = 12;
  const TUNER_NOISE_FLOOR_DB = -62;
  const TUNER_UPDATE_INTERVAL_MS = 110;
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  // Stereo Lissajous test oscillator constants
  const LISSAJOUS_RATIOS = {
    '1:1': [1, 1],
    '1:2': [1, 2],
    '2:3': [2, 3],
    '3:4': [3, 4],
  };
  const LISSAJOUS_DRIFT_HZ = 0.22;

  const CH1_COLORS = {
    halo: '#2dff57',
    core: '#d8ffe0',
    coreGlow: '#7dff98',
  };

  const CH2_COLORS = {
    halo: '#4cf7c8',
    core: '#e2fff8',
    coreGlow: '#7dffb3',
  };

  const WAVE_LABELS = {
    sine: 'SİNÜS',
    square: 'KARE',
    sawtooth: 'TESTERE',
    triangle: 'ÜÇGEN',
  };

  const SOURCE_LABELS = {
    oscillator: 'OSİLATÖR',
    mic: 'MİKROFON',
    display: 'SEKME/PC',
    file: 'DOSYA',
  };

  const MODE_LABELS = {
    yt: 'Y-T',
    xy: 'X-Y',
    fft: 'FFT',
    split: 'SPLIT',
  };

  const CHANNEL_LABELS = {
    ch1: 'CH1',
    ch2: 'CH2',
    dual: 'DUAL',
  };

  const state = {
    powered: false,
    source: 'oscillator',   // 'oscillator' | 'mic' | 'display' | 'file'
    displayMode: 'yt',      // 'yt' | 'xy' | 'fft' | 'split'
    channelView: 'ch1',     // 'ch1' | 'ch2' | 'dual'
    inputGain: 1.0,         // 0.1 .. 10.0
    selectedMicId: '',
    audioMonitor: false,
    waveform: 'sine',
    frequency: 440,
    stereoTest: false,
    stereoRatio: '1:1',     // '1:1' | '1:2' | '2:3' | '3:4' | 'cube'
    xyWindow: 800,          // 512 .. 4096 samples (default 800)
    xyStyle: 'line',        // 'line' | 'dots'
    xyAnalogSmooth: true,   // Catmull-Rom 4x oversampling
    peakHold: true,
    fftSmoothing: 0.75,
    timebaseIndex: 5,       // 2 ms/div (1-2-5 default)
    voltsIndex: 5,          // 500 mV/div (1-2-5 default)
    vPosCh1: 0.0,           // -4.0 .. +4.0 div
    vPosCh2: 0.0,           // -4.0 .. +4.0 div
    hPos: 0.0,              // -5.0 .. +5.0 div
    triggerLevel: 0.0,
    persistence: 60,
    intensity: 75,
    hold: false,
    pureCrt: false,
    triggered: false,
    signalActive: false,
    clipActive: false,
    signalHoldUntil: 0,
    clipHoldUntil: 0,
    triggerHighlightUntil: 0,
    hPosHighlightUntil: 0,
    detectedFreq: null,     // { hz: number, note: string } | null
    sourceAlert: null,      // { type: 'warning'|'error'|'info', text: string } | null

    // Local audio file state
    fileName: '',
    fileLoaded: false,
    filePlaying: false,
    fileVolume: 0.65,
    fileDuration: 0,
    isSeekingFile: false,
  };

  /* ============================================================
     2. DOM References
     ============================================================ */
  const dom = {
    chassis: document.getElementById('chassis'),
    crtSection: document.getElementById('crt-section'),
    viewport: document.getElementById('crt-viewport'),
    phosphorCanvas: document.getElementById('crt-phosphor'),
    overlayCanvas: document.getElementById('crt-overlay'),
    crtHud: document.getElementById('crt-hud'),
    crtRollBadge: document.getElementById('crt-roll-badge'),
    crtHoldBadge: document.getElementById('crt-hold-badge'),
    crtDropOverlay: document.getElementById('crt-drop-overlay'),
    pureCrtExitZone: document.getElementById('pure-crt-exit-zone'),
    btnExitPureCrt: document.getElementById('btn-exit-pure-crt'),
    bezelMarkTop: document.getElementById('bezel-mark-top'),
    standbyMsg: document.getElementById('crt-standby-msg'),

    btnHold: document.getElementById('btn-hold'),
    btnSnapshot: document.getElementById('btn-snapshot'),
    btnPureCrt: document.getElementById('btn-pure-crt'),

    sourceButtons: Array.from(document.querySelectorAll('.source-btn')),
    micDeviceRow: document.getElementById('mic-device-row'),
    ctrlMicDevice: document.getElementById('ctrl-mic-device'),
    btnRefreshMics: document.getElementById('btn-refresh-mics'),
    displayCaptureRow: document.getElementById('display-capture-row'),
    btnReselectDisplay: document.getElementById('btn-reselect-display'),

    filePlayerRow: document.getElementById('file-player-row'),
    inputAudioFile: document.getElementById('input-audio-file'),
    btnPickFile: document.getElementById('btn-pick-file'),
    fileNameDisplay: document.getElementById('file-name-display'),
    btnFilePlay: document.getElementById('btn-file-play'),
    ctrlFileSeek: document.getElementById('ctrl-file-seek'),
    valFileTime: document.getElementById('val-file-time'),
    ctrlFileVol: document.getElementById('ctrl-file-vol'),
    valFileVol: document.getElementById('val-file-vol'),

    sourceAlert: document.getElementById('source-alert'),

    modeButtons: Array.from(document.querySelectorAll('.mode-btn')),

    btnPower: document.getElementById('btn-power'),
    btnPowerText: document.getElementById('btn-power-text'),
    audioSwitchRow: document.getElementById('audio-switch-row'),
    audioSwitchNote: document.getElementById('audio-switch-note'),
    toggleAudio: document.getElementById('toggle-audio'),

    moduleXy: document.getElementById('module-xy'),
    xyStyleButtons: Array.from(document.querySelectorAll('.xy-style-btn')),
    ctrlXyWindow: document.getElementById('ctrl-xy-window'),
    valXyWindow: document.getElementById('val-xy-window'),
    toggleXySmooth: document.getElementById('toggle-xy-smooth'),

    moduleFft: document.getElementById('module-fft'),
    togglePeakHold: document.getElementById('toggle-peak-hold'),
    ctrlFftSmooth: document.getElementById('ctrl-fft-smooth'),
    valFftSmooth: document.getElementById('val-fft-smooth'),

    channelGrid: document.getElementById('channel-grid'),
    channelButtons: Array.from(document.querySelectorAll('.channel-btn')),
    ctrlGain: document.getElementById('ctrl-gain'),
    valGain: document.getElementById('val-gain'),
    btnGainUnity: document.getElementById('btn-gain-unity'),

    moduleSignal: document.getElementById('module-signal'),
    waveButtons: Array.from(document.querySelectorAll('.wave-btn')),
    ctrlFreq: document.getElementById('ctrl-freq'),
    freqPresetButtons: Array.from(document.querySelectorAll('.btn-preset')),
    toggleStereoXy: document.getElementById('toggle-stereo-xy'),
    stereoRatioRow: document.getElementById('stereo-ratio-row'),
    ratioButtons: Array.from(document.querySelectorAll('.ratio-btn')),

    rowTimebase: document.getElementById('row-timebase'),
    rowVolts: document.getElementById('row-volts'),
    ctrlTimebase: document.getElementById('ctrl-timebase'),
    ctrlVolts: document.getElementById('ctrl-volts'),

    modulePosition: document.getElementById('module-position'),
    rowVPosCh1: document.getElementById('row-vpos-ch1'),
    rowVPosCh2: document.getElementById('row-vpos-ch2'),
    rowHPos: document.getElementById('row-hpos'),
    ctrlVPosCh1: document.getElementById('ctrl-vpos-ch1'),
    ctrlVPosCh2: document.getElementById('ctrl-vpos-ch2'),
    ctrlHPos: document.getElementById('ctrl-hpos'),
    valVPosCh1: document.getElementById('val-vpos-ch1'),
    valVPosCh2: document.getElementById('val-vpos-ch2'),
    valHPos: document.getElementById('val-hpos'),
    btnVPosCh1Zero: document.getElementById('btn-vpos-ch1-zero'),
    btnVPosCh2Zero: document.getElementById('btn-vpos-ch2-zero'),
    btnHPosZero: document.getElementById('btn-hpos-zero'),

    moduleTrigger: document.getElementById('module-trigger'),
    ctrlTrigger: document.getElementById('ctrl-trigger'),
    btnTriggerZero: document.getElementById('btn-trigger-zero'),
    ctrlPersistence: document.getElementById('ctrl-persistence'),
    ctrlIntensity: document.getElementById('ctrl-intensity'),

    valFreq: document.getElementById('val-freq'),
    valTimebase: document.getElementById('val-timebase'),
    valVolts: document.getElementById('val-volts'),
    valTrigger: document.getElementById('val-trigger'),
    valPersistence: document.getElementById('val-persistence'),
    valIntensity: document.getElementById('val-intensity'),
    triggerBadge: document.getElementById('trigger-mode-badge'),

    ledPower: document.getElementById('led-power'),
    ledSignal: document.getElementById('led-signal'),
    ledClip: document.getElementById('led-clip'),
    ledTrigger: document.getElementById('led-trigger'),
    ledAudio: document.getElementById('led-audio'),

    telSource: document.getElementById('tel-source'),
    telMode: document.getElementById('tel-mode'),
    telChannel: document.getElementById('tel-channel'),
    telWave: document.getElementById('tel-wave'),
    telFreq: document.getElementById('tel-freq'),
    telTime: document.getElementById('tel-time'),
    telVolts: document.getElementById('tel-volts'),
    telRate: document.getElementById('tel-rate'),

    hudCh1: document.getElementById('hud-ch1'),
    hudFreq: document.getElementById('hud-freq'),
    hudTime: document.getElementById('hud-time'),
    hudTrig: document.getElementById('hud-trig'),
  };

  /* ============================================================
     3. Formatting & Mapping Helpers
     ============================================================ */
  function sliderToGain(pos) {
    return Math.pow(10, (pos - 50) / 50);
  }

  function gainToSlider(gain) {
    const clamped = Math.max(0.1, Math.min(10, gain));
    return Math.round(50 + 50 * Math.log10(clamped));
  }

  function formatGain(g) {
    return g >= 9.995 ? '10.0x' : `${g.toFixed(2)}x`;
  }

  function sliderToFreq(val) {
    const raw = Math.pow(2000, Math.max(0, Math.min(1000, val)) / 1000);
    return raw < 100 ? Math.round(raw * 10) / 10 : Math.round(raw);
  }

  function freqToSlider(hz) {
    const clamped = Math.max(1, Math.min(2000, hz));
    return Math.round(1000 * (Math.log(clamped) / Math.log(2000)));
  }

  function formatFreq(hz) {
    return hz < 100 ? `${hz.toFixed(1)} Hz` : `${Math.round(hz)} Hz`;
  }

  function formatTimebase(ms) {
    if (ms < 1) return `${Math.round(ms * 1000)} µs/div`;
    if (ms < 1000) return `${ms} ms/div`;
    return `${ms / 1000} s/div`;
  }

  function formatVolts(v) {
    if (v < 1) return `${Math.round(v * 1000)} mV/div`;
    return `${v} V/div`;
  }

  function formatDivOffset(divVal) {
    const rounded = Math.abs(divVal) < 0.005 ? 0 : divVal;
    const sign = rounded >= 0 ? '+' : '';
    return `${sign}${rounded.toFixed(1)} div`;
  }

  function formatTrigger(v) {
    const sign = v >= 0 ? '+' : '';
    return `${sign}${v.toFixed(2)} V`;
  }

  function isRollModeActive() {
    return (
      (state.displayMode === 'yt' || state.displayMode === 'split') &&
      TIMEBASE_STEPS[state.timebaseIndex] >= ROLL_THRESHOLD_MS
    );
  }

  function formatSeconds(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const total = Math.floor(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function describePersistence(pct) {
    if (pct <= 15) return 'Çok Kısa';
    if (pct <= 38) return 'Kısa';
    if (pct <= 68) return 'Orta';
    if (pct <= 88) return 'Uzun';
    return 'Maks';
  }

  function freqToNote(hz) {
    const midi = Math.round(69 + 12 * Math.log2(hz / 440));
    const name = NOTE_NAMES[((midi % 12) + 12) % 12];
    const octave = Math.floor(midi / 12) - 1;
    return `${name}${octave}`;
  }

  function isSupportedAudioFile(file) {
    if (!file) return false;
    if (file.type && file.type.startsWith('audio/')) return true;
    return /\.(wav|flac|mp3|ogg|m4a)$/i.test(file.name || '');
  }

  function setAlert(type, text) {
    state.sourceAlert = text ? { type, text } : null;
    updateAlertUI();
  }

  /* ============================================================
     3b. Pure Vector 3D Wireframe Cube Generator (Reference Test)
     ============================================================ */
  const VectorCubeGen = (() => {
    const VERTICES = [
      [-1, -1, -1],
      [ 1, -1, -1],
      [ 1,  1, -1],
      [-1,  1, -1],
      [-1, -1,  1],
      [ 1, -1,  1],
      [ 1,  1,  1],
      [-1,  1,  1],
    ];
    // 4 continuous polylines covering all 12 unique cube edges exactly once
    const CHAINS = [
      [0, 1, 2, 3, 0, 4, 5, 6],
      [1, 5],
      [2, 6, 7, 4],
      [3, 7],
    ];
    const TOTAL_EDGES = 12;

    const projX = new Float32Array(8);
    const projY = new Float32Array(8);
    const bufL = new Float32Array(FFT_SIZE);
    const bufR = new Float32Array(FFT_SIZE);
    const silentFreq = new Float32Array(FFT_SIZE / 2).fill(FFT_MIN_DB);
    let lastRawPeakX = 0;
    let lastRawPeakY = 0;

    function fillBuffers(nowSec, gain, targetWindow) {
      const ay = nowSec * 0.85;
      const ax = 0.48 + Math.sin(nowSec * 0.55) * 0.35;
      const az = nowSec * 0.22;

      const cosY = Math.cos(ay);
      const sinY = Math.sin(ay);
      const cosX = Math.cos(ax);
      const sinX = Math.sin(ax);
      const cosZ = Math.cos(az);
      const sinZ = Math.sin(az);

      let rawMaxX = 0;
      let rawMaxY = 0;

      for (let i = 0; i < 8; i++) {
        const vx = VERTICES[i][0];
        const vy = VERTICES[i][1];
        const vz = VERTICES[i][2];

        // Rotate Y
        const x1 = vx * cosY + vz * sinY;
        const z1 = -vx * sinY + vz * cosY;
        // Rotate X
        const y2 = vy * cosX - z1 * sinX;
        const z2 = vy * sinX + z1 * cosX;
        // Rotate Z
        const x3 = x1 * cosZ - y2 * sinZ;
        const y3 = x1 * sinZ + y2 * cosZ;

        const persp = 2.2 / (3.4 - z2);
        const rx = x3 * persp * 0.72;
        const ry = y3 * persp * 0.72;
        if (Math.abs(rx) > rawMaxX) rawMaxX = Math.abs(rx);
        if (Math.abs(ry) > rawMaxY) rawMaxY = Math.abs(ry);
        projX[i] = rx * gain;
        projY[i] = ry * gain;
      }

      lastRawPeakX = rawMaxX;
      lastRawPeakY = rawMaxY;

      const samplesPerEdge = Math.max(24, Math.floor(Math.min(targetWindow, 960) / TOTAL_EDGES));
      const cycleLen = samplesPerEdge * TOTAL_EDGES;
      const cycleX = new Float32Array(cycleLen);
      const cycleY = new Float32Array(cycleLen);

      let pos = 0;
      for (let c = 0; c < CHAINS.length; c++) {
        const chain = CHAINS[c];
        for (let e = 0; e < chain.length - 1; e++) {
          const a = chain[e];
          const b = chain[e + 1];
          const axp = projX[a];
          const ayp = projY[a];
          const bxp = projX[b];
          const byp = projY[b];

          for (let s = 0; s < samplesPerEdge; s++) {
            const lin = samplesPerEdge > 1 ? s / (samplesPerEdge - 1) : 0;
            // Gentle cosine ease creates subtle dwell brightening at cube vertices
            const u = 0.5 - 0.5 * Math.cos(lin * Math.PI);
            cycleX[pos] = axp + (bxp - axp) * u;
            cycleY[pos] = ayp + (byp - ayp) * u;
            pos += 1;
          }
        }
      }

      // Align complete 12-edge cycle cleanly to the trailing end of the 4096 buffer
      const total = bufL.length;
      const offset = total % cycleLen;
      for (let i = 0; i < total; i++) {
        const idx = (i + cycleLen - offset) % cycleLen;
        bufL[i] = cycleX[idx];
        bufR[i] = cycleY[idx];
      }

      return { left: bufL, right: bufR };
    }

    function getSilentFreq() {
      return { left: silentFreq, right: silentFreq };
    }

    function getRawPeaks() {
      return { left: lastRawPeakX, right: lastRawPeakY };
    }

    return {
      fillBuffers,
      getSilentFreq,
      getRawPeaks,
    };
  })();

  /* ============================================================
     3c. 12-Second Circular ROLL Buffer (min/max envelope pairs)
     ============================================================ */
  const RollBuffer = (() => {
    const minL = new Float32Array(ROLL_CAPACITY);
    const maxL = new Float32Array(ROLL_CAPACITY);
    const minR = new Float32Array(ROLL_CAPACITY);
    const maxR = new Float32Array(ROLL_CAPACITY);
    let writeIdx = 0;
    let count = 0;
    let lastAudioTimeSec = -1;
    let rollMsAccumulator = 0;

    function reset() {
      writeIdx = 0;
      count = 0;
      lastAudioTimeSec = -1;
      rollMsAccumulator = 0;
      minL.fill(0);
      maxL.fill(0);
      minR.fill(0);
      maxR.fill(0);
    }

    function resyncClock(audioTimeSec) {
      lastAudioTimeSec = typeof audioTimeSec === 'number' ? audioTimeSec : -1;
      rollMsAccumulator = 0;
    }

    function push(audioTimeSec, sampleRate, left, right) {
      if (!left || !right || left.length === 0 || typeof audioTimeSec !== 'number') return;
      if (lastAudioTimeSec < 0) {
        lastAudioTimeSec = audioTimeSec;
        rollMsAccumulator = 0;
        return;
      }

      const rawDt = audioTimeSec - lastAudioTimeSec;
      if (rawDt <= 0) return; // Audio hardware clock has not advanced yet

      lastAudioTimeSec = audioTimeSec;
      const dt = Math.min(0.1, rawDt); // Cap long pauses/first frame at 0.1 s
      rollMsAccumulator += dt * 1000;

      const wholeMs = Math.floor(rollMsAccumulator);
      if (wholeMs <= 0) return;
      rollMsAccumulator -= wholeMs; // Retain fractional remainder for zero drift

      // Read exact trailing samples in chronological order (oldest -> newest)
      const samplesPerMs = sampleRate / 1000;
      const endSampleFloat = left.length - rollMsAccumulator * samplesPerMs;
      const startSampleFloat = Math.max(0, endSampleFloat - wholeMs * samplesPerMs);

      for (let m = 0; m < wholeMs; m++) {
        const s0 = Math.max(0, Math.min(left.length - 1, Math.floor(startSampleFloat + m * samplesPerMs)));
        const s1 = Math.max(s0 + 1, Math.min(left.length, Math.floor(startSampleFloat + (m + 1) * samplesPerMs)));
        let loL = left[s0];
        let hiL = loL;
        let loR = right[s0];
        let hiR = loR;
        for (let i = s0 + 1; i < s1; i++) {
          const vl = left[i];
          const vr = right[i];
          if (vl < loL) loL = vl;
          if (vl > hiL) hiL = vl;
          if (vr < loR) loR = vr;
          if (vr > hiR) hiR = vr;
        }
        minL[writeIdx] = loL;
        maxL[writeIdx] = hiL;
        minR[writeIdx] = loR;
        maxR[writeIdx] = hiR;
        writeIdx = (writeIdx + 1) % ROLL_CAPACITY;
        if (count < ROLL_CAPACITY) count += 1;
      }
    }

    function getSnapshot() {
      return { minL, maxL, minR, maxR, writeIdx, count };
    }

    function clone() {
      return {
        minL: new Float32Array(minL),
        maxL: new Float32Array(maxL),
        minR: new Float32Array(minR),
        maxR: new Float32Array(maxR),
        writeIdx,
        count,
      };
    }

    return {
      reset,
      resyncClock,
      push,
      getSnapshot,
      clone,
    };
  })();

  /* ============================================================
     4. Web Audio Engine (Multi-Source + Stereo File Player)
     ============================================================ */
  const AudioEngine = (() => {
    let ctx = null;
    let inputBus = null;
    let preGainSplitter = null;
    let preGainAnalyserL = null;
    let preGainAnalyserR = null;
    let preGainBufL = null;
    let preGainBufR = null;

    let preAmpGain = null;
    let splitter = null;
    let analyserL = null;
    let analyserR = null;
    let monitorGain = null;

    let timeBufferL = null;
    let timeBufferR = null;
    let freqBufferL = null;
    let freqBufferR = null;

    // Single-oscillator mono test source
    let oscillator = null;
    let oscBaseGain = null;

    // Dual-oscillator stereo Lissajous test source
    let oscillatorX = null;
    let oscillatorY = null;
    let gainX = null;
    let gainY = null;
    let stereoMerger = null;

    // Monitor tap node (pre-preAmp so %5 stays safe)
    let monitorTapNode = null;

    // External MediaStream source (mic / display)
    let mediaSourceNode = null;
    let activeStream = null;

    // Persistent Local Audio File source (single createMediaElementSource)
    const fileAudioEl = new Audio();
    fileAudioEl.preload = 'auto';
    let fileObjectUrl = null;
    let fileSourceNode = null;
    let fileVolumeGain = null;
    let fileConnected = false;

    let hasActiveSource = false;
    let vectorCubeActive = false;
    let isMonitorConnected = false;
    let disconnectTimer = null;
    let sessionToken = 0;

    // Keep player UI synced with HTML5 Audio element
    fileAudioEl.addEventListener('loadedmetadata', () => {
      state.fileDuration = Number.isFinite(fileAudioEl.duration) ? fileAudioEl.duration : 0;
      updateFilePlayerUI();
    });

    fileAudioEl.addEventListener('timeupdate', () => {
      if (!state.isSeekingFile) {
        updateFilePlayerUI();
      }
    });

    fileAudioEl.addEventListener('play', () => {
      state.filePlaying = true;
      updateFilePlayerUI();
    });

    fileAudioEl.addEventListener('pause', () => {
      state.filePlaying = false;
      updateFilePlayerUI();
    });

    fileAudioEl.addEventListener('ended', () => {
      state.filePlaying = false;
      updateFilePlayerUI();
    });

    function ensureContext() {
      if (ctx) return;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('Bu tarayıcı Web Audio API desteklemiyor.');
      }

      try {
        ctx = new AudioCtx({ latencyHint: 'interactive' });
      } catch (_) {
        ctx = new AudioCtx();
      }

      // Unity stereo input bus feeds BOTH raw pre-gain CLIP meter AND pre-amp gain stage
      inputBus = ctx.createGain();
      inputBus.gain.value = 1.0;
      inputBus.channelCount = 2;
      inputBus.channelCountMode = 'explicit';
      inputBus.channelInterpretation = 'speakers';

      // Lightweight raw pre-gain CLIP metering branch (fftSize: 512)
      preGainSplitter = ctx.createChannelSplitter(2);
      preGainAnalyserL = ctx.createAnalyser();
      preGainAnalyserR = ctx.createAnalyser();
      preGainAnalyserL.fftSize = PREGAIN_FFT_SIZE;
      preGainAnalyserL.smoothingTimeConstant = 0;
      preGainAnalyserR.fftSize = PREGAIN_FFT_SIZE;
      preGainAnalyserR.smoothingTimeConstant = 0;
      preGainBufL = new Float32Array(PREGAIN_FFT_SIZE);
      preGainBufR = new Float32Array(PREGAIN_FFT_SIZE);

      inputBus.connect(preGainSplitter);
      preGainSplitter.connect(preGainAnalyserL, 0);
      preGainSplitter.connect(preGainAnalyserR, 1);

      preAmpGain = ctx.createGain();
      preAmpGain.gain.value = state.inputGain;
      preAmpGain.channelCount = 2;
      preAmpGain.channelCountMode = 'explicit';
      preAmpGain.channelInterpretation = 'speakers';

      splitter = ctx.createChannelSplitter(2);
      analyserL = ctx.createAnalyser();
      analyserR = ctx.createAnalyser();
      monitorGain = ctx.createGain();

      analyserL.fftSize = FFT_SIZE;
      analyserL.minDecibels = FFT_MIN_DB;
      analyserL.maxDecibels = FFT_MAX_DB;
      analyserL.smoothingTimeConstant = state.fftSmoothing;

      analyserR.fftSize = FFT_SIZE;
      analyserR.minDecibels = FFT_MIN_DB;
      analyserR.maxDecibels = FFT_MAX_DB;
      analyserR.smoothingTimeConstant = state.fftSmoothing;

      monitorGain.gain.value = 0;

      // Persistent analysis graph (NOT connected to destination)
      inputBus.connect(preAmpGain);
      preAmpGain.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);

      // Persistent local audio file nodes (created once per AudioContext)
      fileSourceNode = ctx.createMediaElementSource(fileAudioEl);
      fileVolumeGain = ctx.createGain();
      fileVolumeGain.gain.value = state.fileVolume;

      timeBufferL = new Float32Array(analyserL.fftSize);
      timeBufferR = new Float32Array(analyserR.fftSize);
      freqBufferL = new Float32Array(analyserL.frequencyBinCount);
      freqBufferR = new Float32Array(analyserR.frequencyBinCount);
    }

    function connectMonitor() {
      if (!ctx || !monitorTapNode || !monitorGain) return;
      if (state.source !== 'oscillator') return; // Strictly Oscillator mode only

      if (disconnectTimer !== null) {
        clearTimeout(disconnectTimer);
        disconnectTimer = null;
      }
      if (!isMonitorConnected) {
        monitorTapNode.connect(monitorGain);
        monitorGain.connect(ctx.destination);
        isMonitorConnected = true;
      }
      const now = ctx.currentTime;
      monitorGain.gain.cancelScheduledValues(now);
      monitorGain.gain.setValueAtTime(monitorGain.gain.value, now);
      monitorGain.gain.linearRampToValueAtTime(MONITOR_GAIN_LEVEL, now + 0.025);
    }

    function disconnectMonitor(immediate) {
      if (!ctx || !monitorGain || !isMonitorConnected) return;
      const now = ctx.currentTime;
      monitorGain.gain.cancelScheduledValues(now);
      monitorGain.gain.setValueAtTime(monitorGain.gain.value, now);

      const finishDisconnect = () => {
        if (!isMonitorConnected) return;
        if (monitorTapNode) {
          try { monitorTapNode.disconnect(monitorGain); } catch (_) { /* ignore */ }
        }
        try { monitorGain.disconnect(ctx.destination); } catch (_) { /* ignore */ }
        isMonitorConnected = false;
      };

      if (immediate) {
        monitorGain.gain.setValueAtTime(0, now);
        finishDisconnect();
      } else {
        monitorGain.gain.linearRampToValueAtTime(0, now + 0.02);
        disconnectTimer = setTimeout(() => {
          disconnectTimer = null;
          finishDisconnect();
        }, 35);
      }
    }

    function safeStopAndDisconnectOsc(node) {
      if (!node) return;
      try { node.stop(); } catch (_) { /* ignore */ }
      try { node.disconnect(); } catch (_) { /* ignore */ }
    }

    function safeDisconnect(node) {
      if (!node) return;
      try { node.disconnect(); } catch (_) { /* ignore */ }
    }

    function stopStreamTracks(stream) {
      if (!stream) return;
      stream.getTracks().forEach((track) => {
        track.onended = null;
        try { track.stop(); } catch (_) { /* ignore */ }
      });
    }

    function disconnectFileSource() {
      if (!fileAudioEl.paused) {
        fileAudioEl.pause();
      }
      if (!fileConnected) return;
      if (fileSourceNode) {
        try { fileSourceNode.disconnect(inputBus); } catch (_) { /* ignore */ }
        try { fileSourceNode.disconnect(fileVolumeGain); } catch (_) { /* ignore */ }
      }
      if (fileVolumeGain) {
        try { fileVolumeGain.disconnect(ctx.destination); } catch (_) { /* ignore */ }
      }
      fileConnected = false;
    }

    function cleanupActiveSource() {
      sessionToken += 1;
      disconnectMonitor(true);
      monitorTapNode = null;

      safeStopAndDisconnectOsc(oscillator);
      oscillator = null;
      safeDisconnect(oscBaseGain);
      oscBaseGain = null;

      safeStopAndDisconnectOsc(oscillatorX);
      oscillatorX = null;
      safeStopAndDisconnectOsc(oscillatorY);
      oscillatorY = null;
      safeDisconnect(gainX);
      gainX = null;
      safeDisconnect(gainY);
      gainY = null;
      safeDisconnect(stereoMerger);
      stereoMerger = null;

      safeDisconnect(mediaSourceNode);
      mediaSourceNode = null;

      if (activeStream) {
        stopStreamTracks(activeStream);
        activeStream = null;
      }

      disconnectFileSource();

      hasActiveSource = false;
      vectorCubeActive = false;

      if (preGainBufL) preGainBufL.fill(0);
      if (preGainBufR) preGainBufR.fill(0);
      if (timeBufferL) timeBufferL.fill(0);
      if (timeBufferR) timeBufferR.fill(0);
      if (freqBufferL) freqBufferL.fill(FFT_MIN_DB);
      if (freqBufferR) freqBufferR.fill(FFT_MIN_DB);
    }

    function applyStereoFrequencies(baseHz, immediate) {
      if (!ctx || !oscillatorX || !oscillatorY) return;
      const [rx, ry] = LISSAJOUS_RATIOS[state.stereoRatio] || [1, 1];
      const fX = baseHz;
      const fY = baseHz * (ry / rx) + LISSAJOUS_DRIFT_HZ;
      const now = ctx.currentTime;
      if (immediate) {
        oscillatorX.frequency.setValueAtTime(fX, now);
        oscillatorY.frequency.setValueAtTime(fY, now);
      } else {
        oscillatorX.frequency.setTargetAtTime(fX, now, 0.008);
        oscillatorY.frequency.setTargetAtTime(fY, now, 0.008);
      }
    }

    async function startOscillator() {
      ensureContext();
      cleanupActiveSource();

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      if (state.stereoTest && state.stereoRatio === 'cube') {
        // Pure silent vector cube reference — no audio oscillators needed
        vectorCubeActive = true;
        hasActiveSource = true;
        return true;
      }

      if (state.stereoTest) {
        oscillatorX = ctx.createOscillator();
        oscillatorY = ctx.createOscillator();
        gainX = ctx.createGain();
        gainY = ctx.createGain();
        stereoMerger = ctx.createChannelMerger(2);

        oscillatorX.type = state.waveform;
        oscillatorY.type = state.waveform;
        gainX.gain.value = OSCILLATOR_NOMINAL_GAIN;
        gainY.gain.value = OSCILLATOR_NOMINAL_GAIN;

        applyStereoFrequencies(state.frequency, true);

        oscillatorX.connect(gainX);
        gainX.connect(stereoMerger, 0, 0);

        oscillatorY.connect(gainY);
        gainY.connect(stereoMerger, 0, 1);

        stereoMerger.connect(inputBus);
        monitorTapNode = stereoMerger;

        oscillatorX.start();
        oscillatorY.start();
      } else {
        oscillator = ctx.createOscillator();
        oscBaseGain = ctx.createGain();

        oscillator.type = state.waveform;
        oscillator.frequency.setValueAtTime(state.frequency, ctx.currentTime);
        oscBaseGain.gain.value = OSCILLATOR_NOMINAL_GAIN;

        oscillator.connect(oscBaseGain);
        oscBaseGain.connect(inputBus);
        monitorTapNode = oscBaseGain;

        oscillator.start();
      }

      hasActiveSource = true;

      if (state.audioMonitor && state.source === 'oscillator') {
        connectMonitor();
      }
      return true;
    }

    async function startMic(deviceId) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const err = new Error('Bu tarayıcı mikrofon yakalamayı (getUserMedia) desteklemiyor.');
        err.code = 'UNSUPPORTED';
        throw err;
      }

      ensureContext();
      cleanupActiveSource();
      const myToken = sessionToken;

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const buildConstraints = (id) => {
        const audio = {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
        };
        if (id) {
          audio.deviceId = { exact: id };
        }
        return { audio };
      };

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(buildConstraints(deviceId));
      } catch (err) {
        if (deviceId && err && err.name === 'OverconstrainedError') {
          stream = await navigator.mediaDevices.getUserMedia(buildConstraints(''));
        } else {
          throw err;
        }
      }

      if (myToken !== sessionToken) {
        stopStreamTracks(stream);
        return false;
      }

      activeStream = stream;
      mediaSourceNode = ctx.createMediaStreamSource(stream);
      // NEVER connect mediaSourceNode to ctx.destination
      mediaSourceNode.connect(inputBus);
      hasActiveSource = true;

      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack) {
        const settings = audioTrack.getSettings ? audioTrack.getSettings() : {};
        if (settings.deviceId) {
          state.selectedMicId = settings.deviceId;
        }
      }
      return true;
    }

    async function startDisplay(onExternalEnded) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        const err = new Error('Bu tarayıcı sekme/sistem sesi yakalamayı (getDisplayMedia) desteklemiyor.');
        err.code = 'UNSUPPORTED';
        throw err;
      }

      ensureContext();
      cleanupActiveSource();
      const myToken = sessionToken;

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            width: { ideal: 16 },
            height: { ideal: 16 },
            frameRate: { ideal: 1, max: 5 },
          },
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
      } catch (err) {
        if (err && err.name === 'OverconstrainedError') {
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            },
          });
        } else {
          throw err;
        }
      }

      if (myToken !== sessionToken) {
        stopStreamTracks(stream);
        return false;
      }

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stopStreamTracks(stream);
        const err = new Error(
          'Ses paylaşılmadı: Lütfen paylaşım ekranında sekme/sistem sesi kutucuğunu işaretleyin.'
        );
        err.code = 'NO_AUDIO_TRACK';
        throw err;
      }

      activeStream = stream;
      mediaSourceNode = ctx.createMediaStreamSource(stream);
      // NEVER connect display audio to ctx.destination
      mediaSourceNode.connect(inputBus);
      hasActiveSource = true;

      let endedHandled = false;
      const handleEnded = () => {
        if (endedHandled || myToken !== sessionToken) return;
        endedHandled = true;
        cleanupActiveSource();
        if (typeof onExternalEnded === 'function') {
          onExternalEnded();
        }
      };

      stream.getTracks().forEach((track) => {
        track.onended = handleEnded;
      });

      return true;
    }

    function loadAudioFile(file) {
      if (!isSupportedAudioFile(file)) {
        throw new Error('Desteklenmeyen dosya türü. Lütfen .wav, .flac veya .mp3 dosyası seçin.');
      }
      if (fileObjectUrl) {
        URL.revokeObjectURL(fileObjectUrl);
        fileObjectUrl = null;
      }
      fileObjectUrl = URL.createObjectURL(file);
      fileAudioEl.src = fileObjectUrl;
      fileAudioEl.currentTime = 0;
      fileAudioEl.load();

      state.fileName = file.name;
      state.fileLoaded = true;
      state.fileDuration = 0;
      state.filePlaying = false;
      updateFilePlayerUI();
    }

    async function startFileSource(autoPlay) {
      ensureContext();
      cleanupActiveSource();

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      // Route stereo file simultaneously to inputBus (pre-gain CLIP + analysis) AND speaker output
      fileSourceNode.connect(inputBus);
      fileSourceNode.connect(fileVolumeGain);
      fileVolumeGain.gain.setValueAtTime(state.fileVolume, ctx.currentTime);
      fileVolumeGain.connect(ctx.destination);
      fileConnected = true;
      hasActiveSource = true;

      if (autoPlay && state.fileLoaded) {
        try {
          await fileAudioEl.play();
        } catch (err) {
          console.warn('Otomatik oynatma engellendi:', err);
        }
      }
      return true;
    }

    async function toggleFilePlayPause() {
      if (!state.fileLoaded) return;
      ensureContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (!fileConnected) {
        await startFileSource(true);
        state.powered = true;
        updateUI();
        return;
      }
      if (fileAudioEl.paused) {
        if (fileAudioEl.ended) fileAudioEl.currentTime = 0;
        await fileAudioEl.play();
      } else {
        fileAudioEl.pause();
      }
    }

    function seekFile(ratio) {
      if (!state.fileLoaded || !Number.isFinite(fileAudioEl.duration) || fileAudioEl.duration <= 0) {
        return;
      }
      fileAudioEl.currentTime = Math.max(0, Math.min(1, ratio)) * fileAudioEl.duration;
      updateFilePlayerUI();
    }

    function setFileVolume(vol) {
      const clamped = Math.max(0, Math.min(1, vol));
      state.fileVolume = clamped;
      if (fileVolumeGain && ctx) {
        fileVolumeGain.gain.setTargetAtTime(clamped, ctx.currentTime, 0.01);
      }
    }

    function getFileTimeInfo() {
      return {
        current: Number.isFinite(fileAudioEl.currentTime) ? fileAudioEl.currentTime : 0,
        duration: Number.isFinite(fileAudioEl.duration) ? fileAudioEl.duration : 0,
      };
    }

    async function stop() {
      cleanupActiveSource();
      if (ctx && ctx.state === 'running') {
        await ctx.suspend();
      }
    }

    function setAudioMonitor(enabled) {
      if (state.source !== 'oscillator' || !enabled || !state.powered) {
        disconnectMonitor(false);
        return;
      }
      connectMonitor();
    }

    function setInputGain(gain) {
      if (preAmpGain && ctx) {
        preAmpGain.gain.setTargetAtTime(gain, ctx.currentTime, 0.008);
      }
    }

    function setFftSmoothing(val) {
      if (analyserL) analyserL.smoothingTimeConstant = val;
      if (analyserR) analyserR.smoothingTimeConstant = val;
    }

    function setWaveform(type) {
      if (oscillator) oscillator.type = type;
      if (oscillatorX) oscillatorX.type = type;
      if (oscillatorY) oscillatorY.type = type;
    }

    function setFrequency(hz) {
      if (!ctx) return;
      if (oscillator) {
        oscillator.frequency.setTargetAtTime(hz, ctx.currentTime, 0.008);
      }
      if (oscillatorX && oscillatorY) {
        applyStereoFrequencies(hz, false);
      }
    }

    function setStereoRatio() {
      if (oscillatorX && oscillatorY) {
        applyStereoFrequencies(state.frequency, false);
      }
    }

    function readTimeChannels() {
      if (!hasActiveSource) return null;
      if (vectorCubeActive) {
        return VectorCubeGen.fillBuffers(performance.now() / 1000, state.inputGain, state.xyWindow);
      }
      if (!analyserL || !analyserR || !timeBufferL || !timeBufferR) {
        return null;
      }
      analyserL.getFloatTimeDomainData(timeBufferL);
      analyserR.getFloatTimeDomainData(timeBufferR);
      return { left: timeBufferL, right: timeBufferR };
    }

    function readFreqChannels() {
      if (!hasActiveSource) return null;
      if (vectorCubeActive) {
        return VectorCubeGen.getSilentFreq();
      }
      if (!analyserL || !analyserR || !freqBufferL || !freqBufferR) {
        return null;
      }
      analyserL.getFloatFrequencyData(freqBufferL);
      analyserR.getFloatFrequencyData(freqBufferR);
      return { left: freqBufferL, right: freqBufferR };
    }

    function readPreGainPeaks() {
      if (!hasActiveSource) return { left: 0, right: 0 };
      if (vectorCubeActive) {
        return VectorCubeGen.getRawPeaks();
      }
      if (!preGainAnalyserL || !preGainAnalyserR || !preGainBufL || !preGainBufR) {
        return { left: 0, right: 0 };
      }
      preGainAnalyserL.getFloatTimeDomainData(preGainBufL);
      preGainAnalyserR.getFloatTimeDomainData(preGainBufR);
      let pL = 0;
      let pR = 0;
      for (let i = 0; i < preGainBufL.length; i++) {
        const al = Math.abs(preGainBufL[i]);
        const ar = Math.abs(preGainBufR[i]);
        if (al > pL) pL = al;
        if (ar > pR) pR = ar;
      }
      return { left: pL, right: pR };
    }

    function getSampleRate() {
      return ctx ? ctx.sampleRate : 48000;
    }

    function getCurrentTime() {
      return ctx && ctx.state === 'running' ? ctx.currentTime : null;
    }

    function isInitialized() {
      return ctx !== null;
    }

    return {
      startOscillator,
      startMic,
      startDisplay,
      loadAudioFile,
      startFileSource,
      toggleFilePlayPause,
      seekFile,
      setFileVolume,
      getFileTimeInfo,
      stop,
      setAudioMonitor,
      setInputGain,
      setFftSmoothing,
      setWaveform,
      setFrequency,
      setStereoRatio,
      readTimeChannels,
      readFreqChannels,
      readPreGainPeaks,
      getSampleRate,
      getCurrentTime,
      isInitialized,
    };
  })();

  /* ============================================================
     5. Device Enumeration (Audio Inputs)
     ============================================================ */
  async function refreshMicDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      const select = dom.ctrlMicDevice;
      const previous = state.selectedMicId;

      select.innerHTML = '';

      const defaultOpt = document.createElement('option');
      defaultOpt.value = '';
      defaultOpt.textContent = 'Varsayılan Mikrofon';
      select.appendChild(defaultOpt);

      let foundPrev = previous === '';
      inputs.forEach((dev, idx) => {
        const opt = document.createElement('option');
        opt.value = dev.deviceId;
        opt.textContent = dev.label || `Ses Girişi ${idx + 1}`;
        if (dev.deviceId === previous) {
          opt.selected = true;
          foundPrev = true;
        }
        select.appendChild(opt);
      });

      if (!foundPrev) {
        state.selectedMicId = '';
        select.value = '';
      } else {
        select.value = previous;
      }
    } catch (err) {
      console.warn('Ses cihazları listelenemedi:', err);
    }
  }

  /* ============================================================
     6. Schmitt Trigger Rising-Edge Detection (Pre/Post-Trigger H-Pos)
     ============================================================ */
  function findLatestTriggerOffset(data, level, samplesToDisplay, signalPeak, leftMargin, rightMargin) {
    const fallbackStart = Math.max(0, data.length - Math.ceil(samplesToDisplay) - 2);
    const lMargin = Math.max(1, Math.min(data.length - 2, leftMargin));
    const rMargin = Math.max(2, Math.min(data.length - 1, rightMargin));
    const latestTrig = Math.max(1, data.length - rMargin);
    const earliestTrig = Math.max(1, Math.min(latestTrig, lMargin));

    // 2–3% hysteresis band scaled gently to signal amplitude for rock-steady locking
    const hyst = Math.min(SCHMITT_HYSTERESIS_MAX, Math.max(0.004, signalPeak * 0.03));
    const armThreshold = level - hyst;

    for (let i = latestTrig; i >= earliestTrig; i--) {
      const prev = data[i - 1];
      const curr = data[i];
      if (prev < level && curr >= level) {
        // Strict Schmitt trigger: must have dipped below (level - hyst) prior to crossing upward
        let armed = false;
        for (let j = i - 1; j >= 0; j--) {
          const sample = data[j];
          if (sample >= level) {
            break; // Bounced back above threshold without arming -> reject
          }
          if (sample <= armThreshold) {
            armed = true;
            break;
          }
        }
        if (armed) {
          const denom = curr - prev;
          const frac = denom > 1e-7 ? (level - prev) / denom : 0;
          return { triggered: true, offset: (i - 1) + frac };
        }
      }
    }

    // Auto Trigger (free-run) always displays the freshest trailing samples
    return { triggered: false, offset: fallbackStart };
  }

  /* ============================================================
     7. Dominant Frequency & Musical Note Tuner
     ============================================================ */
  let lastTunerUpdate = 0;
  let smoothedTunerHz = 0;

  function detectDominantFrequency(freqData, sampleRate, fftSize) {
    const binHz = sampleRate / fftSize;
    const minBin = Math.max(1, Math.floor(25 / binHz));
    const maxBin = Math.min(freqData.length - 2, Math.ceil(12000 / binHz));

    let peakBin = -1;
    let peakDb = TUNER_NOISE_FLOOR_DB;

    for (let k = minBin; k <= maxBin; k++) {
      const val = freqData[k];
      if (val > peakDb) {
        peakDb = val;
        peakBin = k;
      }
    }

    if (peakBin < 0) return null;

    const y1 = freqData[peakBin - 1];
    const y2 = freqData[peakBin];
    const y3 = freqData[peakBin + 1];
    const denom = y1 - 2 * y2 + y3;
    let delta = 0;
    if (Math.abs(denom) > 1e-6) {
      delta = Math.max(-0.5, Math.min(0.5, (0.5 * (y1 - y3)) / denom));
    }

    const hz = (peakBin + delta) * binHz;
    if (!Number.isFinite(hz) || hz < 20 || hz > 20000) return null;

    return { hz, note: freqToNote(hz) };
  }

  function updateTunerDisplay(now, freqChannels) {
    if (now - lastTunerUpdate < TUNER_UPDATE_INTERVAL_MS) return;
    lastTunerUpdate = now;

    if (!state.powered || !freqChannels || !state.signalActive) {
      smoothedTunerHz = 0;
      state.detectedFreq = null;
      dom.telFreq.textContent = '--';
      return;
    }

    const src = state.channelView === 'ch2' && state.displayMode !== 'xy'
      ? freqChannels.right
      : freqChannels.left;

    const detected = detectDominantFrequency(src, AudioEngine.getSampleRate(), FFT_SIZE);
    if (!detected) {
      smoothedTunerHz = 0;
      state.detectedFreq = null;
      dom.telFreq.textContent = '--';
      return;
    }

    if (smoothedTunerHz > 0 && Math.abs(detected.hz - smoothedTunerHz) / smoothedTunerHz < 0.025) {
      smoothedTunerHz = smoothedTunerHz * 0.65 + detected.hz * 0.35;
    } else {
      smoothedTunerHz = detected.hz;
    }

    const note = freqToNote(smoothedTunerHz);
    state.detectedFreq = { hz: smoothedTunerHz, note };
    dom.telFreq.textContent = `${smoothedTunerHz.toFixed(1)} Hz (${note})`;
  }

  /* ============================================================
     8. Multi-Mode CRT Renderer (Additive X-Y, Y-T, FFT, SPLIT)
     ============================================================ */
  const HISTORY_SIZE = 12;
  let frozenHistory = null;
  let frozenRoll = null;

  const CRTRenderer = (() => {
    const pCanvas = dom.phosphorCanvas;
    const oCanvas = dom.overlayCanvas;
    const pCtx = pCanvas.getContext('2d', { alpha: false });
    const oCtx = oCanvas.getContext('2d');

    const peakHoldDb = new Float32Array(FFT_SIZE / 2);
    peakHoldDb.fill(FFT_MIN_DB);
    const combinedFreq = new Float32Array(FFT_SIZE / 2);

    // Pre-allocated 12-frame ring buffer for brightness-preserving HOLD + Resize/[F] replay
    const historyRing = Array.from({ length: HISTORY_SIZE }, () => ({
      valid: false,
      dt: 16.667,
      timeL: new Float32Array(FFT_SIZE),
      timeR: new Float32Array(FFT_SIZE),
      freqL: new Float32Array(FFT_SIZE / 2).fill(FFT_MIN_DB),
      freqR: new Float32Array(FFT_SIZE / 2).fill(FFT_MIN_DB),
      peakHold: new Float32Array(FFT_SIZE / 2).fill(FFT_MIN_DB),
      triggerOffset: 0,
      triggered: false,
      sampleRate: 48000,
    }));
    let historyWriteIdx = 0;
    let historyCount = 0;

    const logMin = Math.log10(FFT_MIN_FREQ);
    const logSpan = Math.log10(FFT_MAX_FREQ) - logMin;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let wasHighlighted = false;
    let lastTriggerOffset = 0;
    let lastTriggered = false;

    function resetPeakHold() {
      peakHoldDb.fill(FFT_MIN_DB);
    }

    function resetHistory() {
      historyWriteIdx = 0;
      historyCount = 0;
      for (let i = 0; i < HISTORY_SIZE; i++) {
        historyRing[i].valid = false;
      }
    }

    function pushHistoryFrame(dt, timeChannels, freqChannels) {
      const slot = historyRing[historyWriteIdx];
      slot.valid = true;
      slot.dt = Math.min(Math.max(dt, 4), 50);
      slot.timeL.set(timeChannels.left);
      slot.timeR.set(timeChannels.right);
      if (freqChannels) {
        slot.freqL.set(freqChannels.left);
        slot.freqR.set(freqChannels.right);
      } else {
        slot.freqL.fill(FFT_MIN_DB);
        slot.freqR.fill(FFT_MIN_DB);
      }
      slot.peakHold.set(peakHoldDb);
      slot.triggerOffset = lastTriggerOffset;
      slot.triggered = lastTriggered;
      slot.sampleRate = AudioEngine.getSampleRate();

      historyWriteIdx = (historyWriteIdx + 1) % HISTORY_SIZE;
      if (historyCount < HISTORY_SIZE) historyCount += 1;
    }

    function captureFrozenHistory() {
      if (historyCount === 0) return null;
      const out = [];
      const oldestIdx = (historyWriteIdx - historyCount + HISTORY_SIZE) % HISTORY_SIZE;
      for (let k = 0; k < historyCount; k++) {
        const slot = historyRing[(oldestIdx + k) % HISTORY_SIZE];
        if (!slot.valid) continue;
        out.push({
          dt: slot.dt,
          timeL: new Float32Array(slot.timeL),
          timeR: new Float32Array(slot.timeR),
          freqL: new Float32Array(slot.freqL),
          freqR: new Float32Array(slot.freqR),
          peakHold: new Float32Array(slot.peakHold),
          triggerOffset: slot.triggerOffset,
          triggered: slot.triggered,
          sampleRate: slot.sampleRate,
        });
      }
      return out.length > 0 ? out : null;
    }

    function getLastTrigger() {
      return { offset: lastTriggerOffset, triggered: lastTriggered };
    }

    function clearPhosphor() {
      if (width === 0 || height === 0) return;
      pCtx.save();
      pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      pCtx.globalCompositeOperation = 'source-over';
      pCtx.shadowBlur = 0;
      pCtx.globalAlpha = 1;
      pCtx.fillStyle = PHOSPHOR_BG_SOLID;
      pCtx.fillRect(0, 0, width, height);
      pCtx.restore();
    }

    function resize() {
      const rect = dom.viewport.getBoundingClientRect();
      const nextW = Math.max(100, Math.floor(rect.width));
      const nextH = Math.max(100, Math.floor(rect.height));
      const nextDpr = Math.min(window.devicePixelRatio || 1, 3);

      width = nextW;
      height = nextH;
      dpr = nextDpr;

      const pixelW = Math.round(width * dpr);
      const pixelH = Math.round(height * dpr);

      pCanvas.width = pixelW;
      pCanvas.height = pixelH;
      oCanvas.width = pixelW;
      oCanvas.height = pixelH;

      pCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      oCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

      clearPhosphor();
      drawOverlay(performance.now());
      if (state.hold && frozenHistory && frozenHistory.length) {
        redrawFrozen();
      }
    }

    function getFftBounds(top, regionH) {
      const padLeft = 42;
      const padRight = 14;
      const padTop = state.displayMode === 'split' ? 14 : 28;
      const padBottom = 22;
      return {
        left: padLeft,
        top: top + padTop,
        w: Math.max(40, width - padLeft - padRight),
        h: Math.max(40, regionH - padTop - padBottom),
      };
    }

    function freqToX(freq, plotLeft, plotW) {
      return plotLeft + ((Math.log10(freq) - logMin) / logSpan) * plotW;
    }

    function dbToY(db, plotTop, plotH) {
      const clamped = Math.max(FFT_MIN_DB, Math.min(FFT_MAX_DB, db));
      return plotTop + ((FFT_MAX_DB - clamped) / (FFT_MAX_DB - FFT_MIN_DB)) * plotH;
    }

    function drawYTOverlay(top, regionH, now) {
      const divW = width / DIVS_X;
      const divH = regionH / DIVS_Y;
      const centerX = width / 2;
      const centerY = top + regionH / 2;

      oCtx.save();
      oCtx.beginPath();
      oCtx.rect(0, top, width, regionH);
      oCtx.clip();

      oCtx.lineWidth = 1;
      oCtx.strokeStyle = 'rgba(80, 210, 115, 0.17)';
      oCtx.beginPath();
      for (let i = 1; i < DIVS_X; i++) {
        if (i === DIVS_X / 2) continue;
        const x = Math.floor(i * divW) + 0.5;
        oCtx.moveTo(x, top);
        oCtx.lineTo(x, top + regionH);
      }
      for (let j = 1; j < DIVS_Y; j++) {
        if (j === DIVS_Y / 2) continue;
        const y = Math.floor(top + j * divH) + 0.5;
        oCtx.moveTo(0, y);
        oCtx.lineTo(width, y);
      }
      oCtx.stroke();

      const cx = Math.floor(centerX) + 0.5;
      const cy = Math.floor(centerY) + 0.5;
      oCtx.strokeStyle = 'rgba(110, 235, 140, 0.30)';
      oCtx.beginPath();
      oCtx.moveTo(cx, top);
      oCtx.lineTo(cx, top + regionH);
      oCtx.moveTo(0, cy);
      oCtx.lineTo(width, cy);
      oCtx.stroke();

      oCtx.strokeStyle = 'rgba(110, 235, 140, 0.34)';
      oCtx.beginPath();
      const subX = divW / 5;
      for (let k = 1; k < DIVS_X * 5; k++) {
        if (k % 5 === 0) continue;
        const x = Math.floor(k * subX) + 0.5;
        oCtx.moveTo(x, cy - 3.5);
        oCtx.lineTo(x, cy + 3.5);
      }
      const subY = divH / 5;
      for (let k = 1; k < DIVS_Y * 5; k++) {
        if (k % 5 === 0) continue;
        const y = Math.floor(top + k * subY) + 0.5;
        oCtx.moveTo(cx - 3.5, y);
        oCtx.lineTo(cx + 3.5, y);
      }
      oCtx.stroke();

      oCtx.strokeStyle = 'rgba(80, 210, 115, 0.14)';
      oCtx.strokeRect(0.5, top + 0.5, width - 1, regionH - 1);

      const isDual = state.channelView === 'dual';
      const showCh1 = state.channelView === 'ch1' || isDual;
      const showCh2 = state.channelView === 'ch2' || isDual;
      const ch1BaseY = centerY - state.vPosCh1 * divH;
      const ch2BaseY = centerY - state.vPosCh2 * divH;

      // Subtle dashed 0V reference baselines for active channels
      oCtx.setLineDash([2, 6]);
      if (showCh1 && Math.abs(state.vPosCh1) > 0.05) {
        oCtx.strokeStyle = 'rgba(45, 255, 87, 0.16)';
        oCtx.beginPath();
        oCtx.moveTo(0, Math.floor(ch1BaseY) + 0.5);
        oCtx.lineTo(width, Math.floor(ch1BaseY) + 0.5);
        oCtx.stroke();
      }
      if (showCh2 && Math.abs(state.vPosCh2) > 0.05) {
        oCtx.strokeStyle = 'rgba(76, 247, 200, 0.16)';
        oCtx.beginPath();
        oCtx.moveTo(0, Math.floor(ch2BaseY) + 0.5);
        oCtx.lineTo(width, Math.floor(ch2BaseY) + 0.5);
        oCtx.stroke();
      }
      oCtx.setLineDash([]);

      // Left-edge channel 0V ground reference arrows ("1▶" green, "2▶" turquoise)
      oCtx.font = '700 10px "Cascadia Mono", Consolas, monospace';
      oCtx.textBaseline = 'middle';
      oCtx.textAlign = 'left';

      const drawLeftMarker = (label, baseY, color) => {
        const my = Math.max(top + 9, Math.min(top + regionH - 9, baseY));
        oCtx.fillStyle = color;
        oCtx.fillText(label, 3, my);
        oCtx.beginPath();
        oCtx.moveTo(12, my - 4);
        oCtx.lineTo(19, my);
        oCtx.lineTo(12, my + 4);
        oCtx.closePath();
        oCtx.fill();
      };

      if (showCh1) drawLeftMarker('1', ch1BaseY, 'rgba(45, 255, 87, 0.92)');
      if (showCh2) drawLeftMarker('2', ch2BaseY, 'rgba(76, 247, 200, 0.92)');

      // Top-edge H-Pos trigger horizontal position marker ("▼") when NOT in ROLL mode
      const rollActive = isRollModeActive();
      const hPosHighlighted = now < state.hPosHighlightUntil;
      if (!rollActive) {
        const trigX = Math.max(6, Math.min(width - 6, ((5.0 + state.hPos) / DIVS_X) * width));
        if (hPosHighlighted) {
          oCtx.strokeStyle = 'rgba(255, 200, 70, 0.35)';
          oCtx.setLineDash([4, 4]);
          oCtx.beginPath();
          oCtx.moveTo(Math.floor(trigX) + 0.5, top + 8);
          oCtx.lineTo(Math.floor(trigX) + 0.5, top + regionH);
          oCtx.stroke();
          oCtx.setLineDash([]);
        }
        oCtx.fillStyle = hPosHighlighted ? 'rgba(255, 212, 92, 0.98)' : 'rgba(255, 202, 74, 0.80)';
        oCtx.beginPath();
        oCtx.moveTo(trigX - 5, top + 1);
        oCtx.lineTo(trigX + 5, top + 1);
        oCtx.lineTo(trigX, top + 9);
        oCtx.closePath();
        oCtx.fill();
      }

      // Trigger Level reference line (anchored to CH1 in CH1/DUAL, CH2 in CH2)
      const trigBaseY = state.channelView === 'ch2' ? ch2BaseY : ch1BaseY;
      const voltsPerDiv = VOLTS_STEPS[state.voltsIndex];
      const rawY = trigBaseY - (state.triggerLevel / voltsPerDiv) * divH;
      const isHighlighted = now < state.triggerHighlightUntil || hPosHighlighted;
      wasHighlighted = isHighlighted;

      if (!rollActive) {
        const onScreen = rawY >= top + 4 && rawY <= top + regionH - 4;
        const markerY = Math.max(top + 8, Math.min(top + regionH - 8, rawY));
        const lineY = Math.floor(rawY) + 0.5;

        if (onScreen) {
          oCtx.strokeStyle = `rgba(255, 200, 70, ${now < state.triggerHighlightUntil ? 0.85 : 0.34})`;
          oCtx.lineWidth = now < state.triggerHighlightUntil ? 1.25 : 1;
          oCtx.setLineDash([5, 5]);
          oCtx.beginPath();
          oCtx.moveTo(22, lineY);
          oCtx.lineTo(width - 13, lineY);
          oCtx.stroke();
          oCtx.setLineDash([]);
        }

        // Right-edge amber trigger arrow (avoids colliding with left-edge 1▶ / 2▶ markers)
        oCtx.fillStyle = `rgba(255, 202, 74, ${now < state.triggerHighlightUntil ? 0.95 : 0.78})`;
        oCtx.beginPath();
        oCtx.moveTo(width - 1, markerY - 5);
        oCtx.lineTo(width - 11, markerY);
        oCtx.lineTo(width - 1, markerY + 5);
        oCtx.closePath();
        oCtx.fill();

        if (now < state.triggerHighlightUntil || !onScreen) {
          const trigLabel = state.channelView === 'ch2' ? 'CH2' : 'CH1';
          const tag = `TRIG ${trigLabel} ${formatTrigger(state.triggerLevel)}`;
          oCtx.font = '600 11px "Cascadia Mono", Consolas, monospace';
          const textW = oCtx.measureText(tag).width;
          const boxX = width - textW - 26;
          const boxY = Math.max(top + 8, Math.min(top + regionH - 22, markerY - 9));
          oCtx.fillStyle = 'rgba(10, 14, 10, 0.84)';
          oCtx.fillRect(boxX, boxY, textW + 10, 18);
          oCtx.strokeStyle = 'rgba(255, 200, 70, 0.55)';
          oCtx.strokeRect(boxX + 0.5, boxY + 0.5, textW + 9, 17);
          oCtx.fillStyle = '#ffd670';
          oCtx.textAlign = 'left';
          oCtx.textBaseline = 'middle';
          oCtx.fillText(tag, boxX + 5, boxY + 9.5);
        }
      }

      oCtx.restore();
    }

    function drawXYOverlay() {
      const size = Math.min(width, height) * 0.9;
      const half = size / 2;
      const cx = width / 2;
      const cy = height / 2;
      const step = size / DIVS_Y;

      oCtx.save();
      oCtx.lineWidth = 1;

      oCtx.strokeStyle = 'rgba(80, 210, 115, 0.14)';
      oCtx.beginPath();
      for (let i = -4; i <= 4; i++) {
        if (i === 0) continue;
        const x = Math.floor(cx + i * step) + 0.5;
        const y = Math.floor(cy + i * step) + 0.5;
        oCtx.moveTo(x, cy - half);
        oCtx.lineTo(x, cy + half);
        oCtx.moveTo(cx - half, y);
        oCtx.lineTo(cx + half, y);
      }
      oCtx.stroke();

      oCtx.strokeStyle = 'rgba(110, 235, 140, 0.22)';
      oCtx.beginPath();
      oCtx.arc(cx, cy, half * 0.5, 0, Math.PI * 2);
      oCtx.stroke();

      oCtx.strokeStyle = 'rgba(110, 235, 140, 0.28)';
      oCtx.beginPath();
      oCtx.arc(cx, cy, half, 0, Math.PI * 2);
      oCtx.stroke();

      oCtx.strokeStyle = 'rgba(80, 210, 115, 0.16)';
      oCtx.setLineDash([4, 6]);
      oCtx.beginPath();
      oCtx.moveTo(cx - half, cy + half);
      oCtx.lineTo(cx + half, cy - half);
      oCtx.moveTo(cx - half, cy - half);
      oCtx.lineTo(cx + half, cy + half);
      oCtx.stroke();
      oCtx.setLineDash([]);

      const cxCrisp = Math.floor(cx) + 0.5;
      const cyCrisp = Math.floor(cy) + 0.5;
      oCtx.strokeStyle = 'rgba(115, 240, 145, 0.36)';
      oCtx.beginPath();
      oCtx.moveTo(cxCrisp, cy - half);
      oCtx.lineTo(cxCrisp, cy + half);
      oCtx.moveTo(cx - half, cyCrisp);
      oCtx.lineTo(cx + half, cyCrisp);
      oCtx.stroke();

      const sub = step / 5;
      oCtx.beginPath();
      for (let k = -20; k <= 20; k++) {
        if (k % 5 === 0) continue;
        const px = Math.floor(cx + k * sub) + 0.5;
        const py = Math.floor(cy + k * sub) + 0.5;
        oCtx.moveTo(px, cyCrisp - 3.5);
        oCtx.lineTo(px, cyCrisp + 3.5);
        oCtx.moveTo(cxCrisp - 3.5, py);
        oCtx.lineTo(cxCrisp + 3.5, py);
      }
      oCtx.stroke();

      oCtx.strokeStyle = 'rgba(90, 220, 125, 0.28)';
      oCtx.strokeRect(
        Math.floor(cx - half) + 0.5,
        Math.floor(cy - half) + 0.5,
        Math.round(size),
        Math.round(size)
      );

      oCtx.font = '700 10px "Cascadia Mono", Consolas, monospace';
      oCtx.fillStyle = 'rgba(110, 255, 145, 0.72)';
      oCtx.textAlign = 'left';
      oCtx.textBaseline = 'middle';
      oCtx.fillText('Y (CH2)', cx + 8, cy - half + 12);
      oCtx.textAlign = 'right';
      oCtx.fillText('X (CH1)', cx + half - 6, cy - 10);

      oCtx.restore();
    }

    function drawFFTOverlay(top, regionH) {
      const box = getFftBounds(top, regionH);

      oCtx.save();
      oCtx.lineWidth = 1;
      oCtx.font = '600 10px "Cascadia Mono", Consolas, monospace';

      oCtx.textAlign = 'right';
      oCtx.textBaseline = 'middle';
      FFT_DB_TICKS.forEach((db) => {
        const y = Math.floor(dbToY(db, box.top, box.h)) + 0.5;
        oCtx.strokeStyle = db === 0 || db === -100
          ? 'rgba(110, 235, 140, 0.28)'
          : 'rgba(80, 210, 115, 0.14)';
        oCtx.beginPath();
        oCtx.moveTo(box.left, y);
        oCtx.lineTo(box.left + box.w, y);
        oCtx.stroke();

        oCtx.fillStyle = 'rgba(110, 235, 140, 0.65)';
        oCtx.fillText(`${db} dB`, box.left - 5, y);
      });

      oCtx.textAlign = 'center';
      oCtx.textBaseline = 'top';
      FFT_GRID_FREQS.forEach((freq, idx) => {
        const x = Math.floor(freqToX(freq, box.left, box.w)) + 0.5;
        const isDecade = freq === 100 || freq === 1000 || freq === 10000;
        oCtx.strokeStyle = isDecade
          ? 'rgba(110, 235, 140, 0.24)'
          : 'rgba(80, 210, 115, 0.13)';
        oCtx.beginPath();
        oCtx.moveTo(x, box.top);
        oCtx.lineTo(x, box.top + box.h);
        oCtx.stroke();

        oCtx.fillStyle = 'rgba(110, 235, 140, 0.72)';
        oCtx.fillText(FFT_GRID_LABELS[idx], x, box.top + box.h + 5);
      });

      oCtx.strokeStyle = 'rgba(90, 220, 125, 0.28)';
      oCtx.strokeRect(
        Math.floor(box.left) + 0.5,
        Math.floor(box.top) + 0.5,
        Math.round(box.w),
        Math.round(box.h)
      );

      oCtx.textAlign = 'right';
      oCtx.textBaseline = 'bottom';
      oCtx.fillStyle = 'rgba(110, 255, 145, 0.5)';
      oCtx.fillText('FFT LOG 20 Hz – 20 kHz', box.left + box.w, box.top - 3);

      oCtx.restore();
    }

    function drawOverlay(now) {
      if (width === 0 || height === 0) return;
      oCtx.clearRect(0, 0, width, height);
      wasHighlighted = false;

      if (state.displayMode === 'yt') {
        drawYTOverlay(0, height, now);
      } else if (state.displayMode === 'xy') {
        drawXYOverlay();
      } else if (state.displayMode === 'fft') {
        drawFFTOverlay(0, height);
      } else {
        const splitY = Math.floor(height * 0.5);
        drawYTOverlay(0, splitY, now);
        drawFFTOverlay(splitY, height - splitY);

        oCtx.save();
        oCtx.strokeStyle = 'rgba(100, 230, 135, 0.55)';
        oCtx.lineWidth = 1;
        oCtx.beginPath();
        oCtx.moveTo(0, splitY + 0.5);
        oCtx.lineTo(width, splitY + 0.5);
        oCtx.stroke();
        oCtx.restore();
      }
    }

    function strokeBeam(data, drawStartOffset, baseY, samplesToDisplay, pxPerVolt, colors) {
      const len = data.length;
      const startIdx = Math.max(0, Math.floor(drawStartOffset));
      const frac = drawStartOffset - Math.floor(drawStartOffset);
      const count = Math.min(Math.ceil(samplesToDisplay) + 3, len - startIdx);
      if (count < 2) return;

      const useCatmullRom = TIMEBASE_STEPS[state.timebaseIndex] <= 0.2 || samplesToDisplay < 120;
      const path = new Path2D();

      if (useCatmullRom) {
        // Smooth cubic Catmull-Rom 4x oversampling for ultra-fast timebases (50–200 µs/div)
        for (let k = 0; k < count - 1; k++) {
          const i1 = startIdx + k;
          const i2 = Math.min(len - 1, i1 + 1);
          const i0 = Math.max(0, i1 - 1);
          const i3 = Math.min(len - 1, i1 + 2);

          const x1 = ((k - frac) / samplesToDisplay) * width;
          const x2 = ((k + 1 - frac) / samplesToDisplay) * width;
          const y0 = baseY - data[i0] * pxPerVolt;
          const y1 = baseY - data[i1] * pxPerVolt;
          const y2 = baseY - data[i2] * pxPerVolt;
          const y3 = baseY - data[i3] * pxPerVolt;

          const q1y = -0.0703125 * y0 + 0.8671875 * y1 + 0.2265625 * y2 - 0.0234375 * y3;
          const q2y = -0.0625    * y0 + 0.5625    * y1 + 0.5625    * y2 - 0.0625    * y3;
          const q3y = -0.0234375 * y0 + 0.2265625 * y1 + 0.8671875 * y2 - 0.0703125 * y3;
          const dx = x2 - x1;

          if (k === 0) path.moveTo(x1, y1);
          path.lineTo(x1 + dx * 0.25, q1y);
          path.lineTo(x1 + dx * 0.50, q2y);
          path.lineTo(x1 + dx * 0.75, q3y);
          path.lineTo(x2, y2);
        }
      } else {
        for (let k = 0; k < count; k++) {
          const x = ((k - frac) / samplesToDisplay) * width;
          const y = baseY - data[startIdx + k] * pxPerVolt;
          if (k === 0) {
            path.moveTo(x, y);
          } else {
            path.lineTo(x, y);
          }
        }
      }

      const inten = state.intensity / 100;
      pCtx.lineJoin = 'round';
      pCtx.lineCap = 'round';

      pCtx.strokeStyle = colors.halo;
      pCtx.globalAlpha = 0.25 + inten * 0.65;
      pCtx.lineWidth = 2.4 + inten * 2.6;
      pCtx.shadowColor = colors.halo;
      pCtx.shadowBlur = 6 + inten * 22;
      pCtx.stroke(path);

      pCtx.strokeStyle = colors.core;
      pCtx.globalAlpha = 0.55 + inten * 0.45;
      pCtx.lineWidth = 1.1 + inten * 0.9;
      pCtx.shadowColor = colors.coreGlow;
      pCtx.shadowBlur = 2 + inten * 6;
      pCtx.stroke(path);

      pCtx.shadowBlur = 0;
      pCtx.globalAlpha = 1;
    }

    const MAX_ROLL_COLS = 1024;
    const rollColX = new Float32Array(MAX_ROLL_COLS);
    const rollColTop = new Float32Array(MAX_ROLL_COLS);
    const rollColBot = new Float32Array(MAX_ROLL_COLS);

    function strokeRollEnvelope(minArr, maxArr, writeIdx, count, windowMs, baseY, pxPerVolt, colors, fillRgb) {
      if (count < 2 || windowMs < 2) return;
      const avail = Math.min(count, windowMs);
      const emptyMs = windowMs - avail;
      const oldestIdx = (writeIdx - avail + ROLL_CAPACITY) % ROLL_CAPACITY;

      const numCols = Math.max(60, Math.min(MAX_ROLL_COLS, Math.floor(width / 1.5)));
      const msPerCol = windowMs / numCols;

      let n = 0;
      let prevMin = 0;
      let prevMax = 0;

      for (let c = 0; c < numCols; c++) {
        const t0 = c * msPerCol;
        const t1 = (c + 1) * msPerCol;
        if (t1 <= emptyMs) continue;

        const relStart = Math.max(0, Math.floor(t0 - emptyMs));
        const relEnd = Math.min(avail - 1, Math.max(relStart, Math.floor(t1 - emptyMs)));

        let cMin = Infinity;
        let cMax = -Infinity;
        for (let r = relStart; r <= relEnd; r++) {
          const idx = (oldestIdx + r) % ROLL_CAPACITY;
          if (minArr[idx] < cMin) cMin = minArr[idx];
          if (maxArr[idx] > cMax) cMax = maxArr[idx];
        }
        if (!Number.isFinite(cMin)) continue;

        // Bridge vertical continuity between adjacent columns on steep transitions
        if (n > 0) {
          if (cMin > prevMax) cMin = prevMax;
          if (cMax < prevMin) cMax = prevMin;
        }
        prevMin = cMin;
        prevMax = cMax;

        rollColX[n] = ((c + 0.5) / numCols) * width;
        rollColTop[n] = baseY - cMax * pxPerVolt;
        rollColBot[n] = baseY - cMin * pxPerVolt;
        n += 1;
      }

      if (n < 2) return;

      // Stage 1: Closed peak-detect phosphor envelope fill (top L->R, bottom R->L)
      const envPath = new Path2D();
      envPath.moveTo(rollColX[0], rollColTop[0]);
      for (let i = 1; i < n; i++) {
        envPath.lineTo(rollColX[i], rollColTop[i]);
      }
      for (let i = n - 1; i >= 0; i--) {
        envPath.lineTo(rollColX[i], rollColBot[i]);
      }
      envPath.closePath();

      // Stage 2: Separate smooth upper (colMax) and lower (colMin) rim traces — NO zigzag
      const rimPath = new Path2D();
      rimPath.moveTo(rollColX[0], rollColTop[0]);
      for (let i = 1; i < n; i++) {
        rimPath.lineTo(rollColX[i], rollColTop[i]);
      }
      rimPath.moveTo(rollColX[0], rollColBot[0]);
      for (let i = 1; i < n; i++) {
        rimPath.lineTo(rollColX[i], rollColBot[i]);
      }

      const inten = state.intensity / 100;

      pCtx.shadowBlur = 0;
      pCtx.globalAlpha = 1;
      pCtx.fillStyle = `rgba(${fillRgb}, ${(0.18 + inten * 0.18).toFixed(3)})`;
      pCtx.fill(envPath);

      pCtx.lineJoin = 'round';
      pCtx.lineCap = 'round';

      pCtx.strokeStyle = colors.halo;
      pCtx.globalAlpha = 0.28 + inten * 0.52;
      pCtx.lineWidth = 1.8 + inten * 1.8;
      pCtx.shadowColor = colors.halo;
      pCtx.shadowBlur = 4 + inten * 12;
      pCtx.stroke(rimPath);

      pCtx.strokeStyle = colors.core;
      pCtx.globalAlpha = 0.55 + inten * 0.42;
      pCtx.lineWidth = 0.9 + inten * 0.6;
      pCtx.shadowColor = colors.coreGlow;
      pCtx.shadowBlur = 1.5 + inten * 4;
      pCtx.stroke(rimPath);

      pCtx.shadowBlur = 0;
      pCtx.globalAlpha = 1;
    }

    function renderRollRegion(top, regionH, rollSnap) {
      if (!rollSnap || rollSnap.count < 2) return;
      const windowMs = Math.min(ROLL_CAPACITY, Math.max(2, Math.round(TIMEBASE_STEPS[state.timebaseIndex] * DIVS_X)));

      const divH = regionH / DIVS_Y;
      const pxPerVolt = divH / VOLTS_STEPS[state.voltsIndex];
      const centerY = top + regionH / 2;
      const ch1BaseY = centerY - state.vPosCh1 * divH;
      const ch2BaseY = centerY - state.vPosCh2 * divH;

      pCtx.save();
      pCtx.beginPath();
      pCtx.rect(0, top, width, regionH);
      pCtx.clip();

      if (state.channelView === 'ch1') {
        strokeRollEnvelope(rollSnap.minL, rollSnap.maxL, rollSnap.writeIdx, rollSnap.count, windowMs, ch1BaseY, pxPerVolt, CH1_COLORS, '45, 255, 87');
      } else if (state.channelView === 'ch2') {
        strokeRollEnvelope(rollSnap.minR, rollSnap.maxR, rollSnap.writeIdx, rollSnap.count, windowMs, ch2BaseY, pxPerVolt, CH2_COLORS, '76, 247, 200');
      } else {
        strokeRollEnvelope(rollSnap.minR, rollSnap.maxR, rollSnap.writeIdx, rollSnap.count, windowMs, ch2BaseY, pxPerVolt, CH2_COLORS, '76, 247, 200');
        strokeRollEnvelope(rollSnap.minL, rollSnap.maxL, rollSnap.writeIdx, rollSnap.count, windowMs, ch1BaseY, pxPerVolt, CH1_COLORS, '45, 255, 87');
      }

      pCtx.restore();
    }

    function renderYTRegion(top, regionH, timeChannels, trigPeak, overrideTrigger, overrideSampleRate) {
      const timePerDivSec = TIMEBASE_STEPS[state.timebaseIndex] / 1000;
      const totalTimeSec = timePerDivSec * DIVS_X;
      const sampleRate = overrideSampleRate || AudioEngine.getSampleRate();
      const samplesToDisplay = Math.min(totalTimeSec * sampleRate, timeChannels.left.length - 4);

      const trigScreenDiv = Math.max(0, Math.min(DIVS_X, 5.0 + state.hPos));
      const preSamples = (trigScreenDiv / DIVS_X) * samplesToDisplay;
      const postSamples = samplesToDisplay - preSamples;
      const leftMargin = Math.ceil(preSamples) + 4;
      const rightMargin = Math.ceil(postSamples) + 4;

      const trigSource = state.channelView === 'ch2' ? timeChannels.right : timeChannels.left;
      const trigger =
        overrideTrigger ||
        findLatestTriggerOffset(trigSource, state.triggerLevel, samplesToDisplay, trigPeak, leftMargin, rightMargin);
      lastTriggerOffset = trigger.offset;
      lastTriggered = trigger.triggered;
      if (trigger.triggered !== state.triggered) {
        state.triggered = trigger.triggered;
        updateTriggerIndicators();
      }

      let drawStartOffset = trigger.triggered
        ? trigger.offset - preSamples
        : Math.max(0, trigSource.length - Math.ceil(samplesToDisplay) - 2);
      drawStartOffset = Math.max(0, Math.min(trigSource.length - 2, drawStartOffset));

      const divH = regionH / DIVS_Y;
      const voltsPerDiv = VOLTS_STEPS[state.voltsIndex];
      const pxPerVolt = divH / voltsPerDiv;
      const centerY = top + regionH / 2;
      const ch1BaseY = centerY - state.vPosCh1 * divH;
      const ch2BaseY = centerY - state.vPosCh2 * divH;

      pCtx.save();
      pCtx.beginPath();
      pCtx.rect(0, top, width, regionH);
      pCtx.clip();

      if (state.channelView === 'ch1') {
        strokeBeam(timeChannels.left, drawStartOffset, ch1BaseY, samplesToDisplay, pxPerVolt, CH1_COLORS);
      } else if (state.channelView === 'ch2') {
        strokeBeam(timeChannels.right, drawStartOffset, ch2BaseY, samplesToDisplay, pxPerVolt, CH2_COLORS);
      } else {
        strokeBeam(timeChannels.right, drawStartOffset, ch2BaseY, samplesToDisplay, pxPerVolt, CH2_COLORS);
        strokeBeam(timeChannels.left, drawStartOffset, ch1BaseY, samplesToDisplay, pxPerVolt, CH1_COLORS);
      }

      pCtx.restore();
    }

    /* Sharpened X-Y Renderer: additive 'lighter' phosphor + Catmull-Rom 4x + line/dots modes */
    function renderXY(timeChannels) {
      const left = timeChannels.left;
      const right = timeChannels.right;
      const count = Math.min(state.xyWindow, left.length);
      const start = left.length - count;
      const end = left.length;

      const size = Math.min(width, height) * 0.9;
      const divPx = size / DIVS_Y;
      const pxPerVolt = divPx / VOLTS_STEPS[state.voltsIndex];
      const cx = width / 2 + state.hPos * divPx;
      const cy = height / 2 - (state.vPosCh1 + state.vPosCh2) * divPx;
      const normDenom = Math.max(1, size * 0.35);
      const inten = state.intensity / 100;
      const useSmooth = state.xyAnalogSmooth;

      pCtx.globalCompositeOperation = 'lighter';
      try {
        if (state.xyStyle === 'dots') {
          const slowDots = new Path2D();
          const midDots = new Path2D();
          const fastDots = new Path2D();

          for (let i = start; i < end - 1; i++) {
            const x1 = cx + left[i] * pxPerVolt;
            const y1 = cy - right[i] * pxPerVolt;
            const x2 = cx + left[i + 1] * pxPerVolt;
            const y2 = cy - right[i + 1] * pxPerVolt;
            const d12 = Math.hypot(x2 - x1, y2 - y1) / normDenom;

            if (!useSmooth || d12 >= 0.22) {
              if (d12 < 0.05) {
                slowDots.rect(x1 - 1.0, y1 - 1.0, 2.0, 2.0);
              } else if (d12 < 0.18) {
                midDots.rect(x1 - 0.8, y1 - 0.8, 1.6, 1.6);
              } else if (d12 < 0.45) {
                fastDots.rect(x1 - 0.65, y1 - 0.65, 1.3, 1.3);
              }
              continue;
            }

            const i0 = i > start ? i - 1 : i;
            const i3 = i + 2 < end ? i + 2 : i + 1;
            const x0 = cx + left[i0] * pxPerVolt;
            const y0 = cy - right[i0] * pxPerVolt;
            const x3 = cx + left[i3] * pxPerVolt;
            const y3 = cy - right[i3] * pxPerVolt;
            const d01 = Math.hypot(x1 - x0, y1 - y0) / normDenom;
            const d23 = Math.hypot(x3 - x2, y3 - y2) / normDenom;

            if (d01 >= 0.28 || d23 >= 0.28) {
              const target = d12 < 0.05 ? slowDots : midDots;
              target.rect(x1 - 0.85, y1 - 0.85, 1.7, 1.7);
              continue;
            }

            const target = d12 < 0.05 ? slowDots : midDots;
            const r = d12 < 0.05 ? 0.95 : 0.75;
            const sz = r * 2;
            target.rect(x1 - r, y1 - r, sz, sz);
            // 3 Catmull-Rom sub-dots (t = 0.25, 0.50, 0.75)
            const q1x = -0.0703125 * x0 + 0.8671875 * x1 + 0.2265625 * x2 - 0.0234375 * x3;
            const q1y = -0.0703125 * y0 + 0.8671875 * y1 + 0.2265625 * y2 - 0.0234375 * y3;
            const q2x = -0.0625    * x0 + 0.5625    * x1 + 0.5625    * x2 - 0.0625    * x3;
            const q2y = -0.0625    * y0 + 0.5625    * y1 + 0.5625    * y2 - 0.0625    * y3;
            const q3x = -0.0234375 * x0 + 0.2265625 * x1 + 0.8671875 * x2 - 0.0703125 * x3;
            const q3y = -0.0234375 * y0 + 0.2265625 * y1 + 0.8671875 * y2 - 0.0703125 * y3;
            target.rect(q1x - r, q1y - r, sz, sz);
            target.rect(q2x - r, q2y - r, sz, sz);
            target.rect(q3x - r, q3y - r, sz, sz);
          }

          pCtx.shadowBlur = 0;
          pCtx.fillStyle = '#2dff57';
          pCtx.globalAlpha = 0.05 + inten * 0.14;
          pCtx.fill(fastDots);

          pCtx.fillStyle = '#48ff72';
          pCtx.globalAlpha = 0.10 + inten * 0.22;
          pCtx.shadowColor = '#2dff57';
          pCtx.shadowBlur = 2 + inten * 3;
          pCtx.fill(midDots);

          pCtx.fillStyle = '#2dff57';
          pCtx.globalAlpha = 0.15 + inten * 0.28;
          pCtx.shadowColor = '#2dff57';
          pCtx.shadowBlur = 3 + inten * 6;
          pCtx.fill(slowDots);

          pCtx.fillStyle = '#e0ffe7';
          pCtx.globalAlpha = 0.22 + inten * 0.26;
          pCtx.shadowBlur = 1 + inten * 2;
          pCtx.fill(slowDots);
        } else {
          // Işın (Çizgi) — 4 velocity tiers + Catmull-Rom 4x oversampling
          const verySlowPath = new Path2D();
          const slowPath = new Path2D();
          const midPath = new Path2D();
          const fastPath = new Path2D();
          const jumpPath = new Path2D();

          for (let i = start; i < end - 1; i++) {
            const x1 = cx + left[i] * pxPerVolt;
            const y1 = cy - right[i] * pxPerVolt;
            const x2 = cx + left[i + 1] * pxPerVolt;
            const y2 = cy - right[i + 1] * pxPerVolt;
            const d12 = Math.hypot(x2 - x1, y2 - y1) / normDenom;

            if (d12 >= 0.45) {
              // Blanking retrace / jump (ultra-faint, never spline-smoothed)
              jumpPath.moveTo(x1, y1);
              jumpPath.lineTo(x2, y2);
              continue;
            }

            if (d12 >= 0.22) {
              fastPath.moveTo(x1, y1);
              fastPath.lineTo(x2, y2);
              continue;
            }

            const bucket = d12 < 0.025 ? verySlowPath : d12 < 0.08 ? slowPath : midPath;

            if (!useSmooth) {
              bucket.moveTo(x1, y1);
              bucket.lineTo(x2, y2);
              continue;
            }

            const i0 = i > start ? i - 1 : i;
            const i3 = i + 2 < end ? i + 2 : i + 1;
            const x0 = cx + left[i0] * pxPerVolt;
            const y0 = cy - right[i0] * pxPerVolt;
            const x3 = cx + left[i3] * pxPerVolt;
            const y3 = cy - right[i3] * pxPerVolt;
            const d01 = Math.hypot(x1 - x0, y1 - y0) / normDenom;
            const d23 = Math.hypot(x3 - x2, y3 - y2) / normDenom;

            if (d01 >= 0.28 || d23 >= 0.28) {
              // Endpoint near jump: avoid overshoot artifacts
              bucket.moveTo(x1, y1);
              bucket.lineTo(x2, y2);
              continue;
            }

            // Catmull-Rom 4x oversampling (3 interior sub-points per segment)
            const q1x = -0.0703125 * x0 + 0.8671875 * x1 + 0.2265625 * x2 - 0.0234375 * x3;
            const q1y = -0.0703125 * y0 + 0.8671875 * y1 + 0.2265625 * y2 - 0.0234375 * y3;
            const q2x = -0.0625    * x0 + 0.5625    * x1 + 0.5625    * x2 - 0.0625    * x3;
            const q2y = -0.0625    * y0 + 0.5625    * y1 + 0.5625    * y2 - 0.0625    * y3;
            const q3x = -0.0234375 * x0 + 0.2265625 * x1 + 0.8671875 * x2 - 0.0703125 * x3;
            const q3y = -0.0234375 * y0 + 0.2265625 * y1 + 0.8671875 * y2 - 0.0703125 * y3;

            bucket.moveTo(x1, y1);
            bucket.lineTo(q1x, q1y);
            bucket.lineTo(q2x, q2y);
            bucket.lineTo(q3x, q3y);
            bucket.lineTo(x2, y2);
          }

          pCtx.lineJoin = 'round';
          pCtx.lineCap = 'round';

          // Ultra-fast blanking jump (barely perceptible, eliminates retrace lines)
          pCtx.strokeStyle = '#2dff57';
          pCtx.globalAlpha = 0.01 + inten * 0.02;
          pCtx.lineWidth = 0.6;
          pCtx.shadowBlur = 0;
          pCtx.stroke(jumpPath);

          // Fast transit
          pCtx.strokeStyle = '#2dff57';
          pCtx.globalAlpha = 0.025 + inten * 0.06;
          pCtx.lineWidth = 0.6;
          pCtx.shadowBlur = 0;
          pCtx.stroke(fastPath);

          // Medium sweep
          pCtx.strokeStyle = '#2dff57';
          pCtx.globalAlpha = 0.08 + inten * 0.15;
          pCtx.lineWidth = 0.75;
          pCtx.shadowColor = '#2dff57';
          pCtx.shadowBlur = 2 + inten * 3;
          pCtx.stroke(midPath);

          // Slow beam (balanced halo + thin 0.65–0.90px core to avoid whiteout bloom)
          pCtx.strokeStyle = '#2dff57';
          pCtx.globalAlpha = 0.14 + inten * 0.22;
          pCtx.lineWidth = 1.2 + inten * 0.9;
          pCtx.shadowColor = '#2dff57';
          pCtx.shadowBlur = 3 + inten * 7;
          pCtx.stroke(slowPath);

          pCtx.strokeStyle = '#d8ffe0';
          pCtx.globalAlpha = 0.22 + inten * 0.28;
          pCtx.lineWidth = 0.65 + inten * 0.25;
          pCtx.shadowBlur = 1 + inten * 2;
          pCtx.stroke(slowPath);

          // Very slow / dwelling points (controlled neon halo + sharp 0.75–1.10px core)
          pCtx.strokeStyle = '#2dff57';
          pCtx.globalAlpha = 0.20 + inten * 0.28;
          pCtx.lineWidth = 1.5 + inten * 1.1;
          pCtx.shadowColor = '#2dff57';
          pCtx.shadowBlur = 4 + inten * 10;
          pCtx.stroke(verySlowPath);

          pCtx.strokeStyle = '#e6ffec';
          pCtx.globalAlpha = 0.32 + inten * 0.30;
          pCtx.lineWidth = 0.75 + inten * 0.35;
          pCtx.shadowColor = '#9dffb0';
          pCtx.shadowBlur = 1.5 + inten * 2.5;
          pCtx.stroke(verySlowPath);
        }
      } finally {
        pCtx.globalCompositeOperation = 'source-over';
        pCtx.shadowBlur = 0;
        pCtx.globalAlpha = 1;
      }
    }

    function renderFFTRegion(top, regionH, freqChannels, dt, overrideSampleRate) {
      if (!freqChannels) return;

      const box = getFftBounds(top, regionH);
      const binCount = freqChannels.left.length;
      const sampleRate = overrideSampleRate || AudioEngine.getSampleRate();
      const binHz = sampleRate / FFT_SIZE;

      let spec;
      if (state.channelView === 'ch1') {
        spec = freqChannels.left;
      } else if (state.channelView === 'ch2') {
        spec = freqChannels.right;
      } else {
        for (let i = 0; i < binCount; i++) {
          combinedFreq[i] = Math.max(freqChannels.left[i], freqChannels.right[i]);
        }
        spec = combinedFreq;
      }

      if (state.peakHold) {
        const decay = PEAK_HOLD_DECAY_DB_PER_SEC * Math.min(0.05, Math.max(0.004, dt / 1000));
        for (let i = 0; i < binCount; i++) {
          const v = spec[i];
          if (v > peakHoldDb[i]) {
            peakHoldDb[i] = Math.min(FFT_MAX_DB, v);
          } else {
            peakHoldDb[i] = Math.max(FFT_MIN_DB, peakHoldDb[i] - decay);
          }
        }
      }

      const curvePath = new Path2D();
      const fillPath = new Path2D();
      const peakPath = new Path2D();
      const baseY = box.top + box.h;

      const numPts = Math.min(Math.max(120, Math.floor(box.w)), 720);
      let firstX = box.left;
      let lastX = box.left;

      for (let p = 0; p <= numPts; p++) {
        const t = p / numPts;
        const x = box.left + t * box.w;
        const freqStart = FFT_MIN_FREQ * Math.pow(10, t * logSpan);
        const tNext = (p + 1) / numPts;
        const freqEnd = FFT_MIN_FREQ * Math.pow(10, tNext * logSpan);

        const idxStart = Math.max(1, Math.min(binCount - 1, Math.floor(freqStart / binHz)));
        const idxEnd = Math.max(idxStart, Math.min(binCount - 1, Math.ceil(freqEnd / binHz)));

        let db;
        let pDb;
        if (idxEnd > idxStart) {
          db = FFT_MIN_DB;
          pDb = FFT_MIN_DB;
          for (let b = idxStart; b <= idxEnd; b++) {
            if (spec[b] > db) db = spec[b];
            if (peakHoldDb[b] > pDb) pDb = peakHoldDb[b];
          }
        } else {
          const exactIdx = Math.max(1, Math.min(binCount - 1.001, freqStart / binHz));
          const i0 = Math.floor(exactIdx);
          const f = exactIdx - i0;
          db = spec[i0] * (1 - f) + spec[i0 + 1] * f;
          pDb = peakHoldDb[i0] * (1 - f) + peakHoldDb[i0 + 1] * f;
        }

        const y = dbToY(db, box.top, box.h);
        const py = dbToY(pDb, box.top, box.h);

        if (p === 0) {
          firstX = x;
          curvePath.moveTo(x, y);
          fillPath.moveTo(x, baseY);
          fillPath.lineTo(x, y);
          peakPath.moveTo(x, py);
        } else {
          curvePath.lineTo(x, y);
          fillPath.lineTo(x, y);
          peakPath.lineTo(x, py);
        }
        lastX = x;
      }

      fillPath.lineTo(lastX, baseY);
      fillPath.lineTo(firstX, baseY);
      fillPath.closePath();

      const inten = state.intensity / 100;

      pCtx.save();
      pCtx.beginPath();
      pCtx.rect(box.left, box.top, box.w, box.h);
      pCtx.clip();

      const grad = pCtx.createLinearGradient(0, box.top, 0, baseY);
      grad.addColorStop(0, `rgba(45, 255, 87, ${(0.18 + inten * 0.14).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(2, 18, 7, 0.03)');
      pCtx.shadowBlur = 0;
      pCtx.globalAlpha = 1;
      pCtx.fillStyle = grad;
      pCtx.fill(fillPath);

      pCtx.lineJoin = 'round';
      pCtx.lineCap = 'round';

      pCtx.strokeStyle = '#2dff57';
      pCtx.globalAlpha = 0.30 + inten * 0.62;
      pCtx.lineWidth = 2.0 + inten * 2.0;
      pCtx.shadowColor = '#2dff57';
      pCtx.shadowBlur = 5 + inten * 16;
      pCtx.stroke(curvePath);

      pCtx.strokeStyle = '#d8ffe0';
      pCtx.globalAlpha = 0.55 + inten * 0.42;
      pCtx.lineWidth = 1.0 + inten * 0.7;
      pCtx.shadowColor = '#7dff98';
      pCtx.shadowBlur = 2 + inten * 5;
      pCtx.stroke(curvePath);

      if (state.peakHold) {
        pCtx.strokeStyle = '#b8ffd0';
        pCtx.globalAlpha = 0.58 + inten * 0.35;
        pCtx.lineWidth = 1.0;
        pCtx.shadowColor = '#5dff88';
        pCtx.shadowBlur = 3;
        pCtx.stroke(peakPath);
      }

      pCtx.restore();
      pCtx.shadowBlur = 0;
      pCtx.globalAlpha = 1;
    }

    function measurePeak(data) {
      // Scan the newest 4096 samples from the tail for responsive metering at 16384 fftSize
      const start = Math.max(0, data.length - 4096);
      let peak = 0;
      for (let i = start; i < data.length; i++) {
        const absVal = Math.abs(data[i]);
        if (absVal > peak) peak = absVal;
      }
      return peak;
    }

    function renderFrame(dt, now, timeChannels, freqChannels) {
      if (width === 0 || height === 0) return;

      if (wasHighlighted && now >= Math.max(state.triggerHighlightUntil, state.hPosHighlightUntil)) {
        drawOverlay(now);
      }

      // Phosphor persistence fade — NO clearRect!
      const t = state.persistence / 100;
      const baseAlpha = 0.045 + Math.pow(1 - t, 1.8) * 0.505;
      const clampedDt = Math.min(Math.max(dt, 4), 50);
      const frameAlpha = 1 - Math.pow(1 - baseAlpha, clampedDt / 16.667);

      pCtx.globalCompositeOperation = 'source-over';
      pCtx.shadowBlur = 0;
      pCtx.globalAlpha = 1;
      pCtx.fillStyle = `rgba(2, 12, 5, ${frameAlpha.toFixed(4)})`;
      pCtx.fillRect(0, 0, width, height);

      if (!state.powered || !timeChannels) {
        if (state.signalActive || state.clipActive) {
          state.signalActive = false;
          state.clipActive = false;
          updateMeterLEDs();
        }
        updateTunerDisplay(now, null);
        return;
      }

      const peakL = measurePeak(timeChannels.left);
      const peakR = measurePeak(timeChannels.right);
      let activePeak = peakL;
      if (state.displayMode === 'xy' || state.channelView === 'dual') {
        activePeak = Math.max(peakL, peakR);
      } else if (state.channelView === 'ch2') {
        activePeak = peakR;
      }

      // TRUE Pre-Gain Raw CLIP metering (immune to Input Gain boost!)
      const rawPeaks = AudioEngine.readPreGainPeaks();
      const rawPeak = Math.max(rawPeaks.left, rawPeaks.right);

      if (activePeak > SIGNAL_THRESHOLD) state.signalHoldUntil = now + 160;
      if (rawPeak >= CLIP_THRESHOLD) state.clipHoldUntil = now + 280;

      const nextSignal = now < state.signalHoldUntil;
      const nextClip = now < state.clipHoldUntil;
      if (nextSignal !== state.signalActive || nextClip !== state.clipActive) {
        state.signalActive = nextSignal;
        state.clipActive = nextClip;
        updateMeterLEDs();
      }

      // Continuously record 1 ms (min, max) peak-detect pairs synced to exact audioCtx.currentTime
      RollBuffer.push(AudioEngine.getCurrentTime(), AudioEngine.getSampleRate(), timeChannels.left, timeChannels.right);

      updateTunerDisplay(now, freqChannels);

      const rollActive = isRollModeActive();
      const trigPeak = state.channelView === 'ch2' ? peakR : peakL;
      if (state.displayMode === 'yt') {
        if (rollActive) {
          renderRollRegion(0, height, RollBuffer.getSnapshot());
        } else {
          renderYTRegion(0, height, timeChannels, trigPeak);
        }
      } else if (state.displayMode === 'xy') {
        renderXY(timeChannels);
      } else if (state.displayMode === 'fft') {
        renderFFTRegion(0, height, freqChannels, dt);
      } else {
        const splitY = Math.floor(height * 0.5);
        if (rollActive) {
          renderRollRegion(0, splitY, RollBuffer.getSnapshot());
        } else {
          renderYTRegion(0, splitY, timeChannels, trigPeak);
        }
        renderFFTRegion(splitY, height - splitY, freqChannels, dt);
      }

      pushHistoryFrame(dt, timeChannels, freqChannels);
    }

    function exportSnapshotDataUrl() {
      const snap = document.createElement('canvas');
      snap.width = pCanvas.width;
      snap.height = pCanvas.height;
      const sCtx = snap.getContext('2d');

      // Base CRT glass background + phosphor trace + graticule overlay
      sCtx.fillStyle = PHOSPHOR_BG_SOLID;
      sCtx.fillRect(0, 0, snap.width, snap.height);
      sCtx.drawImage(pCanvas, 0, 0);
      sCtx.drawImage(oCanvas, 0, 0);

      // Subtle scanlines
      sCtx.fillStyle = 'rgba(0, 0, 0, 0.16)';
      for (let y = 0; y < snap.height; y += Math.max(3, Math.round(4 * dpr))) {
        sCtx.fillRect(0, y, snap.width, Math.max(1, Math.round(dpr)));
      }

      // Corner vignette
      const grad = sCtx.createRadialGradient(
        snap.width / 2, snap.height / 2, Math.min(snap.width, snap.height) * 0.3,
        snap.width / 2, snap.height / 2, Math.max(snap.width, snap.height) * 0.72
      );
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,4,1,0.72)');
      sCtx.fillStyle = grad;
      sCtx.fillRect(0, 0, snap.width, snap.height);

      // Corner HUD text
      sCtx.save();
      sCtx.scale(dpr, dpr);
      sCtx.font = '600 11px "Cascadia Mono", Consolas, monospace';
      sCtx.fillStyle = 'rgba(130, 255, 160, 0.85)';
      sCtx.shadowColor = 'rgba(45, 255, 87, 0.5)';
      sCtx.shadowBlur = 4;
      sCtx.textBaseline = 'top';
      sCtx.textAlign = 'left';
      sCtx.fillText(dom.hudCh1.textContent, 14, 10);
      sCtx.textAlign = 'right';
      sCtx.fillText(dom.hudFreq.textContent, width - 14, 10);

      if (state.displayMode !== 'fft' && state.displayMode !== 'split') {
        sCtx.textBaseline = 'bottom';
        sCtx.textAlign = 'left';
        sCtx.fillText(dom.hudTime.textContent, 14, height - 10);
        sCtx.textAlign = 'right';
        sCtx.fillText(dom.hudTrig.textContent, width - 14, height - 10);
      }

      if (state.hold) {
        const tag = 'HOLD';
        const tw = sCtx.measureText(tag).width;
        const bx = width - tw - 30;
        const by = 32;
        sCtx.shadowBlur = 0;
        sCtx.fillStyle = 'rgba(28, 18, 4, 0.88)';
        sCtx.fillRect(bx, by, tw + 16, 20);
        sCtx.strokeStyle = 'rgba(255, 190, 60, 0.85)';
        sCtx.strokeRect(bx + 0.5, by + 0.5, tw + 15, 19);
        sCtx.fillStyle = '#ffd166';
        sCtx.textBaseline = 'middle';
        sCtx.textAlign = 'center';
        sCtx.fillText(tag, bx + (tw + 16) / 2, by + 10.5);
      }
      sCtx.restore();

      return snap.toDataURL('image/png');
    }

    function redrawFrozen() {
      if (width === 0 || height === 0) return;

      const rollActive = isRollModeActive();
      if (rollActive && frozenRoll) {
        clearPhosphor();
        drawOverlay(performance.now());
        if (state.displayMode === 'yt') {
          renderRollRegion(0, height, frozenRoll);
        } else {
          const splitY = Math.floor(height * 0.5);
          renderRollRegion(0, splitY, frozenRoll);
          if (frozenHistory && frozenHistory.length > 0) {
            const latest = frozenHistory[frozenHistory.length - 1];
            peakHoldDb.set(latest.peakHold);
            renderFFTRegion(splitY, height - splitY, { left: latest.freqL, right: latest.freqR }, 0, latest.sampleRate);
          }
        }
        return;
      }

      if (!frozenHistory || frozenHistory.length === 0) return;

      clearPhosphor();
      drawOverlay(performance.now());

      const t = state.persistence / 100;
      const baseAlpha = 0.045 + Math.pow(1 - t, 1.8) * 0.505;

      // Replay the captured 12-frame phosphor history chronologically with exact persistence decay
      for (let idx = 0; idx < frozenHistory.length; idx++) {
        const f = frozenHistory[idx];

        if (idx > 0) {
          const clampedDt = Math.min(Math.max(f.dt, 4), 50);
          const frameAlpha = 1 - Math.pow(1 - baseAlpha, clampedDt / 16.667);
          pCtx.globalCompositeOperation = 'source-over';
          pCtx.shadowBlur = 0;
          pCtx.globalAlpha = 1;
          pCtx.fillStyle = `rgba(2, 12, 5, ${frameAlpha.toFixed(4)})`;
          pCtx.fillRect(0, 0, width, height);
        }

        peakHoldDb.set(f.peakHold);

        const timeCh = { left: f.timeL, right: f.timeR };
        const freqCh = { left: f.freqL, right: f.freqR };
        const trigObj = { triggered: f.triggered, offset: f.triggerOffset };
        const peakL = measurePeak(f.timeL);
        const peakR = measurePeak(f.timeR);
        const trigPeak = state.channelView === 'ch2' ? peakR : peakL;

        if (state.displayMode === 'yt') {
          renderYTRegion(0, height, timeCh, trigPeak, trigObj, f.sampleRate);
        } else if (state.displayMode === 'xy') {
          renderXY(timeCh);
        } else if (state.displayMode === 'fft') {
          renderFFTRegion(0, height, freqCh, 0, f.sampleRate);
        } else {
          const splitY = Math.floor(height * 0.5);
          renderYTRegion(0, splitY, timeCh, trigPeak, trigObj, f.sampleRate);
          renderFFTRegion(splitY, height - splitY, freqCh, 0, f.sampleRate);
        }
      }
    }

    return {
      resize,
      clearPhosphor,
      resetPeakHold,
      resetHistory,
      captureFrozenHistory,
      getLastTrigger,
      redrawFrozen,
      drawOverlay,
      renderFrame,
      exportSnapshotDataUrl,
    };
  })();

  /* ============================================================
     9. Lab Tools (HOLD, Snapshot PNG, Pure CRT Mode)
     ============================================================ */
  let peekTimer = null;
  let snapFlashTimer = null;

  function toggleHold() {
    state.hold = !state.hold;
    if (state.hold) {
      frozenHistory = CRTRenderer.captureFrozenHistory();
      frozenRoll = RollBuffer.clone();
    } else {
      frozenHistory = null;
      frozenRoll = null;
      RollBuffer.resyncClock(AudioEngine.getCurrentTime());
    }
    dom.btnHold.classList.toggle('active-amber', state.hold);
    dom.btnHold.setAttribute('aria-pressed', String(state.hold));
    dom.crtHoldBadge.classList.toggle('hidden', !state.hold);
  }

  function saveSnapshotPng() {
    try {
      const url = CRTRenderer.exportSnapshotDataUrl();
      const link = document.createElement('a');
      link.href = url;
      link.download = 'tek-web-465-ekran.png';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      dom.btnSnapshot.classList.add('flash-green');
      if (snapFlashTimer) clearTimeout(snapFlashTimer);
      snapFlashTimer = setTimeout(() => {
        dom.btnSnapshot.classList.remove('flash-green');
        snapFlashTimer = null;
      }, 450);
    } catch (err) {
      console.error('PNG kaydedilemedi:', err);
    }
  }

  function togglePureCrt(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !state.pureCrt;
    if (next === state.pureCrt) return;

    state.pureCrt = next;
    dom.chassis.classList.toggle('pure-crt-mode', next);
    dom.btnPureCrt.setAttribute('aria-pressed', String(next));

    if (peekTimer) {
      clearTimeout(peekTimer);
      peekTimer = null;
    }

    if (next) {
      dom.pureCrtExitZone.classList.add('peek');
      peekTimer = setTimeout(() => {
        dom.pureCrtExitZone.classList.remove('peek');
        peekTimer = null;
      }, 2200);
    } else {
      dom.pureCrtExitZone.classList.remove('peek');
    }

    requestAnimationFrame(() => CRTRenderer.resize());
  }

  /* ============================================================
     10. UI Synchronization
     ============================================================ */
  function updateAlertUI() {
    const el = dom.sourceAlert;
    el.classList.remove('alert-warning', 'alert-error', 'alert-info', 'hidden');
    if (!state.sourceAlert) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.classList.add(`alert-${state.sourceAlert.type}`);
    el.textContent = state.sourceAlert.text;
  }

  function updateFilePlayerUI() {
    const info = AudioEngine.getFileTimeInfo();
    const dur = info.duration || state.fileDuration || 0;
    dom.fileNameDisplay.textContent = state.fileLoaded
      ? state.fileName
      : 'Dosya seçilmedi veya CRT üzerine bırakın';
    dom.fileNameDisplay.title = state.fileLoaded ? state.fileName : '';

    dom.btnFilePlay.disabled = !state.fileLoaded;
    dom.btnFilePlay.textContent = state.filePlaying ? '⏸ Duraklat' : '▶ Oynat';
    dom.ctrlFileSeek.disabled = !state.fileLoaded || dur <= 0;

    if (!state.isSeekingFile) {
      dom.ctrlFileSeek.value = dur > 0 ? String(Math.round((info.current / dur) * 1000)) : '0';
    }
    dom.valFileTime.textContent = `${formatSeconds(info.current)} / ${formatSeconds(dur)}`;
    dom.valFileVol.textContent = `%${Math.round(state.fileVolume * 100)}`;
  }

  function updateMeterLEDs() {
    dom.ledSignal.classList.toggle('on-green', state.powered && state.signalActive);
    dom.ledClip.classList.toggle('on-red', state.powered && state.clipActive);
  }

  function updateTriggerIndicators() {
    const badge = dom.triggerBadge;
    const led = dom.ledTrigger;

    badge.classList.remove('standby', 'locked', 'auto');
    led.classList.remove('on-green', 'on-amber');

    if (!state.powered || state.displayMode === 'xy' || state.displayMode === 'fft' || isRollModeActive()) {
      badge.textContent = !state.powered ? 'BEKLEME' : isRollModeActive() ? 'ROLL' : 'DEVRE DIŞI';
      badge.classList.add('standby');
      return;
    }

    if (state.triggered) {
      badge.textContent = 'KİLİTLİ ↗';
      badge.classList.add('locked');
      led.classList.add('on-green');
    } else {
      badge.textContent = 'SERBEST (AUTO)';
      badge.classList.add('auto');
      led.classList.add('on-amber');
    }
  }

  function updateUI() {
    const timeMs = TIMEBASE_STEPS[state.timebaseIndex];
    const volts = VOLTS_STEPS[state.voltsIndex];
    const waveLabel = WAVE_LABELS[state.waveform];
    const srcLabel = SOURCE_LABELS[state.source];
    const modeLabel = MODE_LABELS[state.displayMode];
    const chLabel = CHANNEL_LABELS[state.channelView];
    const timeText = formatTimebase(timeMs);
    const voltsText = formatVolts(volts);
    const trigText = formatTrigger(state.triggerLevel);
    const gainText = formatGain(state.inputGain);
    const isOsc = state.source === 'oscillator';
    const isFftActive = state.displayMode === 'fft' || state.displayMode === 'split';
    const isTimeActive = state.displayMode === 'yt' || state.displayMode === 'split';
    const isXy = state.displayMode === 'xy';
    const rollActive = isRollModeActive();

    // ROLL badge visibility
    dom.crtRollBadge.classList.toggle('hidden', !rollActive);

    // Source selector buttons & conditional UI rows
    dom.sourceButtons.forEach((btn) => {
      const active = btn.dataset.source === state.source;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    dom.micDeviceRow.classList.toggle('hidden', state.source !== 'mic');
    dom.displayCaptureRow.classList.toggle('hidden', state.source !== 'display');
    dom.filePlayerRow.classList.toggle('hidden', state.source !== 'file');

    // Display mode buttons & contextual visibility
    dom.modeButtons.forEach((btn) => {
      const active = btn.dataset.mode === state.displayMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    dom.moduleXy.classList.toggle('hidden', !isXy);
    dom.moduleFft.classList.toggle('hidden', !isFftActive);
    dom.channelGrid.classList.toggle('is-inactive', isXy);
    dom.rowTimebase.classList.toggle('is-inactive', !isTimeActive);
    dom.rowVolts.classList.toggle('is-inactive', state.displayMode === 'fft');
    dom.moduleTrigger.classList.toggle('is-inactive', !isTimeActive || rollActive);
    dom.modulePosition.classList.toggle('is-inactive', state.displayMode === 'fft');
    dom.rowVPosCh1.classList.toggle('is-inactive', !isXy && state.channelView === 'ch2');
    dom.rowVPosCh2.classList.toggle('is-inactive', !isXy && state.channelView === 'ch1');
    dom.rowHPos.classList.toggle('is-inactive', rollActive);

    // Sync position slider values & readouts
    dom.ctrlVPosCh1.value = String(state.vPosCh1);
    dom.ctrlVPosCh2.value = String(state.vPosCh2);
    dom.ctrlHPos.value = String(state.hPos);
    dom.valVPosCh1.textContent = formatDivOffset(state.vPosCh1);
    dom.valVPosCh2.textContent = formatDivOffset(state.vPosCh2);
    dom.valHPos.textContent = formatDivOffset(state.hPos);

    // X-Y projection buttons, analog smooth & exposure readout
    dom.xyStyleButtons.forEach((btn) => {
      const active = btn.dataset.xyStyle === state.xyStyle;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    dom.toggleXySmooth.checked = state.xyAnalogSmooth;
    const xyMs = Math.round((state.xyWindow / AudioEngine.getSampleRate()) * 1000);
    dom.valXyWindow.textContent = `${state.xyWindow} örn (~${xyMs} ms)`;

    // Internal oscillator panel & Stereo X-Y controls
    dom.moduleSignal.classList.toggle('is-inactive', !isOsc);
    dom.stereoRatioRow.classList.toggle('hidden', !state.stereoTest);
    dom.ratioButtons.forEach((btn) => {
      const active = btn.dataset.ratio === state.stereoRatio;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    // Channel view buttons
    dom.channelButtons.forEach((btn) => {
      const active = btn.dataset.channel === state.channelView;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    // Power state
    dom.btnPower.classList.toggle('active', state.powered);
    dom.btnPower.setAttribute('aria-pressed', String(state.powered));
    dom.btnPowerText.textContent = state.powered ? 'GÜÇ AÇIK / DURDUR' : 'GÜÇ / BAŞLAT';
    dom.ledPower.classList.toggle('on-green', state.powered);
    dom.standbyMsg.classList.toggle('hidden', state.powered);

    // Audio monitor switch (strictly Oscillator mode only)
    dom.toggleAudio.disabled = !isOsc;
    dom.audioSwitchRow.classList.toggle('is-disabled', !isOsc);
    if (!isOsc) {
      dom.toggleAudio.checked = false;
      dom.audioSwitchNote.textContent = 'Yalnızca Test Osilatörü modunda aktif';
    } else {
      dom.audioSwitchNote.textContent = 'Güvenli %5 kazanç • Varsayılan kapalı';
    }
    dom.ledAudio.classList.toggle('on-amber', state.powered && isOsc && state.audioMonitor);

    // Waveform buttons
    dom.waveButtons.forEach((btn) => {
      const active = btn.dataset.wave === state.waveform;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    // Numeric value badges
    const freqText = formatFreq(state.frequency);
    dom.ctrlFreq.value = String(freqToSlider(state.frequency));
    dom.freqPresetButtons.forEach((btn) => {
      const presetHz = Number(btn.dataset.freq);
      btn.classList.toggle('active', Math.abs(state.frequency - presetHz) < 0.05);
    });
    dom.valGain.textContent = gainText;
    dom.valFftSmooth.textContent = state.fftSmoothing.toFixed(2);
    dom.valFreq.textContent = state.stereoTest
      ? (state.stereoRatio === 'cube' ? '3B Küp (Vektör)' : `${freqText} (${state.stereoRatio})`)
      : freqText;
    dom.valTimebase.textContent = timeText;
    dom.valVolts.textContent = voltsText;
    dom.valTrigger.textContent = trigText;
    dom.valPersistence.textContent = `%${state.persistence} • ${describePersistence(state.persistence)}`;
    dom.valIntensity.textContent = `%${state.intensity}`;

    // Top bar telemetry
    dom.telSource.textContent = srcLabel;
    dom.telMode.textContent = modeLabel;
    dom.telChannel.textContent = isXy ? 'X-Y' : chLabel;
    dom.telWave.textContent = isOsc
      ? (state.stereoTest ? (state.stereoRatio === 'cube' ? '3B KÜP' : `XY ${state.stereoRatio}`) : waveLabel)
      : state.source === 'file'
        ? 'STEREO'
        : 'HARİCİ';
    if (!state.powered) {
      dom.telFreq.textContent = '--';
    }
    dom.telTime.textContent = timeText;
    dom.telVolts.textContent = voltsText;
    dom.telRate.textContent = AudioEngine.isInitialized()
      ? `${(AudioEngine.getSampleRate() / 1000).toFixed(1)} kHz`
      : '-- kHz';

    // CRT bezel & corner HUD
    dom.crtHud.classList.toggle('compact-bottom', isFftActive);
    const bezelTexts = {
      yt: '10 × 8 DIV GRATICULE • P31 DUAL-TRACE • SCHMITT TRIGGER',
      xy: 'LISSAJOUS X-Y • ADDITIVE LIGHTER BEAM PHYSICS',
      fft: 'LOG SPECTRUM ANALYZER • 20 Hz – 20 kHz • dBFS',
      split: 'SPLIT VIEW • TOP: Y-T OSCILLOSCOPE  |  BOTTOM: LOG FFT',
    };
    dom.bezelMarkTop.textContent = bezelTexts[state.displayMode];

    const hudChPrefix = isXy
      ? 'X=CH1 / Y=CH2'
      : state.channelView === 'dual'
        ? 'DUAL (CH1+CH2)'
        : state.channelView === 'ch2'
          ? 'CH2'
          : 'CH1';
    const trigCh = state.channelView === 'ch2' ? 'CH2' : 'CH1';
    dom.hudCh1.textContent = state.displayMode === 'fft'
      ? `FFT (${chLabel}) • GAIN ${gainText}`
      : `${hudChPrefix}: ${voltsText} • GAIN ${gainText}`;
    dom.hudFreq.textContent = isOsc
      ? (state.stereoTest
          ? (state.stereoRatio === 'cube'
              ? 'SRC: SAF VEKTÖR • 3B DÖNEN KÜP'
              : `SRC: STEREO X-Y (${state.stereoRatio}) • ${freqText}`)
          : `SRC: ${srcLabel} • ${freqText} (${waveLabel})`)
      : state.source === 'file' && state.fileLoaded
        ? `SRC: DOSYA • ${state.fileName.slice(0, 28)}`
        : `SRC: ${srcLabel} • HAM GİRİŞ`;
    dom.hudTime.textContent = isXy
      ? `PENCERE: ${state.xyWindow} örn (${state.xyStyle === 'dots' ? 'NOKTA' : 'IŞIN'})`
      : rollActive
        ? `ZAMAN: ${timeText} (ROLL)`
        : `ZAMAN: ${timeText}`;
    dom.hudTrig.textContent = isXy
      ? `VOLTS: ${voltsText}`
      : rollActive
        ? 'AKIM: SAĞDAN SOLA'
        : `TRIG (${trigCh}) ↗: ${trigText}`;

    updateFilePlayerUI();
    updateAlertUI();
    updateMeterLEDs();
    updateTriggerIndicators();
  }

  /* ============================================================
     11. Source Activation & File Drop Handlers
     ============================================================ */
  function describeCaptureError(err, sourceType) {
    if (err && err.code === 'NO_AUDIO_TRACK') {
      return {
        type: 'warning',
        text: 'Ses paylaşılmadı: Lütfen paylaşım ekranında sekme/sistem sesi kutucuğunu işaretleyin.',
      };
    }
    if (err && err.code === 'UNSUPPORTED') {
      return { type: 'error', text: err.message };
    }
    if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
      return {
        type: 'warning',
        text:
          sourceType === 'mic'
            ? 'Mikrofon izni reddedildi. Tarayıcı izinlerini kontrol edin.'
            : 'Ekran/sekme paylaşımı iptal edildi veya izin verilmedi.',
      };
    }
    if (err && err.name === 'NotFoundError') {
      return {
        type: 'error',
        text: 'Kullanılabilir bir ses giriş cihazı bulunamadı.',
      };
    }
    return {
      type: 'error',
      text: `Ses kaynağı başlatılamadı: ${(err && err.message) || 'Bilinmeyen hata'}`,
    };
  }

  async function handleDisplayEndedExternally() {
    state.source = 'oscillator';
    state.audioMonitor = false;
    state.triggered = false;
    state.signalActive = false;
    state.clipActive = false;
    CRTRenderer.resetPeakHold();
    CRTRenderer.resetHistory();
    RollBuffer.reset();
    setAlert('info', 'Ekran/sekme paylaşımı durduruldu. Test Osilatörü moduna geçildi.');

    if (state.powered) {
      try {
        await AudioEngine.startOscillator();
      } catch (err) {
        state.powered = false;
        console.error('Osilatöre dönüş hatası:', err);
      }
    }
    updateUI();
  }

  async function activateCurrentSource() {
    if (state.source === 'oscillator') {
      return await AudioEngine.startOscillator();
    }
    if (state.source === 'mic') {
      const ok = await AudioEngine.startMic(state.selectedMicId);
      if (ok) {
        await refreshMicDevices();
      }
      return ok;
    }
    if (state.source === 'display') {
      return await AudioEngine.startDisplay(handleDisplayEndedExternally);
    }
    if (state.source === 'file') {
      return await AudioEngine.startFileSource(state.fileLoaded);
    }
    return false;
  }

  async function switchSource(nextSource) {
    if (nextSource === state.source && !state.sourceAlert) return;

    state.source = nextSource;
    state.triggered = false;
    state.signalActive = false;
    state.clipActive = false;
    CRTRenderer.resetPeakHold();
    CRTRenderer.resetHistory();
    RollBuffer.reset();
    setAlert(null, '');

    if (nextSource !== 'oscillator') {
      state.audioMonitor = false;
      dom.toggleAudio.checked = false;
      AudioEngine.setAudioMonitor(false);
    }

    if (nextSource === 'mic') {
      refreshMicDevices();
    }

    if (state.powered) {
      try {
        const ok = await activateCurrentSource();
        if (!ok) return;
      } catch (err) {
        const info = describeCaptureError(err, nextSource);
        setAlert(info.type, info.text);
        await AudioEngine.stop();
        state.powered = false;
      }
    }

    updateUI();
  }

  async function handleAudioFileSelected(file) {
    setAlert(null, '');
    try {
      AudioEngine.loadAudioFile(file);
      state.source = 'file';
      state.audioMonitor = false;
      dom.toggleAudio.checked = false;
      AudioEngine.setAudioMonitor(false);
      CRTRenderer.resetPeakHold();
      await AudioEngine.startFileSource(true);
      state.powered = true;
      if (state.hold) {
        toggleHold();
      }
    } catch (err) {
      setAlert('error', (err && err.message) || 'Ses dosyası yüklenemedi.');
    }
    updateUI();
  }

  /* ============================================================
     12. Event Wiring
     ============================================================ */
  function bindEvents() {
    // Lab Tools
    dom.btnHold.addEventListener('click', toggleHold);
    dom.btnSnapshot.addEventListener('click', saveSnapshotPng);
    dom.btnPureCrt.addEventListener('click', () => togglePureCrt());
    dom.btnExitPureCrt.addEventListener('click', () => togglePureCrt(false));

    // Keyboard shortcuts: [Space] -> HOLD, [F] -> Pure CRT, [Escape] -> Exit Pure CRT
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
      const type = e.target && e.target.type ? e.target.type.toLowerCase() : '';
      if (tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && type !== 'range')) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        toggleHold();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        togglePureCrt();
      } else if (e.key === 'Escape' && state.pureCrt) {
        e.preventDefault();
        togglePureCrt(false);
      }
    });

    // Drag & Drop audio file on CRT screen
    let dragDepth = 0;
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    dom.crtSection.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth += 1;
      dom.crtDropOverlay.classList.remove('hidden');
    });

    dom.crtSection.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    });

    dom.crtSection.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        dom.crtDropOverlay.classList.add('hidden');
      }
    });

    dom.crtSection.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      dom.crtDropOverlay.classList.add('hidden');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) {
        handleAudioFileSelected(file);
      }
    });

    // Input Source selector
    dom.sourceButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const src = btn.dataset.source;
        if (!src || !SOURCE_LABELS[src]) return;
        switchSource(src);
      });
    });

    // Local Audio File picker & player controls
    dom.btnPickFile.addEventListener('click', () => dom.inputAudioFile.click());
    dom.inputAudioFile.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) {
        handleAudioFileSelected(file);
      }
      e.target.value = '';
    });

    dom.btnFilePlay.addEventListener('click', () => {
      AudioEngine.toggleFilePlayPause();
    });

    dom.ctrlFileSeek.addEventListener('pointerdown', () => {
      state.isSeekingFile = true;
    });
    dom.ctrlFileSeek.addEventListener('pointerup', () => {
      state.isSeekingFile = false;
    });
    dom.ctrlFileSeek.addEventListener('input', (e) => {
      state.isSeekingFile = true;
      AudioEngine.seekFile(Number(e.target.value) / 1000);
    });
    dom.ctrlFileSeek.addEventListener('change', (e) => {
      AudioEngine.seekFile(Number(e.target.value) / 1000);
      state.isSeekingFile = false;
    });

    dom.ctrlFileVol.addEventListener('input', (e) => {
      AudioEngine.setFileVolume(Number(e.target.value) / 100);
      updateFilePlayerUI();
    });

    // Display Mode selector
    dom.modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        if (!mode || !MODE_LABELS[mode] || mode === state.displayMode) return;
        state.displayMode = mode;
        CRTRenderer.clearPhosphor();
        CRTRenderer.drawOverlay(performance.now());
        if (state.hold && frozenHistory && frozenHistory.length) {
          CRTRenderer.redrawFrozen();
        } else {
          CRTRenderer.resetHistory();
        }
        updateUI();
      });
    });

    // X-Y projection style, analog smoothing & exposure window
    dom.xyStyleButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const style = btn.dataset.xyStyle;
        if (style !== 'line' && style !== 'dots') return;
        state.xyStyle = style;
        CRTRenderer.clearPhosphor();
        if (state.hold && frozenHistory && frozenHistory.length) CRTRenderer.redrawFrozen();
        updateUI();
      });
    });

    dom.toggleXySmooth.addEventListener('change', (e) => {
      state.xyAnalogSmooth = Boolean(e.target.checked);
      if (state.hold && frozenHistory && frozenHistory.length) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.ctrlXyWindow.addEventListener('input', (e) => {
      state.xyWindow = Number(e.target.value);
      if (state.hold && frozenHistory && frozenHistory.length) CRTRenderer.redrawFrozen();
      updateUI();
    });

    // Microphone device dropdown
    dom.ctrlMicDevice.addEventListener('change', async (e) => {
      state.selectedMicId = e.target.value;
      setAlert(null, '');
      CRTRenderer.resetPeakHold();
      if (state.powered && state.source === 'mic') {
        try {
          await AudioEngine.startMic(state.selectedMicId);
          await refreshMicDevices();
        } catch (err) {
          const info = describeCaptureError(err, 'mic');
          setAlert(info.type, info.text);
          await AudioEngine.stop();
          state.powered = false;
        }
        updateUI();
      }
    });

    dom.btnRefreshMics.addEventListener('click', refreshMicDevices);

    // Re-select display/tab share
    dom.btnReselectDisplay.addEventListener('click', async () => {
      setAlert(null, '');
      CRTRenderer.resetPeakHold();
      try {
        const ok = await AudioEngine.startDisplay(handleDisplayEndedExternally);
        if (ok) {
          state.powered = true;
        }
      } catch (err) {
        const info = describeCaptureError(err, 'display');
        setAlert(info.type, info.text);
        if (state.powered) {
          await AudioEngine.stop();
          state.powered = false;
        }
      }
      updateUI();
    });

    // Power button
    dom.btnPower.addEventListener('click', async () => {
      if (!state.powered) {
        setAlert(null, '');
        CRTRenderer.resetPeakHold();
        try {
          const ok = await activateCurrentSource();
          if (ok) {
            state.powered = true;
          }
        } catch (err) {
          const info = describeCaptureError(err, state.source);
          setAlert(info.type, info.text);
          await AudioEngine.stop();
          state.powered = false;
        }
        updateUI();
      } else {
        state.powered = false;
        state.triggered = false;
        state.signalActive = false;
        state.clipActive = false;
        CRTRenderer.resetPeakHold();
        CRTRenderer.resetHistory();
        RollBuffer.reset();
        await AudioEngine.stop();
        updateUI();
      }
    });

    // Audio Monitor toggle (Oscillator mode only)
    dom.toggleAudio.addEventListener('change', (e) => {
      if (state.source !== 'oscillator') {
        e.target.checked = false;
        state.audioMonitor = false;
        AudioEngine.setAudioMonitor(false);
        updateUI();
        return;
      }
      state.audioMonitor = Boolean(e.target.checked);
      AudioEngine.setAudioMonitor(state.audioMonitor);
      updateUI();
    });

    // Channel View selector (CH1 / CH2 / DUAL)
    dom.channelButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const ch = btn.dataset.channel;
        if (!ch || !CHANNEL_LABELS[ch]) return;
        const prev = state.channelView;
        state.channelView = ch;
        if (ch === 'dual' && prev !== 'dual') {
          state.vPosCh1 = 2.0;
          state.vPosCh2 = -2.0;
        } else if (ch !== 'dual' && prev === 'dual') {
          state.vPosCh1 = 0.0;
          state.vPosCh2 = 0.0;
        }
        CRTRenderer.resetPeakHold();
        CRTRenderer.drawOverlay(performance.now());
        if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
        updateUI();
      });
    });

    // Pre-Amp Input Gain
    dom.ctrlGain.addEventListener('input', (e) => {
      state.inputGain = sliderToGain(Number(e.target.value));
      AudioEngine.setInputGain(state.inputGain);
      updateUI();
    });

    dom.btnGainUnity.addEventListener('click', () => {
      state.inputGain = 1.0;
      dom.ctrlGain.value = String(gainToSlider(1.0));
      AudioEngine.setInputGain(1.0);
      updateUI();
    });

    // FFT controls
    dom.togglePeakHold.addEventListener('change', (e) => {
      state.peakHold = Boolean(e.target.checked);
      if (!state.peakHold) {
        CRTRenderer.resetPeakHold();
      }
    });

    dom.ctrlFftSmooth.addEventListener('input', (e) => {
      state.fftSmoothing = Number(e.target.value);
      AudioEngine.setFftSmoothing(state.fftSmoothing);
      updateUI();
    });

    // Internal test oscillator controls
    dom.waveButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const wave = btn.dataset.wave;
        if (!wave || !WAVE_LABELS[wave]) return;
        state.waveform = wave;
        AudioEngine.setWaveform(wave);
        updateUI();
      });
    });

    dom.ctrlFreq.addEventListener('input', (e) => {
      state.frequency = sliderToFreq(Number(e.target.value));
      AudioEngine.setFrequency(state.frequency);
      updateUI();
    });

    dom.freqPresetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const hz = Number(btn.dataset.freq);
        if (!Number.isFinite(hz) || hz < 1 || hz > 2000) return;
        state.frequency = hz;
        dom.ctrlFreq.value = String(freqToSlider(hz));
        AudioEngine.setFrequency(hz);
        updateUI();
      });
    });

    // Stereo Lissajous test oscillator toggle & ratio buttons
    dom.toggleStereoXy.addEventListener('change', async (e) => {
      state.stereoTest = Boolean(e.target.checked);
      CRTRenderer.resetPeakHold();
      if (state.powered && state.source === 'oscillator') {
        try {
          await AudioEngine.startOscillator();
        } catch (err) {
          console.error('Stereo X-Y osilatör hatası:', err);
        }
      }
      updateUI();
    });

    dom.ratioButtons.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ratio = btn.dataset.ratio;
        if (!ratio || (ratio !== 'cube' && !LISSAJOUS_RATIOS[ratio])) return;
        const wasCube = state.stereoRatio === 'cube';
        state.stereoRatio = ratio;

        if (ratio === 'cube' && state.displayMode !== 'xy') {
          state.displayMode = 'xy';
          CRTRenderer.clearPhosphor();
          CRTRenderer.drawOverlay(performance.now());
        }

        if (state.powered && state.source === 'oscillator' && state.stereoTest) {
          if (wasCube !== (ratio === 'cube')) {
            try {
              await AudioEngine.startOscillator();
            } catch (err) {
              console.error('Stereo X-Y mod geçiş hatası:', err);
            }
          } else {
            AudioEngine.setStereoRatio();
          }
        }
        updateUI();
      });
    });

    // Time/Div, Volts/Div, Position (V-Pos / H-Pos), Trigger, CRT Physics
    dom.ctrlTimebase.addEventListener('input', (e) => {
      state.timebaseIndex = Number(e.target.value);
      CRTRenderer.drawOverlay(performance.now());
      if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.ctrlVolts.addEventListener('input', (e) => {
      state.voltsIndex = Number(e.target.value);
      state.triggerHighlightUntil = performance.now() + 900;
      CRTRenderer.drawOverlay(performance.now());
      if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.ctrlVPosCh1.addEventListener('input', (e) => {
      state.vPosCh1 = Number(e.target.value);
      CRTRenderer.drawOverlay(performance.now());
      if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.btnVPosCh1Zero.addEventListener('click', () => {
      state.vPosCh1 = 0;
      CRTRenderer.drawOverlay(performance.now());
      if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.ctrlVPosCh2.addEventListener('input', (e) => {
      state.vPosCh2 = Number(e.target.value);
      CRTRenderer.drawOverlay(performance.now());
      if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.btnVPosCh2Zero.addEventListener('click', () => {
      state.vPosCh2 = 0;
      CRTRenderer.drawOverlay(performance.now());
      if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.ctrlHPos.addEventListener('input', (e) => {
      state.hPos = Number(e.target.value);
      state.hPosHighlightUntil = performance.now() + 1000;
      CRTRenderer.drawOverlay(performance.now());
      if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.btnHPosZero.addEventListener('click', () => {
      state.hPos = 0;
      state.hPosHighlightUntil = performance.now() + 1000;
      CRTRenderer.drawOverlay(performance.now());
      if (state.hold && (frozenHistory || frozenRoll)) CRTRenderer.redrawFrozen();
      updateUI();
    });

    dom.ctrlTrigger.addEventListener('input', (e) => {
      state.triggerLevel = Number(e.target.value);
      state.triggerHighlightUntil = performance.now() + 1100;
      CRTRenderer.drawOverlay(performance.now());
      updateUI();
    });

    dom.btnTriggerZero.addEventListener('click', () => {
      state.triggerLevel = 0;
      dom.ctrlTrigger.value = '0';
      state.triggerHighlightUntil = performance.now() + 1100;
      CRTRenderer.drawOverlay(performance.now());
      updateUI();
    });

    dom.ctrlPersistence.addEventListener('input', (e) => {
      state.persistence = Number(e.target.value);
      updateUI();
    });

    dom.ctrlIntensity.addEventListener('input', (e) => {
      state.intensity = Number(e.target.value);
      if (state.hold && frozenHistory && frozenHistory.length) CRTRenderer.redrawFrozen();
      updateUI();
    });

    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
      navigator.mediaDevices.addEventListener('devicechange', refreshMicDevices);
    }

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => CRTRenderer.resize());
      ro.observe(dom.viewport);
    }
    window.addEventListener('resize', () => CRTRenderer.resize());
  }

  /* ============================================================
     13. Main Animation Loop & Bootstrap
     ============================================================ */
  let lastTimestamp = performance.now();

  function tick(now) {
    const dt = now - lastTimestamp;
    lastTimestamp = now;

    if (!state.hold) {
      const timeChannels = state.powered ? AudioEngine.readTimeChannels() : null;
      const freqChannels = state.powered ? AudioEngine.readFreqChannels() : null;
      CRTRenderer.renderFrame(dt, now, timeChannels, freqChannels);
    }

    requestAnimationFrame(tick);
  }

  function init() {
    bindEvents();
    CRTRenderer.resize();
    updateUI();
    requestAnimationFrame((now) => {
      lastTimestamp = now;
      tick(now);
    });
  }

  init();
})();
