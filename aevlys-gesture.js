/* Aevlys AI · Zoom/Meet-Grade Video, Microphone & Motion Pitch Studio (100% On-Device, Zero Upload) */
(function () {
  const HIST_KEY = "aevlys_gesture_history_v2";
  const ANALYSIS_W = 200;
  const ANALYSIS_H = 150;
  const SAMPLE_MS = 200; // 5 Hz kinematic motion + voice sampling
  const VU_BAR_COUNT = 20;

  // Exact same 3 pitch levels & timing lights as Voice DNA Studio
  const PITCH_LEVELS = {
    pitch: {
      id: "pitch",
      name: "Elevator Pitch",
      range: "1 min",
      limit: 60,
      green: null,
      yellow: null,
      red: null,
      blurb: "Deliver a crisp 60-second elevator pitch with upright presence and clear vocal pace.",
    },
    intro: {
      id: "intro",
      name: "Intro Pitch",
      range: "3 min",
      limit: 180,
      green: 150,
      yellow: 165,
      red: 180,
      blurb: "3-minute intro pitch with Green 2:30, Yellow 2:45, and Red 3:00 timing lights.",
    },
    final: {
      id: "final",
      name: "Final Pitch",
      range: "5 min",
      limit: 300,
      green: 270,
      yellow: 285,
      red: 300,
      blurb: "Complete 5-minute final pitch with Green 4:30, Yellow 4:45, and Red 5:00 timing lights.",
    },
  };

  const QUALITY_PRESETS = {
    "720p30": { label: "HD 720p · 30fps", w: 1280, h: 720, fps: 30 },
    "1080p30": { label: "FHD 1080p · 30fps", w: 1920, h: 1080, fps: 30 },
    "720p60": { label: "HD 720p · 60fps", w: 1280, h: 720, fps: 60 },
    "480p30": { label: "480p · 30fps", w: 640, h: 480, fps: 30 },
  };

  const COACH_LEVELS = {
    supportive: {
      id: "supportive",
      name: "Supportive",
      grace: 30,
      mult: 0.65,
      postureDrop: 0.11,
      sway: 0.16,
      spike: 0.24,
      freezeSec: 7,
      asym: 0.62,
      lowLight: 45,
      tiltDeg: 9,
      caps: { crit: 79, red2: 84, red1: 89 },
    },
    executive: {
      id: "executive",
      name: "Executive",
      grace: 15,
      mult: 1.0,
      postureDrop: 0.08,
      sway: 0.12,
      spike: 0.19,
      freezeSec: 5,
      asym: 0.50,
      lowLight: 58,
      tiltDeg: 6.5,
      caps: { crit: 69, red2: 74, red1: 84 },
    },
    vc: {
      id: "vc",
      name: "VC Pitch Arena",
      grace: 0,
      mult: 1.35,
      postureDrop: 0.06,
      sway: 0.09,
      spike: 0.15,
      freezeSec: 3.5,
      asym: 0.40,
      lowLight: 68,
      tiltDeg: 4.5,
      caps: { crit: 59, red2: 69, red1: 79 },
    },
  };

  const DRILLS = {
    opener: {
      id: "opener",
      name: "Power Opener",
      duration: 15,
      goal: "Align eyes with the top guide line, keep shoulders level, and speak clearly during the first 15 seconds.",
      cue: "Roll shoulders back, sit or stand tall, and project calmly straight into the lens.",
      check: "posture",
    },
    balance: {
      id: "balance",
      name: "Balanced Two-Hand Frame",
      duration: 20,
      goal: "Use both hands evenly inside the chest-to-waist box while delivering a 20-second value point.",
      cue: "Mirror your dominant hand with your quieter hand so energy stays symmetric.",
      check: "symmetry",
    },
    pause: {
      id: "pause",
      name: "Stillness & Emphasis Pause",
      duration: 15,
      goal: "Hold your shoulders steady and hands calm while making one bold, high-conviction claim.",
      cue: "Replace fidget spikes with a clean 1.5-second silent pause after your claim.",
      check: "calm",
    },
    close: {
      id: "close",
      name: "Confident Close Hold",
      duration: 15,
      goal: "Deliver your closing ask centered on camera, hold steady posture, and keep eyes locked on the lens.",
      cue: "Hold still for 2 full seconds after your final word before stopping.",
      check: "framing",
    },
  };

  const POWER_WORDS = new Set([
    "will","because","proven","guarantee","guaranteed","commit","committed","deliver","delivered",
    "results","clearly","absolutely","definitely","imagine","launch","launched","build","built",
    "growth","transform","win","lead","own","decide","confident","solve","solved","achieve",
    "impact","momentum","scale","vision","opportunity","revenue","customer","measurable",
  ]);
  const FILLER_RE = /\b(you know|i mean|sort of|kind of|basically|actually|literally|um+|uh+|uhm+|erm+|hmm+|ah|er|like)\b/gi;
  const LIKE_PREV = new Set(["i","we","you","they","he","she","would","could","should","do","don't","dont","didn't","didnt","looks","look","looked","feels","feel","sounds","seems","something","anything","nothing","people","who","what","i'd","we'd","you'd","they'd"]);
  const HEDGE_RE = /\b(maybe|perhaps|probably|hopefully|i think|i guess|i suppose)\b/gi;

  const FIX_MAP = {
    "posture-drop": {
      drillId: "opener",
      title: "Posture Drop / Slouching",
      why: "Dropping your shoulders or chin lowers vocal projection and signals fatigue.",
      fix: "Raise your lens to eye level, reset your spine every 20 seconds, and keep your sternum lifted.",
    },
    "shoulder-tilt": {
      drillId: "opener",
      title: "Uneven Shoulder Tilt",
      why: "Leaning heavily to one side reduces executive composure on HD video calls.",
      fix: "Square both shoulders evenly to the camera edge and distribute weight evenly across both feet or seat.",
    },
    sway: {
      drillId: "close",
      title: "Body Sway / Off-Center Drift",
      why: "Side-to-side swaying distracts viewers and reads as nervous energy.",
      fix: "Anchor both feet flat, frame your chest dead-center on the rule-of-thirds line, and lean subtly forward only on key claims.",
    },
    freeze: {
      drillId: "balance",
      title: "Frozen / Stiff Delivery",
      why: "Long stretches with zero movement feel rehearsed and flat on camera.",
      fix: "Bring both hands into the chest-to-waist box and open your palms naturally when listing points or showing scale.",
    },
    fidget: {
      drillId: "pause",
      title: "Rapid Fidget / Motion Spike",
      why: "Sharp frantic bursts pull eyes away from your message and lower authority.",
      fix: "Slow hand speed by 30%, park hands calmly between sentences, and move only on stressed keywords.",
    },
    asymmetry: {
      drillId: "balance",
      title: "One-Sided Gesture Imbalance",
      why: "Gesturing with only one arm looks repetitive in close-up meeting framing.",
      fix: "Use open two-hand framing when stating benefits, comparisons, or numbers.",
    },
    "head-jitter": {
      drillId: "pause",
      title: "Restless Head / Upper-Body Bobbing",
      why: "Constant head movement lowers perceived poise in investor and executive rooms.",
      fix: "Anchor gaze straight into the webcam lens and reserve small nods for transitions.",
    },
    lighting: {
      drillId: "close",
      title: "Low Light / Poor Exposure",
      why: "Dim or backlit video hides facial micro-expressions and eye contact cues.",
      fix: "Turn on Studio Light Boost in AV Settings, face a window, or place a soft lamp behind your screen.",
    },
    "mic-clipping": {
      drillId: "pause",
      title: "Microphone Clipping / Audio Distortion",
      why: "Peaking above 0 dBFS causes harsh distortion that tires listeners instantly.",
      fix: "Step 6–10 inches back from your mic, enable Auto Gain Control in AV Settings, or lower input gain slightly.",
    },
    "mic-quiet": {
      drillId: "opener",
      title: "Low Vocal Projection / Quiet Audio",
      why: "Consistently quiet speech makes your pitch sound hesitant and hard to follow.",
      fix: "Speak from the diaphragm with steady breath support and move closer to your microphone.",
    },
    fillers: {
      drillId: "pause",
      title: "Frequent Filler Words",
      why: "Repeated 'um', 'uh', 'like', or 'basically' weaken precision and executive polish.",
      fix: "Swap every filler word for a crisp 1-second silent pause — silence reads as confidence.",
    },
    "pace-fast": {
      drillId: "pause",
      title: "Rushed Speaking Pace",
      why: "Speaking past 180 WPM makes metrics and proof points blur together.",
      fix: "Pause after every number or headline claim and target 130–160 WPM.",
    },
    "pace-slow": {
      drillId: "opener",
      title: "Slow / Low-Momentum Pace",
      why: "Dragging below 105 WPM can lose room energy in short investor pitches.",
      fix: "Trim throat-clearing intros and tighten sentences so ideas flow at 125–155 WPM.",
    },
    "under-time": {
      drillId: "opener",
      title: "Under Target Time",
      why: "Finishing early leaves proof, customer story, or conviction on the table.",
      fix: "Add one concise metric or customer proof point before your final call to action.",
    },
    "over-time": {
      drillId: "close",
      title: "Over Target Time",
      why: "Running past the pitch limit risks being cut off and signals weak pacing.",
      fix: "Watch the stage Green/Yellow/Red timing glow and begin your close as soon as Yellow lights up.",
    },
  };

  const state = {
    tab: "studio",
    levelId: "pitch",
    coachId: "executive",
    drillId: "opener",
    qualityId: "720p30",
    camDeviceId: "",
    micDeviceId: "",
    camEnabled: false,
    micEnabled: true,
    ccEnabled: true,
    stream: null,
    audioCtx: null,
    analyser: null,
    audioData: null,
    freqData: null,
    audioRaf: null,
    vuBars: [],
    recorder: null,
    chunks: [],
    videoBlobUrl: null,
    prevFrame: null,
    prevMotion: 0,
    hotspots: [],
    baseline: null,
    samples: [],
    recording: false,
    practicing: false,
    startedAt: 0,
    timerId: null,
    overlayRaf: null,
    sampleTimer: null,
    lastResult: null,
    lastStatus: "Ready",
    liveDb: -60,
    livePeak: 0,
    speechActiveFrames: 0,
    totalAudioFrames: 0,
    recognition: null,
    finalTranscript: "",
    interimTranscript: "",
    fillerEvents: [],
    lastFillerSeenCount: 0,
    liveMetrics: {
      upper: 0,
      left: 0,
      right: 0,
      brightness: 120,
      contrast: 45,
      tiltDeg: 0,
      jerk: 0,
      cx: 0.5,
      cy: 0.42,
    },
  };

  const $ = (sel) => document.querySelector(sel);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  };
  const clear = (node) => {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmtClock = (sec) => {
    const s = Math.max(0, Math.round(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const wordCount = (txt) => ((txt || "").trim().match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;

  const analysisCanvas = document.createElement("canvas");
  analysisCanvas.width = ANALYSIS_W;
  analysisCanvas.height = ANALYSIS_H;
  const analysisCtx = analysisCanvas.getContext("2d", { willReadFrequently: true });

  /* ---------- Filler / Voice DNA Helpers ---------- */
  function findFillers(text) {
    const out = [];
    FILLER_RE.lastIndex = 0;
    let m;
    while ((m = FILLER_RE.exec(text || ""))) {
      const raw = m[1].toLowerCase();
      if (raw === "like") {
        const b = text.slice(0, m.index).match(/([A-Za-z’']+)\W*$/);
        const a = text.slice(m.index + m[0].length).match(/^\W*([A-Za-z’']+)/);
        const prev = b ? b[1].toLowerCase().replace("’", "'") : "";
        const next = a ? a[1].toLowerCase() : "";
        if (LIKE_PREV.has(prev) || next === "to") continue;
      }
      out.push({ start: m.index, end: m.index + m[0].length, word: raw });
    }
    return out;
  }

  function countPowerWords(text) {
    const tokens = ((text || "").toLowerCase().match(/[a-z]+/g) || []);
    return tokens.filter((t) => POWER_WORDS.has(t)).length;
  }

  function countHedges(text) {
    HEDGE_RE.lastIndex = 0;
    return ((text || "").match(HEDGE_RE) || []).length;
  }

  function paceLabel(wpm) {
    if (wpm <= 0) return "No speech";
    if (wpm < 105) return "Slow";
    if (wpm < 128) return "Measured";
    if (wpm <= 165) return "Ideal";
    if (wpm <= 185) return "Brisk";
    return "Rushed";
  }

  /* ---------- Local History ---------- */
  function getHistory() {
    try {
      const raw = localStorage.getItem(HIST_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function pushHistory(entry) {
    try {
      const list = [entry, ...getHistory()].slice(0, 12);
      localStorage.setItem(HIST_KEY, JSON.stringify(list));
    } catch {
      // ignore storage errors
    }
  }

  function renderHistory() {
    const box = $("#vg-history-list");
    if (!box) return;
    clear(box);
    const items = getHistory();
    if (!items.length) {
      box.appendChild(el("p", "empty-note", "No studio sessions yet. Start a pitch or upload a video to build your history."));
      return;
    }
    for (const item of items) {
      const row = el("div", "hist-row");
      const top = el("div", "flex items-center justify-between gap-2 flex-wrap");
      top.append(
        el("span", "hist-name", `${item.levelName} · ${item.coachName}`),
        el("span", `badge ${item.score >= 82 ? "good" : item.score >= 65 ? "mid" : "low"}`, `${item.score}/100`)
      );
      const extra = item.wpm ? ` · ${item.wpm} WPM` : "";
      row.append(
        top,
        el("span", "hist-meta", `${fmtClock(item.durationSec)} · Eff ${item.efficiency}%${extra} · ${item.flawCount} flaw(s) · ${item.when}`)
      );
      box.appendChild(row);
    }
  }

  /* ---------- Selectors & Timing Lights ---------- */
  function renderSelectors() {
    const lvlBox = $("#vg-level-seg");
    if (lvlBox) {
      clear(lvlBox);
      for (const id of ["pitch", "intro", "final"]) {
        const f = PITCH_LEVELS[id];
        const b = el("button", "fmt-chip", `${f.name} `);
        b.type = "button";
        b.setAttribute("aria-pressed", String(state.levelId === id));
        b.disabled = state.recording || state.practicing;
        b.appendChild(el("small", "", f.range));
        b.addEventListener("click", () => {
          state.levelId = id;
          renderSelectors();
          updateTimingInfo();
        });
        lvlBox.appendChild(b);
      }
    }

    const coachBox = $("#vg-coach-seg");
    if (coachBox) {
      clear(coachBox);
      for (const id of ["supportive", "executive", "vc"]) {
        const c = COACH_LEVELS[id];
        const b = el("button", "", c.name);
        b.type = "button";
        b.setAttribute("aria-pressed", String(state.coachId === id));
        b.disabled = state.recording || state.practicing;
        b.addEventListener("click", () => {
          state.coachId = id;
          renderSelectors();
          updateTimingInfo();
          if (state.lastResult && state.samples.length >= 6) {
            const refreshed = analyzeSession(
              state.samples,
              state.lastResult.durationSec,
              state.levelId,
              state.coachId,
              state.lastResult.transcript,
              state.lastResult.voiceStats
            );
            state.lastResult = refreshed;
            renderReport(refreshed);
          }
        });
        coachBox.appendChild(b);
      }
    }

    const drillBox = $("#vg-drill-grid");
    if (drillBox) {
      clear(drillBox);
      for (const id of Object.keys(DRILLS)) {
        const d = DRILLS[id];
        const card = el("button", `fcard ${state.drillId === id ? "vg-drill-active" : ""}`);
        card.type = "button";
        card.disabled = state.practicing;
        card.append(
          el("span", "fcard-name", d.name),
          el("span", "fcard-time", `${d.duration} seconds`),
          el("span", "metric-note", d.goal)
        );
        card.addEventListener("click", () => {
          state.drillId = id;
          renderSelectors();
          updateDrillBanner();
        });
        drillBox.appendChild(card);
      }
    }

    updateTimingInfo();
    updateDrillBanner();
  }

  function updateTimingInfo() {
    const f = PITCH_LEVELS[state.levelId];
    const c = COACH_LEVELS[state.coachId];
    const info = $("#vg-level-info");
    if (info) {
      const lights = f.green
        ? `Green ${fmtClock(f.green)} · Yellow ${fmtClock(f.yellow)} · Red ${fmtClock(f.red)} (+${GRACE_NOTE(f, c)})`
        : `Hard timer ${fmtClock(f.limit)}${c.grace ? ` (+${c.grace}s grace in ${c.name})` : " (no grace)"}`;
      info.textContent = `${f.blurb} Timing: ${lights}.`;
    }
    const timer = $("#vg-timer-readout");
    if (timer && !state.recording) {
      timer.textContent = `0:00 / ${fmtClock(f.limit)}`;
    }
  }

  function GRACE_NOTE(f, c) {
    return c.grace ? `${c.grace}s grace` : "strict cutoff";
  }

  function updateDrillBanner() {
    const d = DRILLS[state.drillId];
    if ($("#vg-active-drill-name")) $("#vg-active-drill-name").textContent = `${d.name} (${d.duration}s)`;
    if ($("#vg-active-drill-cue")) $("#vg-active-drill-cue").textContent = `${d.goal} Tip: ${d.cue}`;
    if ($("#vg-drill-timer") && !state.practicing) $("#vg-drill-timer").textContent = fmtClock(d.duration);
  }

  function updateLights(sec) {
    const f = PITCH_LEVELS[state.levelId];
    const lg = $("#vg-lamp-g");
    const ly = $("#vg-lamp-y");
    const lr = $("#vg-lamp-r");
    const stage = $("#vg-stage");
    let active = "none";
    if (f.red) {
      if (sec >= f.red) active = "red";
      else if (sec >= f.yellow) active = "yellow";
      else if (sec >= f.green) active = "green";
    } else if (sec >= f.limit) {
      active = "red";
    } else if (sec >= f.limit * 0.8) {
      active = "yellow";
    } else if (sec >= f.limit * 0.5) {
      active = "green";
    }
    if (lg) lg.classList.toggle("on", active === "green");
    if (ly) ly.classList.toggle("on", active === "yellow");
    if (lr) lr.classList.toggle("on", active === "red");
    if (stage) stage.dataset.light = active;
  }

  function setStatus(text, tone = "ready") {
    state.lastStatus = text;
    const node = $("#vg-live-status");
    if (node) {
      node.textContent = text;
      node.dataset.tone = tone;
    }
  }

  function updateNameTag() {
    const label = $("#vg-nametag-label");
    const dot = $("#vg-nametag-mic-dot");
    const userEl = $("#auth-user-name");
    const who = (userEl && userEl.textContent && userEl.textContent !== "Account") ? userEl.textContent.split(" ")[0] : "You";
    const init = $("#vg-avatar-initials");
    if (init) init.textContent = who.slice(0, 2).toUpperCase();
    if (label) {
      const micTxt = !state.stream ? "Mic Ready" : state.micEnabled ? "Mic Live" : "Muted";
      label.textContent = `${who} · ${micTxt}`;
    }
    if (dot) dot.classList.toggle("muted", Boolean(state.stream) && !state.micEnabled);
  }

  function applyVisualPrefs() {
    const vid = $("#vg-video-live");
    const stage = $("#vg-stage");
    const mirror = $("#vg-opt-mirror")?.checked !== false;
    const enhance = Boolean($("#vg-opt-enhance")?.checked);
    const blur = Boolean($("#vg-opt-blur")?.checked);
    if (vid) {
      vid.classList.toggle("is-mirrored", mirror);
      vid.classList.toggle("is-enhanced", enhance);
      vid.classList.toggle("is-softfocus", blur);
    }
    if (stage) stage.dataset.softblur = blur ? "on" : "off";
  }

  function buildVuBars() {
    const wrap = $("#vg-vu-bars");
    if (!wrap) return;
    clear(wrap);
    state.vuBars = [];
    for (let i = 0; i < VU_BAR_COUNT; i += 1) {
      const bar = el("span", "vg-vu-bar");
      wrap.appendChild(bar);
      state.vuBars.push(bar);
    }
  }

  /* ---------- Device Enumeration (Camera & Mic Pickers) ---------- */
  async function populateDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const camSel = $("#vg-cam-select");
      const micSel = $("#vg-mic-select");
      if (camSel) {
        const cur = state.camDeviceId || camSel.value;
        clear(camSel);
        camSel.appendChild(new Option("Default camera", ""));
        devices
          .filter((d) => d.kind === "videoinput")
          .forEach((d, i) => camSel.appendChild(new Option(d.label || `Camera ${i + 1}`, d.deviceId)));
        if (cur) camSel.value = cur;
      }
      if (micSel) {
        const cur = state.micDeviceId || micSel.value;
        clear(micSel);
        micSel.appendChild(new Option("Default microphone", ""));
        devices
          .filter((d) => d.kind === "audioinput")
          .forEach((d, i) => micSel.appendChild(new Option(d.label || `Microphone ${i + 1}`, d.deviceId)));
        if (cur) micSel.value = cur;
      }
    } catch {
      // non-fatal
    }
  }

  /* ---------- Real-Time Web Audio Engine (VU Meter, Waveform, dBFS) ---------- */
  function startAudioMonitor(stream) {
    stopAudioMonitor();
    const audioTracks = stream.getAudioTracks();
    if (!audioTracks.length) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      state.audioCtx = new AC();
      const src = state.audioCtx.createMediaStreamSource(new MediaStream(audioTracks));
      state.analyser = state.audioCtx.createAnalyser();
      state.analyser.fftSize = 512;
      state.analyser.smoothingTimeConstant = 0.72;
      src.connect(state.analyser);
      state.audioData = new Uint8Array(state.analyser.fftSize);
      state.freqData = new Uint8Array(state.analyser.frequencyBinCount);
    } catch {
      return;
    }

    const waveCanvas = $("#vg-waveform");
    const waveCtx = waveCanvas ? waveCanvas.getContext("2d") : null;

    const tick = () => {
      if (!state.analyser || !state.stream) return;
      state.analyser.getByteTimeDomainData(state.audioData);
      let sumSq = 0;
      let peak = 0;
      for (let i = 0; i < state.audioData.length; i += 1) {
        const v = (state.audioData[i] - 128) / 128;
        sumSq += v * v;
        if (Math.abs(v) > peak) peak = Math.abs(v);
      }
      const rms = state.micEnabled ? Math.sqrt(sumSq / state.audioData.length) : 0;
      const db = rms > 0.0005 ? Math.max(-60, Math.round(20 * Math.log10(rms))) : -60;
      state.liveDb = db;
      state.livePeak = peak;

      if (state.recording && state.micEnabled) {
        state.totalAudioFrames += 1;
        if (db > -40) state.speechActiveFrames += 1;
      }

      const dbEl = $("#vg-db-readout");
      if (dbEl) {
        dbEl.textContent = !state.micEnabled ? "MUTED" : db <= -58 ? "— dB" : `${db} dB`;
        dbEl.style.color = peak > 0.94 ? "#ff6b86" : db > -14 ? "#ffc857" : "var(--em)";
      }

      // Update 20-bar VU meter
      const level = clamp((db + 55) / 52, 0, 1);
      const lit = Math.round(level * state.vuBars.length);
      for (let i = 0; i < state.vuBars.length; i += 1) {
        const bar = state.vuBars[i];
        bar.className = "vg-vu-bar";
        if (i < lit && state.micEnabled) {
          if (i >= 16) bar.classList.add("on-r");
          else if (i >= 12) bar.classList.add("on-y");
          else bar.classList.add("on-g");
        }
      }

      // Draw crisp Zoom/Meet audio waveform
      if (waveCanvas && waveCtx) {
        const w = waveCanvas.clientWidth || 260;
        const h = 46;
        if (waveCanvas.width !== w || waveCanvas.height !== h) {
          waveCanvas.width = w;
          waveCanvas.height = h;
        }
        waveCtx.clearRect(0, 0, w, h);
        waveCtx.strokeStyle = "rgba(120,255,205,0.12)";
        waveCtx.beginPath();
        waveCtx.moveTo(0, h / 2);
        waveCtx.lineTo(w, h / 2);
        waveCtx.stroke();

        waveCtx.lineWidth = 2;
        waveCtx.strokeStyle = !state.micEnabled ? "#ff6b86" : peak > 0.92 ? "#ffc857" : "#33f3a4";
        waveCtx.beginPath();
        const slice = w / state.audioData.length;
        for (let i = 0; i < state.audioData.length; i += 1) {
          const v = state.micEnabled ? (state.audioData[i] - 128) / 128 : 0;
          const y = h / 2 + v * (h * 0.44);
          if (i === 0) waveCtx.moveTo(0, y);
          else waveCtx.lineTo(i * slice, y);
        }
        waveCtx.stroke();
      }

      state.audioRaf = requestAnimationFrame(tick);
    };
    state.audioRaf = requestAnimationFrame(tick);
  }

  function stopAudioMonitor() {
    if (state.audioRaf) {
      cancelAnimationFrame(state.audioRaf);
      state.audioRaf = null;
    }
    if (state.audioCtx) {
      state.audioCtx.close().catch(() => {});
      state.audioCtx = null;
    }
    state.analyser = null;
    state.vuBars.forEach((b) => (b.className = "vg-vu-bar"));
    if ($("#vg-db-readout")) $("#vg-db-readout").textContent = "— dB";
  }

  /* ---------- Camera & Mic Lifecycle ---------- */
  async function acquireMedia(forceRestart = false) {
    if (state.stream && !forceRestart) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("Camera/Mic API unavailable in this browser. Try Upload Video.", "error");
      return false;
    }
    const preset = QUALITY_PRESETS[state.qualityId] || QUALITY_PRESETS["720p30"];
    const videoConstraints = {
      width: { ideal: preset.w },
      height: { ideal: preset.h },
      frameRate: { ideal: preset.fps, max: preset.fps },
    };
    if (state.camDeviceId) videoConstraints.deviceId = { exact: state.camDeviceId };
    else videoConstraints.facingMode = "user";

    const audioConstraints = {
      echoCancellation: $("#vg-opt-aec")?.checked !== false,
      noiseSuppression: $("#vg-opt-ns")?.checked !== false,
      autoGainControl: $("#vg-opt-agc")?.checked !== false,
    };
    if (state.micDeviceId) audioConstraints.deviceId = { exact: state.micDeviceId };

    if (forceRestart && state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: audioConstraints });
    } catch (firstErr) {
      // Graceful fallback if requested 1080p/60fps is unsupported by webcam
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } catch (err) {
        const name = err?.name || firstErr?.name || "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setStatus("Camera/Mic blocked — allow permissions in browser settings or upload video.", "error");
        } else if (name === "NotFoundError") {
          setStatus("No camera/mic found on this device. Use Upload Video below.", "error");
        } else {
          setStatus(`Media error: ${err?.message || name}. Try Upload Video.`, "error");
        }
        return false;
      }
    }

    state.stream = stream;
    state.camEnabled = true;
    state.micEnabled = true;

    const vid = $("#vg-video-live");
    if (vid) {
      vid.srcObject = stream;
      vid.muted = true;
      await vid.play().catch(() => {});
    }

    const vTrack = stream.getVideoTracks()[0];
    const s = vTrack?.getSettings ? vTrack.getSettings() : {};
    const qBadge = $("#vg-quality-badge");
    if (qBadge) {
      qBadge.textContent = s.width && s.height
        ? `${s.height >= 1080 ? "FHD " : s.height >= 720 ? "HD " : ""}${s.height}p · ${Math.round(s.frameRate || preset.fps)}fps`
        : preset.label;
    }

    if ($("#vg-cam-off-card")) $("#vg-cam-off-card").hidden = true;
    if ($("#vg-camera-btn")) {
      $("#vg-camera-btn").setAttribute("aria-pressed", "true");
      $("#vg-camera-btn").className = "vg-dock-btn is-on";
    }
    if ($("#vg-camera-btn-label")) $("#vg-camera-btn-label").textContent = "Cam On";
    syncMicButton();
    applyVisualPrefs();
    updateNameTag();
    await populateDevices();
    startAudioMonitor(stream);
    startOverlayLoop();
    setStatus("Studio Ready — Align eyes on guide line", "ready");
    if ($("#vg-health-badge")) {
      $("#vg-health-badge").textContent = "Live Preview";
      $("#vg-health-badge").className = "badge good";
    }
    return true;
  }

  function syncMicButton() {
    const btn = $("#vg-mic-toggle-btn");
    const lbl = $("#vg-mic-toggle-label");
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(state.micEnabled));
    btn.className = state.micEnabled ? "vg-dock-btn is-on" : "vg-dock-btn is-danger";
    if (lbl) lbl.textContent = state.micEnabled ? "Mic On" : "Muted";
    updateNameTag();
  }

  async function toggleCameraTrack() {
    if (!state.stream) {
      await acquireMedia(false);
      return;
    }
    state.camEnabled = !state.camEnabled;
    state.stream.getVideoTracks().forEach((t) => (t.enabled = state.camEnabled));
    if ($("#vg-cam-off-card")) $("#vg-cam-off-card").hidden = state.camEnabled;
    const btn = $("#vg-camera-btn");
    if (btn) {
      btn.setAttribute("aria-pressed", String(state.camEnabled));
      btn.className = state.camEnabled ? "vg-dock-btn is-on" : "vg-dock-btn is-danger";
    }
    if ($("#vg-camera-btn-label")) $("#vg-camera-btn-label").textContent = state.camEnabled ? "Cam On" : "Cam Off";
  }

  async function toggleMicTrack() {
    if (!state.stream) {
      await acquireMedia(false);
      return;
    }
    state.micEnabled = !state.micEnabled;
    state.stream.getAudioTracks().forEach((t) => (t.enabled = state.micEnabled));
    syncMicButton();
  }

  async function applyAudioConstraints() {
    if (!state.stream) return;
    const track = state.stream.getAudioTracks()[0];
    if (!track || !track.applyConstraints) return;
    try {
      await track.applyConstraints({
        echoCancellation: $("#vg-opt-aec")?.checked !== false,
        noiseSuppression: $("#vg-opt-ns")?.checked !== false,
        autoGainControl: $("#vg-opt-agc")?.checked !== false,
      });
    } catch {
      // ignore unsupported constraints
    }
  }

  function stopCamera() {
    stopAnalysisTimers();
    stopSpeechRecognition();
    stopAudioMonitor();
    if (state.overlayRaf) {
      cancelAnimationFrame(state.overlayRaf);
      state.overlayRaf = null;
    }
    if (state.recorder && state.recorder.state !== "inactive") {
      try {
        state.recorder.stop();
      } catch {
        // ignore
      }
    }
    if (state.stream) {
      state.stream.getTracks().forEach((t) => t.stop());
      state.stream = null;
    }
    const vid = $("#vg-video-live");
    if (vid) vid.srcObject = null;
    if ($("#vg-cam-off-card")) $("#vg-cam-off-card").hidden = false;
    if ($("#vg-camera-btn-label")) $("#vg-camera-btn-label").textContent = "Start Cam";
    if ($("#vg-camera-btn")) $("#vg-camera-btn").setAttribute("aria-pressed", "false");
    if ($("#vg-rec-badge")) $("#vg-rec-badge").hidden = true;
    if ($("#vg-captions-wrap")) $("#vg-captions-wrap").hidden = true;
    if ($("#vg-stage")) $("#vg-stage").dataset.light = "none";
    if ($("#vg-health-badge")) {
      $("#vg-health-badge").textContent = "Standby";
      $("#vg-health-badge").className = "badge good";
    }
    state.prevFrame = null;
    state.recording = false;
    state.practicing = false;
    state.camEnabled = false;
    updateNameTag();
    updateControlButtons();
  }

  function stopAnalysisTimers() {
    if (state.sampleTimer) {
      clearInterval(state.sampleTimer);
      state.sampleTimer = null;
    }
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function updateControlButtons() {
    const busy = state.recording || state.practicing;
    if ($("#vg-start-btn")) $("#vg-start-btn").disabled = busy;
    if ($("#vg-stop-btn")) $("#vg-stop-btn").disabled = !state.recording;
    if ($("#vg-drill-start-btn")) $("#vg-drill-start-btn").disabled = busy;
    if ($("#vg-drill-stop-btn")) $("#vg-drill-stop-btn").disabled = !state.practicing;
    if ($("#vg-upload-input")) $("#vg-upload-input").disabled = busy;
    if ($("#vg-rec-badge")) $("#vg-rec-badge").hidden = !state.recording;
  }

  /* ---------- Live Speech Recognition (Zoom/Meet CC Captions + Voice DNA) ---------- */
  function startSpeechRecognition() {
    stopSpeechRecognition();
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      if ($("#vg-caption-text")) $("#vg-caption-text").textContent = "Live captions unavailable in this browser (video & audio still recorded).";
      if ($("#vg-captions-wrap")) $("#vg-captions-wrap").hidden = !state.ccEnabled;
      return;
    }
    state.finalTranscript = "";
    state.interimTranscript = "";
    state.fillerEvents = [];
    state.lastFillerSeenCount = 0;

    const rec = new SR();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = $("#vg-lang-select")?.value || "en-US";

    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const chunk = e.results[i][0]?.transcript || "";
        if (e.results[i].isFinal) {
          state.finalTranscript = `${state.finalTranscript} ${chunk}`.trim();
        } else {
          interim += chunk;
        }
      }
      state.interimTranscript = interim.trim();
      const combined = `${state.finalTranscript} ${state.interimTranscript}`.trim();

      // Track newly detected fillers with exact timestamp for video seek
      const fillers = findFillers(combined);
      if (fillers.length > state.lastFillerSeenCount) {
        const elapsed = (performance.now() - state.startedAt) / 1000;
        for (let k = state.lastFillerSeenCount; k < fillers.length; k += 1) {
          state.fillerEvents.push({ word: fillers[k].word, t: Number(elapsed.toFixed(2)) });
        }
        state.lastFillerSeenCount = fillers.length;
      }

      if ($("#vg-captions-wrap") && state.ccEnabled) {
        $("#vg-captions-wrap").hidden = false;
        const tail = combined.length > 130 ? `…${combined.slice(-128)}` : combined;
        if ($("#vg-caption-text")) $("#vg-caption-text").textContent = tail || "Listening…";
      }

      // Live WPM & Filler counters
      if (state.recording) {
        const elapsed = Math.max(2, (performance.now() - state.startedAt) / 1000);
        const wc = wordCount(combined);
        const wpm = Math.round((wc / elapsed) * 60);
        if ($("#vg-live-wpm")) $("#vg-live-wpm").textContent = wc >= 2 ? `${wpm}` : "—";
        if ($("#vg-live-fillers")) $("#vg-live-fillers").textContent = String(fillers.length);
      }
    };

    rec.onerror = () => {
      // ignore transient no-speech / aborted errors while recording
    };

    rec.onend = () => {
      if (state.recording && state.recognition === rec) {
        try {
          rec.start();
        } catch {
          // ignore restart race
        }
      }
    };

    state.recognition = rec;
    try {
      rec.start();
      if ($("#vg-captions-wrap") && state.ccEnabled) {
        $("#vg-captions-wrap").hidden = false;
        if ($("#vg-caption-text")) $("#vg-caption-text").textContent = "Live captions active — start speaking…";
      }
    } catch {
      state.recognition = null;
    }
  }

  function stopSpeechRecognition() {
    if (!state.recognition) return;
    const rec = state.recognition;
    state.recognition = null;
    try {
      rec.onend = null;
      rec.stop();
    } catch {
      // ignore
    }
  }

  /* ---------- Advanced Kinematic Motion & Gesture Capture (5 Hz Multi-Zone CV) ---------- */
  function extractFrameFeatures(videoEl, tSec) {
    if (!videoEl || videoEl.readyState < 2 || !analysisCtx) return null;
    analysisCtx.drawImage(videoEl, 0, 0, ANALYSIS_W, ANALYSIS_H);
    const img = analysisCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H);
    const data = img.data;
    const prev = state.prevFrame;

    const luma = new Float32Array(ANALYSIS_W * ANALYSIS_H);
    let sumL = 0;
    let sumL2 = 0;
    for (let i = 0, p = 0; i < luma.length; i += 1, p += 4) {
      const y = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      luma[i] = y;
      sumL += y;
      sumL2 += y * y;
    }
    const brightness = sumL / luma.length;
    const contrast = Math.sqrt(Math.max(0, sumL2 / luma.length - brightness * brightness));

    let upperDiff = 0, upperCount = 0;
    let leftDiff = 0, leftCount = 0;
    let rightDiff = 0, rightCount = 0;
    let lsY = 0, lsW = 0, rsY = 0, rsW = 0;
    let wSum = 0, wx = 0, wy = 0;
    const hotspots = [];

    for (let y = 0; y < ANALYSIS_H; y += 3) {
      const yn = y / ANALYSIS_H;
      for (let x = 0; x < ANALYSIS_W; x += 3) {
        const idx = y * ANALYSIS_W + x;
        const xn = x / ANALYSIS_W;
        const diff = prev ? Math.abs(luma[idx] - prev[idx]) / 255 : 0;

        if (prev && diff > 0.11 && hotspots.length < 28) {
          hotspots.push({ x: xn, y: yn, i: diff });
        }

        // Foreground upper-body centroid
        if (yn < 0.72) {
          const fgWeight = prev && diff > 0.04 ? diff * 4 : 0;
          const baseW = Math.abs(luma[idx] - brightness) > 18 ? 0.12 : 0;
          const wt = fgWeight + baseW;
          if (wt > 0) {
            wSum += wt;
            wx += xn * wt;
            wy += yn * wt;
          }
        }

        // Head & eye-line zone
        if (yn >= 0.04 && yn <= 0.42 && xn >= 0.28 && xn <= 0.72) {
          upperDiff += diff;
          upperCount += 1;
        }
        // Left & right shoulder balance strips
        if (yn >= 0.30 && yn <= 0.62) {
          const edgeW = Math.abs(luma[idx] - brightness) > 16 ? 1 + diff * 3 : 0;
          if (xn >= 0.18 && xn <= 0.44 && edgeW > 0) {
            lsY += yn * edgeW;
            lsW += edgeW;
          } else if (xn >= 0.56 && xn <= 0.82 && edgeW > 0) {
            rsY += yn * edgeW;
            rsW += edgeW;
          }
        }
        // Left / right hand gesture arc zones
        if (yn >= 0.36 && yn <= 0.96 && xn >= 0.02 && xn < 0.47) {
          leftDiff += diff;
          leftCount += 1;
        }
        if (yn >= 0.36 && yn <= 0.96 && xn > 0.53 && xn <= 0.98) {
          rightDiff += diff;
          rightCount += 1;
        }
      }
    }

    state.prevFrame = luma;
    state.hotspots = hotspots;

    const upperMotion = upperCount ? upperDiff / upperCount : 0;
    const leftMotion = leftCount ? leftDiff / leftCount : 0;
    const rightMotion = rightCount ? rightDiff / rightCount : 0;
    const cx = wSum > 0.5 ? wx / wSum : state.liveMetrics.cx;
    const cy = wSum > 0.5 ? wy / wSum : state.liveMetrics.cy;
    const totalMotion = leftMotion + rightMotion + upperMotion;
    const jerk = Math.abs(totalMotion - state.prevMotion);
    state.prevMotion = totalMotion;

    const lsAvg = lsW > 4 ? lsY / lsW : 0.46;
    const rsAvg = rsW > 4 ? rsY / rsW : 0.46;
    const tiltDeg = clamp(Math.atan2(rsAvg - lsAvg, 0.36) * (180 / Math.PI) * 0.45, -18, 18);

    state.liveMetrics = {
      upper: upperMotion,
      left: leftMotion,
      right: rightMotion,
      brightness,
      contrast,
      tiltDeg,
      jerk,
      cx,
      cy,
    };

    if (!state.baseline && state.samples.length >= 5) {
      const init = state.samples;
      state.baseline = {
        cx: init.reduce((a, s) => a + s.cx, 0) / init.length,
        cy: init.reduce((a, s) => a + s.cy, 0) / init.length,
      };
    }

    const base = state.baseline || { cx: 0.5, cy: 0.42 };
    const c = COACH_LEVELS[state.coachId];
    const handSum = leftMotion + rightMotion;
    const asym = handSum > 0.03 ? Math.abs(leftMotion - rightMotion) / handSum : 0;
    const micClip = state.recording && state.micEnabled && state.livePeak > 0.94;
    let flag = "ok";
    let label = "Centered · Balanced";

    if (brightness < c.lowLight) {
      flag = "lighting";
      label = "Low Light — Boost Lighting";
    } else if (micClip) {
      flag = "mic-clipping";
      label = "Mic Clipping — Move Back";
    } else if (cy - base.cy > c.postureDrop) {
      flag = "posture-drop";
      label = "Posture Drop — Sit/Stand Tall";
    } else if (Math.abs(tiltDeg) > c.tiltDeg) {
      flag = "shoulder-tilt";
      label = `Shoulder Tilt (${Math.round(Math.abs(tiltDeg))}°)`;
    } else if (Math.abs(cx - base.cx) > c.sway) {
      flag = "sway";
      label = "Off-Center Sway";
    } else if (handSum > c.spike) {
      flag = "fidget";
      label = "Rapid Gesture Spike";
    } else if (upperMotion > c.spike * 0.62) {
      flag = "head-jitter";
      label = "Restless Head Motion";
    } else if (handSum > 0.045 && asym > c.asym) {
      flag = "asymmetry";
      label = "One-Sided Gesture";
    } else if (handSum < 0.008 && upperMotion < 0.006) {
      flag = "still";
      label = "Very Still";
    }

    if (state.recording || state.practicing) {
      setStatus(label, flag === "ok" || flag === "still" ? "ready" : "warn");
    }

    // Update live telemetry tiles
    if ($("#vg-live-tilt")) $("#vg-live-tilt").textContent = `${tiltDeg >= 0 ? "+" : ""}${tiltDeg.toFixed(1)}°`;
    if ($("#vg-live-balance")) {
      const balPct = handSum > 0.025 ? Math.round((1 - asym) * 100) : 100;
      $("#vg-live-balance").textContent = `${balPct}%`;
    }
    if ($("#vg-live-light")) {
      const lPct = Math.round(clamp((brightness / 180) * 100, 5, 100));
      $("#vg-live-light").textContent = `${lPct}%`;
    }
    if ($("#vg-live-voicepct") && state.totalAudioFrames > 0) {
      $("#vg-live-voicepct").textContent = `${Math.round((state.speechActiveFrames / state.totalAudioFrames) * 100)}%`;
    }

    return {
      t: Number(tSec.toFixed(2)),
      upperMotion,
      leftMotion,
      rightMotion,
      tiltDeg,
      jerk,
      cx,
      cy,
      brightness,
      contrast,
      db: state.liveDb,
      peak: state.livePeak,
      flag,
    };
  }

  /* ---------- Zoom/Meet Live Motion Overlay Loop ---------- */
  function startOverlayLoop() {
    const canvas = $("#vg-overlay");
    const video = $("#vg-video-live");
    if (!canvas || !video) return;
    const ctx = canvas.getContext("2d");

    const draw = () => {
      const w = canvas.clientWidth || 640;
      const h = canvas.clientHeight || 360;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.clearRect(0, 0, w, h);

      if (state.camEnabled) {
        // Rule-of-thirds photography grid (Zoom/Studio pro framing)
        if ($("#vg-show-grid")?.checked) {
          ctx.strokeStyle = "rgba(67,217,255,0.28)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(w / 3, 0); ctx.lineTo(w / 3, h);
          ctx.moveTo((w * 2) / 3, 0); ctx.lineTo((w * 2) / 3, h);
          ctx.moveTo(0, h / 3); ctx.lineTo(w, h / 3);
          ctx.moveTo(0, (h * 2) / 3); ctx.lineTo(w, (h * 2) / 3);
          ctx.stroke();
        }

        if ($("#vg-show-overlay")?.checked !== false) {
          const m = state.liveMetrics;
          const ok = state.lastStatus.startsWith("Centered") || state.lastStatus.startsWith("Studio");
          const col = ok ? "rgba(51,243,164,0.78)" : "rgba(255,200,87,0.88)";

          // Crisp corner framing brackets instead of heavy dashed rectangle
          const bx = w * 0.27, by = h * 0.1, bw = w * 0.46, bh = h * 0.8;
          const len = Math.min(28, bw * 0.12);
          ctx.strokeStyle = col;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(bx, by + len); ctx.lineTo(bx, by); ctx.lineTo(bx + len, by);
          ctx.moveTo(bx + bw - len, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + len);
          ctx.moveTo(bx, by + bh - len); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + len, by + bh);
          ctx.moveTo(bx + bw - len, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - len);
          ctx.stroke();

          // Eye-level horizontal guide
          ctx.strokeStyle = "rgba(67,217,255,0.48)";
          ctx.lineWidth = 1.2;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.moveTo(w * 0.24, h * 0.31);
          ctx.lineTo(w * 0.76, h * 0.31);
          ctx.stroke();
          ctx.setLineDash([]);

          // Live shoulder balance line reflecting tiltDeg
          const dy = Math.tan((m.tiltDeg * Math.PI) / 180) * (w * 0.14);
          ctx.strokeStyle = Math.abs(m.tiltDeg) > COACH_LEVELS[state.coachId].tiltDeg ? "rgba(255,107,134,0.78)" : "rgba(51,243,164,0.48)";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(w * 0.34, h * 0.52 - dy);
          ctx.lineTo(w * 0.66, h * 0.52 + dy);
          ctx.stroke();

          // Motion capture hotspot dots (mirror x when mirrored)
          const mirrored = $("#vg-opt-mirror")?.checked !== false;
          for (const hp of state.hotspots) {
            const px = (mirrored ? 1 - hp.x : hp.x) * w;
            const py = hp.y * h;
            ctx.fillStyle = `rgba(67,217,255,${clamp(hp.i * 1.4, 0.15, 0.55)})`;
            ctx.beginPath();
            ctx.arc(px, py, clamp(hp.i * 18, 2.5, 6), 0, Math.PI * 2);
            ctx.fill();
          }

          // Live Left / Right gesture energy bars
          const leftH = clamp(m.left * 560, 6, h * 0.52);
          const rightH = clamp(m.right * 560, 6, h * 0.52);
          ctx.fillStyle = "rgba(51,243,164,0.8)";
          ctx.fillRect(14, h - 42 - leftH, 8, leftH);
          ctx.fillRect(w - 22, h - 42 - rightH, 8, rightH);
          ctx.fillStyle = "rgba(232,244,240,0.82)";
          ctx.font = "600 10px ui-monospace, monospace";
          ctx.fillText("L", 15, h - 29);
          ctx.fillText("R", w - 21, h - 29);

          // Tracked centroid reticle
          const cx = (mirrored ? 1 - m.cx : m.cx) * w;
          const cy = m.cy * h;
          ctx.strokeStyle = col;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(cx, cy, 8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (state.stream) {
        state.overlayRaf = requestAnimationFrame(draw);
      }
    };
    state.overlayRaf = requestAnimationFrame(draw);
  }

  /* ---------- Start / Stop Full Pitch Recording ---------- */
  async function startPitchRecording() {
    const ok = await acquireMedia(false);
    if (!ok) return;

    state.samples = [];
    state.baseline = null;
    state.prevFrame = null;
    state.prevMotion = 0;
    state.hotspots = [];
    state.chunks = [];
    state.speechActiveFrames = 0;
    state.totalAudioFrames = 0;
    if (state.videoBlobUrl) {
      URL.revokeObjectURL(state.videoBlobUrl);
      state.videoBlobUrl = null;
    }

    const mimeCandidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4",
    ];
    let mimeType = "";
    if (window.MediaRecorder) {
      mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
      try {
        state.recorder = mimeType
          ? new MediaRecorder(state.stream, { mimeType, videoBitsPerSecond: 2_500_000 })
          : new MediaRecorder(state.stream);
        state.recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) state.chunks.push(e.data);
        };
        state.recorder.onstop = () => {
          if (state.chunks.length) {
            const blob = new Blob(state.chunks, { type: mimeType || "video/webm" });
            state.videoBlobUrl = URL.createObjectURL(blob);
            const playback = $("#vg-playback");
            if (playback) {
              playback.src = state.videoBlobUrl;
              playback.hidden = false;
            }
            const dl = $("#vg-download-btn");
            if (dl) {
              dl.href = state.videoBlobUrl;
              dl.download = `aevlys-studio-${state.levelId}-${Date.now()}.webm`;
              dl.hidden = false;
            }
          }
        };
        state.recorder.start(400);
      } catch {
        state.recorder = null;
      }
    }

    state.recording = true;
    state.startedAt = performance.now();
    renderSelectors();
    updateControlButtons();
    if ($("#vg-report-panel")) $("#vg-report-panel").hidden = true;
    if ($("#vg-live-wpm")) $("#vg-live-wpm").textContent = "—";
    if ($("#vg-live-fillers")) $("#vg-live-fillers").textContent = "0";
    if ($("#vg-health-badge")) {
      $("#vg-health-badge").textContent = "Recording";
      $("#vg-health-badge").className = "badge low";
    }

    startSpeechRecognition();
    setStatus("Recording pitch — motion & voice tracking live", "ready");

    const f = PITCH_LEVELS[state.levelId];
    const c = COACH_LEVELS[state.coachId];
    const hardCap = f.limit + c.grace;
    const vid = $("#vg-video-live");

    state.sampleTimer = setInterval(() => {
      const elapsed = (performance.now() - state.startedAt) / 1000;
      const sample = extractFrameFeatures(vid, elapsed);
      if (sample) state.samples.push(sample);
    }, SAMPLE_MS);

    state.timerId = setInterval(() => {
      const elapsed = (performance.now() - state.startedAt) / 1000;
      if ($("#vg-timer-readout")) {
        $("#vg-timer-readout").textContent = `${fmtClock(elapsed)} / ${fmtClock(f.limit)}`;
      }
      updateLights(elapsed);
      if (elapsed >= hardCap) {
        stopPitchRecording();
      }
    }, 150);
  }

  function stopPitchRecording() {
    if (!state.recording) return;
    const durationSec = Math.max(1, (performance.now() - state.startedAt) / 1000);
    state.recording = false;
    stopAnalysisTimers();
    stopSpeechRecognition();
    if (state.recorder && state.recorder.state !== "inactive") {
      try {
        state.recorder.stop();
      } catch {
        // ignore
      }
    }
    if ($("#vg-captions-wrap")) $("#vg-captions-wrap").hidden = true;
    if ($("#vg-health-badge")) {
      $("#vg-health-badge").textContent = "Analyzed";
      $("#vg-health-badge").className = "badge good";
    }
    updateControlButtons();
    renderSelectors();

    const transcript = `${state.finalTranscript} ${state.interimTranscript}`.trim();
    const activeDbs = state.samples.map((s) => s.db).filter((d) => typeof d === "number" && d > -55);
    const avgDb = activeDbs.length ? Math.round(activeDbs.reduce((a, b) => a + b, 0) / activeDbs.length) : null;
    const clipCount = state.samples.filter((s) => s.peak > 0.94).length;
    const voiceActivePct = state.totalAudioFrames > 0
      ? Math.round((state.speechActiveFrames / state.totalAudioFrames) * 100)
      : null;

    const voiceStats = {
      avgDb,
      clipCount,
      voiceActivePct,
      fillerEvents: state.fillerEvents.slice(),
    };

    const result = analyzeSession(state.samples, durationSec, state.levelId, state.coachId, transcript, voiceStats);
    state.lastResult = result;
    renderReport(result);

    pushHistory({
      when: new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      levelName: PITCH_LEVELS[state.levelId].name,
      coachName: COACH_LEVELS[state.coachId].name,
      score: result.score,
      efficiency: result.efficiency,
      wpm: result.voice.wpm || 0,
      durationSec: Math.round(durationSec),
      flawCount: result.flaws.length,
    });
    renderHistory();
    setStatus("Analysis ready — review video & voice breakdown below", "ready");
  }

  /* ---------- Upload Video Fallback (100% Local Processing) ---------- */
  function handleUploadedVideo(file) {
    if (!file) return;
    if (state.videoBlobUrl) URL.revokeObjectURL(state.videoBlobUrl);
    state.videoBlobUrl = URL.createObjectURL(file);

    const hiddenVid = document.createElement("video");
    hiddenVid.src = state.videoBlobUrl;
    hiddenVid.muted = true;
    hiddenVid.playsInline = true;

    const playback = $("#vg-playback");
    if (playback) {
      playback.src = state.videoBlobUrl;
      playback.hidden = false;
    }

    setStatus("Analyzing uploaded video locally (zero upload)…", "warn");
    state.samples = [];
    state.baseline = null;
    state.prevFrame = null;
    state.prevMotion = 0;

    hiddenVid.addEventListener("loadedmetadata", async () => {
      const duration = Math.min(Math.max(1, hiddenVid.duration || 1), 600);
      const step = Math.max(0.45, duration / 110);
      for (let t = 0; t <= duration; t += step) {
        hiddenVid.currentTime = t;
        await new Promise((res) => {
          hiddenVid.addEventListener("seeked", res, { once: true });
          setTimeout(res, 220);
        });
        const s = extractFrameFeatures(hiddenVid, t);
        if (s) state.samples.push(s);
      }
      const result = analyzeSession(state.samples, duration, state.levelId, state.coachId, "", {
        avgDb: null,
        clipCount: 0,
        voiceActivePct: null,
        fillerEvents: [],
      });
      state.lastResult = result;
      renderReport(result);
      pushHistory({
        when: new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        levelName: `${PITCH_LEVELS[state.levelId].name} (Upload)`,
        coachName: COACH_LEVELS[state.coachId].name,
        score: result.score,
        efficiency: result.efficiency,
        wpm: 0,
        durationSec: Math.round(duration),
        flawCount: result.flaws.length,
      });
      renderHistory();
      setStatus("Uploaded video analyzed locally.", "ready");
    });
  }

  /* ---------- Separate Gesture Practice Drills ---------- */
  async function startDrillPractice() {
    const ok = await acquireMedia(false);
    if (!ok) return;
    const drill = DRILLS[state.drillId];
    state.samples = [];
    state.baseline = null;
    state.prevFrame = null;
    state.prevMotion = 0;
    state.practicing = true;
    state.startedAt = performance.now();
    updateControlButtons();
    renderSelectors();
    if ($("#vg-drill-result")) $("#vg-drill-result").hidden = true;
    setStatus(`Drill live: ${drill.name}`, "ready");

    const vid = $("#vg-video-live");
    state.sampleTimer = setInterval(() => {
      const elapsed = (performance.now() - state.startedAt) / 1000;
      const sample = extractFrameFeatures(vid, elapsed);
      if (sample) state.samples.push(sample);
    }, SAMPLE_MS);

    state.timerId = setInterval(() => {
      const elapsed = (performance.now() - state.startedAt) / 1000;
      const rem = Math.max(0, drill.duration - elapsed);
      if ($("#vg-drill-timer")) $("#vg-drill-timer").textContent = fmtClock(rem);
      if (elapsed >= drill.duration) {
        stopDrillPractice();
      }
    }, 150);
  }

  function stopDrillPractice() {
    if (!state.practicing) return;
    const drill = DRILLS[state.drillId];
    const dur = Math.max(1, (performance.now() - state.startedAt) / 1000);
    state.practicing = false;
    stopAnalysisTimers();
    updateControlButtons();
    renderSelectors();

    const samples = state.samples;
    const total = samples.length || 1;
    const goodFrames = samples.filter((s) => s.flag === "ok").length;
    const calmFrames = samples.filter((s) => s.flag === "ok" || s.flag === "still").length;
    const postureFlaws = samples.filter((s) => s.flag === "posture-drop" || s.flag === "shoulder-tilt").length;
    const asymFlaws = samples.filter((s) => s.flag === "asymmetry").length;
    const fidgetFlaws = samples.filter((s) => s.flag === "fidget" || s.flag === "head-jitter").length;

    let drillScore = 60;
    let feedback = "";
    if (drill.check === "posture") {
      drillScore = Math.round(clamp(100 - (postureFlaws / total) * 140, 25, 100));
      feedback = drillScore >= 80 ? "Strong upright posture and level shoulders across the opener!" : "Lift your lens to eye level, square both shoulders, and reset your spine.";
    } else if (drill.check === "symmetry") {
      drillScore = Math.round(clamp(100 - (asymFlaws / total) * 130, 25, 100));
      feedback = drillScore >= 80 ? "Well-balanced two-hand framing!" : "Bring your quieter hand up so both arms share emphasis evenly.";
    } else if (drill.check === "calm") {
      drillScore = Math.round(clamp((calmFrames / total) * 100 - (fidgetFlaws / total) * 45, 25, 100));
      feedback = drillScore >= 80 ? "Composed stillness — executive-level pause!" : "Slow down arm motion and let your shoulders rest still on bold claims.";
    } else {
      drillScore = Math.round(clamp((goodFrames / total) * 105 + 15, 25, 100));
      feedback = drillScore >= 80 ? "Centered, confident close hold!" : "Keep your face centered inside the framing brackets until 2 seconds after finishing.";
    }

    const box = $("#vg-drill-result");
    if (box) {
      box.hidden = false;
      $("#vg-drill-score").textContent = `${drillScore}/100`;
      $("#vg-drill-verdict").textContent = drillScore >= 80 ? "Passed" : "Needs another rep";
      $("#vg-drill-verdict").className = `badge ${drillScore >= 80 ? "good" : "mid"}`;
      $("#vg-drill-feedback").textContent = `${feedback} (${Math.round(dur)}s analyzed locally.)`;
    }
    setStatus(`Drill finished — ${drillScore}/100`, "ready");
  }

  /* ---------- Full Combined Video + Voice DNA Analysis ---------- */
  function groupRuns(samples, predicate, minCount) {
    const runs = [];
    let cur = null;
    for (const s of samples) {
      if (predicate(s)) {
        if (!cur) cur = { start: s.t, end: s.t, count: 1 };
        else {
          cur.end = s.t;
          cur.count += 1;
        }
      } else if (cur) {
        if (cur.count >= minCount) runs.push(cur);
        cur = null;
      }
    }
    if (cur && cur.count >= minCount) runs.push(cur);
    return runs;
  }

  function analyzeSession(samples, durationSec, levelId, coachId, transcript, voiceStats) {
    const f = PITCH_LEVELS[levelId];
    const c = COACH_LEVELS[coachId];
    const n = Math.max(1, samples.length);
    const flaws = [];
    const worked = [];

    const addFlaw = (key, sev, tStart, tEnd, detail) => {
      const meta = FIX_MAP[key];
      flaws.push({
        key,
        drillId: meta.drillId,
        severity: sev,
        title: meta.title,
        tStart,
        tEnd,
        detail,
        why: meta.why,
        fix: meta.fix,
      });
    };

    // Motion / Posture moment flaws
    for (const r of groupRuns(samples, (s) => s.flag === "posture-drop", 4).slice(0, 4)) {
      const dur = r.end - r.start;
      addFlaw("posture-drop", dur >= 4 ? "red" : "watch", r.start, r.end, `Head/shoulder posture dropped for ${dur.toFixed(1)}s (${fmtClock(r.start)}–${fmtClock(r.end)}).`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "shoulder-tilt", 5).slice(0, 3)) {
      addFlaw("shoulder-tilt", "watch", r.start, r.end, `Uneven shoulder alignment around ${fmtClock(r.start)}–${fmtClock(r.end)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "sway", 4).slice(0, 3)) {
      addFlaw("sway", "watch", r.start, r.end, `Torso drifted off-center from ${fmtClock(r.start)} to ${fmtClock(r.end)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "fidget", 3).slice(0, 4)) {
      const dur = r.end - r.start;
      addFlaw("fidget", dur >= 2.2 ? "red" : "watch", r.start, r.end, `Rapid gesture/fidget spike around ${fmtClock(r.start)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "head-jitter", 4).slice(0, 2)) {
      addFlaw("head-jitter", "watch", r.start, r.end, `Restless head bobbing from ${fmtClock(r.start)} to ${fmtClock(r.end)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "asymmetry", 5).slice(0, 3)) {
      addFlaw("asymmetry", "watch", r.start, r.end, `One hand dominated gesturing from ${fmtClock(r.start)} to ${fmtClock(r.end)}.`);
    }
    const minFreeze = Math.max(6, Math.round(c.freezeSec * 5));
    for (const r of groupRuns(samples, (s) => s.flag === "still", minFreeze).slice(0, 3)) {
      const dur = r.end - r.start;
      addFlaw("freeze", dur >= c.freezeSec + 3 ? "red" : "watch", r.start, r.end, `Minimal movement for ${dur.toFixed(1)}s (${fmtClock(r.start)}–${fmtClock(r.end)}).`);
    }
    const lightRuns = groupRuns(samples, (s) => s.flag === "lighting", 5);
    if (lightRuns.length) {
      addFlaw("lighting", "watch", lightRuns[0].start, lightRuns[0].end, `Low lighting reduced facial clarity starting at ${fmtClock(lightRuns[0].start)}.`);
    }

    // Audio / Voice DNA flaws
    const vs = voiceStats || { avgDb: null, clipCount: 0, voiceActivePct: null, fillerEvents: [] };
    if (vs.clipCount >= 2) {
      const firstClip = samples.find((s) => s.peak > 0.94);
      addFlaw("mic-clipping", "red", firstClip ? firstClip.t : 0, firstClip ? firstClip.t : 0, `Microphone peaked/clipped ${vs.clipCount} times during your pitch.`);
    } else if (vs.avgDb !== null && vs.avgDb < -38) {
      addFlaw("mic-quiet", "watch", 0, durationSec, `Average mic level was low (${vs.avgDb} dB).`);
    }

    const words = wordCount(transcript);
    const wpm = words >= 3 ? Math.round((words / Math.max(1, durationSec)) * 60) : 0;
    const fillers = findFillers(transcript);
    const power = countPowerWords(transcript);
    const hedges = countHedges(transcript);
    const fillerRate = words > 0 ? (fillers.length / words) * 100 : 0;

    if (fillers.length >= 3 || (words >= 20 && fillerRate >= 4)) {
      const firstFe = vs.fillerEvents?.[0];
      addFlaw("fillers", fillerRate >= 7 ? "red" : "watch", firstFe ? firstFe.t : 0, firstFe ? firstFe.t : 0, `Detected ${fillers.length} filler word(s) (${fillerRate.toFixed(1)} per 100 words).`);
    }
    if (wpm > 185) {
      addFlaw("pace-fast", wpm > 205 ? "red" : "watch", 0, durationSec, `Speaking pace averaged ${wpm} WPM (above ideal 130–165 WPM).`);
    } else if (wpm > 0 && wpm < 105 && words >= 10) {
      addFlaw("pace-slow", "watch", 0, durationSec, `Speaking pace averaged ${wpm} WPM (below ideal 125–160 WPM).`);
    }

    // Timing & efficiency check against same 3 Voice DNA pitch levels
    const minWindow = f.green ? f.green - 30 : f.limit * 0.5;
    const maxWindow = f.limit + c.grace;
    if (durationSec < minWindow) {
      addFlaw("under-time", durationSec < minWindow * 0.65 ? "red" : "watch", durationSec, durationSec, `Finished at ${fmtClock(durationSec)}, under target window (${fmtClock(minWindow)}–${fmtClock(f.limit)}).`);
    } else if (durationSec > maxWindow) {
      addFlaw("over-time", durationSec > maxWindow + 20 ? "critical" : "red", f.limit, durationSec, `Ran ${fmtClock(durationSec - f.limit)} past the ${f.range} limit.`);
    } else {
      worked.push(`Finished inside the ${f.name} target window (${fmtClock(durationSec)} / ${fmtClock(f.limit)}).`);
    }

    // Sub-scores
    const okPct = Math.round((samples.filter((s) => s.flag === "ok").length / n) * 100);
    const postureFlawPct = samples.filter((s) => s.flag === "posture-drop" || s.flag === "shoulder-tilt").length / n;
    const gestureFlawPct = samples.filter((s) => s.flag === "asymmetry" || s.flag === "still").length / n;
    const lightFlawPct = samples.filter((s) => s.flag === "lighting").length / n;
    const avgJerk = samples.reduce((a, s) => a + (s.jerk || 0), 0) / n;

    const postureScore = Math.round(clamp(100 - postureFlawPct * 125, 20, 100));
    const gestureScore = Math.round(clamp(100 - gestureFlawPct * 90, 20, 100));
    const framingScore = Math.round(clamp(100 - lightFlawPct * 95 - (samples.filter((s) => s.flag === "sway").length / n) * 80, 25, 100));
    const smoothScore = Math.round(clamp(100 - avgJerk * 420 - (samples.filter((s) => s.flag === "fidget").length / n) * 85, 25, 100));

    let voiceScore = 82;
    if (words >= 5) {
      const pacePenalty = wpm >= 125 && wpm <= 165 ? 0 : wpm > 185 || wpm < 105 ? 18 : 8;
      const fillerPenalty = clamp(fillerRate * 4.2, 0, 28);
      const clipPenalty = vs.clipCount >= 2 ? 12 : 0;
      const powerBonus = Math.min(8, power * 2);
      voiceScore = Math.round(clamp(94 - pacePenalty - fillerPenalty - clipPenalty + powerBonus, 25, 100));
    } else if (vs.avgDb !== null) {
      voiceScore = Math.round(clamp(85 - (vs.clipCount >= 2 ? 14 : 0) - (vs.avgDb < -38 ? 10 : 0), 40, 100));
    }

    const ratio = durationSec / f.limit;
    const timeFit = ratio <= 1 ? clamp(ratio / 0.85, 0.25, 1) : clamp(1 - (ratio - 1) * 1.4, 0.2, 1);
    const efficiency = Math.round(clamp((0.5 * timeFit + 0.5 * (okPct / 100)) * 100, 15, 100));

    if (postureScore >= 85) worked.push("Strong upright posture and balanced shoulder alignment.");
    if (gestureScore >= 82) worked.push("Well-proportioned two-hand gesture rhythm.");
    if (smoothScore >= 82) worked.push("Calm, controlled gesture smoothness with minimal fidgeting.");
    if (wpm >= 125 && wpm <= 165) worked.push(`Ideal vocal pace (${wpm} WPM) inside the executive window.`);
    if (power >= 2) worked.push(`Used ${power} high-conviction power word(s).`);
    if (fillers.length === 0 && words >= 10) worked.push("Zero filler words captured in your transcript.");
    if (!worked.length) worked.push("Completed a full HD studio capture — use the drills below to sharpen presence.");

    const penalty = flaws.reduce((sum, fl) => {
      const base = fl.severity === "critical" ? 18 : fl.severity === "red" ? 10 : 5;
      return sum + base * c.mult;
    }, 0);

    let score = Math.round(
      clamp(
        0.22 * postureScore +
          0.18 * gestureScore +
          0.14 * framingScore +
          0.14 * smoothScore +
          0.16 * voiceScore +
          0.16 * efficiency -
          penalty * 0.22,
        10,
        100
      )
    );
    const crits = flaws.filter((x) => x.severity === "critical").length;
    const reds = flaws.filter((x) => x.severity === "red").length;
    if (crits >= 1) score = Math.min(score, c.caps.crit);
    else if (reds >= 2) score = Math.min(score, c.caps.red2);
    else if (reds === 1) score = Math.min(score, c.caps.red1);

    flaws.sort((a, b) => a.tStart - b.tStart);

    const seenDrills = new Set();
    const drills = [];
    for (const fl of flaws) {
      if (!seenDrills.has(fl.drillId)) {
        seenDrills.add(fl.drillId);
        drills.push({ ...DRILLS[fl.drillId], reason: fl.title });
      }
    }
    if (!drills.length) drills.push({ ...DRILLS.opener, reason: "Keep presence sharp" });

    return {
      score,
      postureScore,
      gestureScore,
      framingScore,
      smoothScore,
      voiceScore,
      efficiency,
      okPct,
      durationSec,
      levelId,
      coachId,
      transcript,
      voice: { words, wpm, fillers, power, hedges, avgDb: vs.avgDb, voiceActivePct: vs.voiceActivePct },
      voiceStats: vs,
      flaws,
      worked,
      drills,
      samples,
    };
  }

  function drawTimeline(samples) {
    const canvas = $("#vg-timeline-canvas");
    if (!canvas) return;
    const w = canvas.clientWidth || 640;
    const h = 78;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    if (!samples.length) return;

    const barW = Math.max(2, w / samples.length);
    samples.forEach((s, idx) => {
      let col = "#33f3a4";
      if (s.flag === "posture-drop" || s.flag === "fidget" || s.flag === "mic-clipping") col = "#ff6b86";
      else if (s.flag === "sway" || s.flag === "asymmetry" || s.flag === "head-jitter" || s.flag === "lighting" || s.flag === "shoulder-tilt") col = "#ffc857";
      else if (s.flag === "still") col = "#5f746d";

      const motionH = clamp((s.leftMotion + s.rightMotion + s.upperMotion) * 240, 8, h * 0.62);
      ctx.fillStyle = col;
      ctx.fillRect(idx * barW, h - motionH, Math.max(1.5, barW - 1), motionH);

      // Subtle cyan voice pulse dot on top strip when speaking
      if (typeof s.db === "number" && s.db > -40) {
        const vh = clamp(((s.db + 55) / 50) * 18, 3, 18);
        ctx.fillStyle = "rgba(67,217,255,0.8)";
        ctx.fillRect(idx * barW, 2, Math.max(1.5, barW - 1), vh);
      }
    });
  }

  function renderHighlightedTranscript(text, fillers) {
    const card = $("#vg-transcript-card");
    const box = $("#vg-transcript-box");
    if (!card || !box) return;
    clear(box);
    if (!text) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    let cursor = 0;
    for (const fl of fillers) {
      if (fl.start > cursor) {
        box.appendChild(document.createTextNode(text.slice(cursor, fl.start)));
      }
      box.appendChild(el("span", "vg-filler-mark", text.slice(fl.start, fl.end)));
      cursor = fl.end;
    }
    if (cursor < text.length) {
      box.appendChild(document.createTextNode(text.slice(cursor)));
    }
  }

  function renderReport(r) {
    const panel = $("#vg-report-panel");
    if (!panel) return;
    panel.hidden = false;

    $("#vg-score-num").textContent = String(r.score);
    const badge = $("#vg-score-badge");
    if (badge) {
      if (r.score >= 85) { badge.textContent = "Executive Ready"; badge.className = "badge good"; }
      else if (r.score >= 70) { badge.textContent = "Strong Presence"; badge.className = "badge good"; }
      else if (r.score >= 55) { badge.textContent = "Needs Polish"; badge.className = "badge mid"; }
      else { badge.textContent = "High Priority Fixes"; badge.className = "badge low"; }
    }

    const setSub = (id, barId, val) => {
      if ($(id)) $(id).textContent = `${val}%`;
      if ($(barId)) $(barId).style.width = `${val}%`;
    };
    setSub("#vg-sub-posture", "#vg-bar-posture", r.postureScore);
    setSub("#vg-sub-gesture", "#vg-bar-gesture", r.gestureScore);
    setSub("#vg-sub-framing", "#vg-bar-framing", r.framingScore);
    setSub("#vg-sub-voice", "#vg-bar-voice", r.voiceScore);
    setSub("#vg-sub-smooth", "#vg-bar-smooth", r.smoothScore);
    setSub("#vg-sub-efficiency", "#vg-bar-efficiency", r.efficiency);

    if ($("#vg-rep-words")) $("#vg-rep-words").textContent = String(r.voice.words);
    if ($("#vg-rep-wpm")) $("#vg-rep-wpm").textContent = r.voice.wpm ? `${r.voice.wpm} (${paceLabel(r.voice.wpm)})` : "—";
    if ($("#vg-rep-fillers")) $("#vg-rep-fillers").textContent = String(r.voice.fillers.length);
    if ($("#vg-rep-power")) $("#vg-rep-power").textContent = String(r.voice.power);
    if ($("#vg-rep-hedges")) $("#vg-rep-hedges").textContent = String(r.voice.hedges);
    if ($("#vg-rep-db")) $("#vg-rep-db").textContent = r.voice.avgDb !== null ? `${r.voice.avgDb} dB` : "—";

    const f = PITCH_LEVELS[r.levelId];
    $("#vg-time-summary").textContent = `Duration: ${fmtClock(r.durationSec)} / ${fmtClock(f.limit)} (${f.name}) · Optimal presence: ${r.okPct}% · Coach: ${COACH_LEVELS[r.coachId].name}`;

    drawTimeline(r.samples);
    renderHighlightedTranscript(r.transcript, r.voice.fillers);

    const flawBox = $("#vg-flaws-list");
    clear(flawBox);
    if (!r.flaws.length) {
      flawBox.appendChild(el("p", "empty-note", "Zero major motion or voice flaws flagged! Try VC Pitch Arena for stricter grading."));
    } else {
      for (const fl of r.flaws) {
        const card = el("div", `flaw ${fl.severity === "watch" ? "watch" : ""}`);
        const top = el("div", "flaw-top");
        const tsBtn = el("button", "ts-chip", fmtClock(fl.tStart));
        tsBtn.type = "button";
        tsBtn.title = "Jump video playback to this exact moment";
        tsBtn.addEventListener("click", () => {
          const playback = $("#vg-playback");
          if (playback && !playback.hidden) {
            playback.currentTime = fl.tStart;
            playback.play().catch(() => {});
            playback.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        });
        top.append(
          el("span", `badge ${fl.severity === "critical" ? "crit" : fl.severity === "red" ? "low" : "mid"}`, fl.severity),
          el("span", "flaw-head", fl.title),
          tsBtn
        );
        card.append(
          top,
          el("p", "metric-note", fl.detail),
          el("p", "metric-note", `Why it matters: ${fl.why}`),
          el("p", "drill", `How to improve: ${fl.fix}`)
        );
        flawBox.appendChild(card);
      }
    }

    const workedBox = $("#vg-worked-list");
    clear(workedBox);
    for (const w of r.worked) {
      const row = el("div", "worked-item");
      row.append(el("span", "dot green"), el("p", "metric-note", w));
      workedBox.appendChild(row);
    }

    const drillsBox = $("#vg-improve-drills");
    clear(drillsBox);
    for (const d of r.drills) {
      const card = el("div", "drill-card");
      const top = el("div", "flex items-center justify-between gap-2 flex-wrap");
      top.append(
        el("span", "flaw-head", `${d.name} (${d.duration}s)`),
        el("span", "badge mid", `Fix: ${d.reason}`)
      );
      const goBtn = el("button", "btn btn-ghost btn-sm", "Practice This Drill");
      goBtn.type = "button";
      goBtn.addEventListener("click", () => {
        state.drillId = d.id;
        setTab("practice");
        renderSelectors();
        updateDrillBanner();
      });
      card.append(top, el("p", "metric-note", d.goal), el("p", "metric-note", `Cue: ${d.cue}`), goBtn);
      drillsBox.appendChild(card);
    }

    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function setTab(tab) {
    state.tab = tab;
    $("#vg-tab-studio")?.setAttribute("aria-pressed", String(tab === "studio"));
    $("#vg-tab-practice")?.setAttribute("aria-pressed", String(tab === "practice"));
    if ($("#vg-studio-controls")) $("#vg-studio-controls").hidden = tab !== "studio";
    if ($("#vg-practice-controls")) $("#vg-practice-controls").hidden = tab !== "practice";
    if (tab === "practice" && $("#vg-report-panel")) {
      $("#vg-report-panel").hidden = true;
    }
  }

  function bindEvents() {
    $("#vg-tab-studio")?.addEventListener("click", () => setTab("studio"));
    $("#vg-tab-practice")?.addEventListener("click", () => setTab("practice"));
    $("#vg-camera-btn")?.addEventListener("click", toggleCameraTrack);
    $("#vg-mic-toggle-btn")?.addEventListener("click", toggleMicTrack);
    $("#vg-cc-toggle-btn")?.addEventListener("click", () => {
      state.ccEnabled = !state.ccEnabled;
      const btn = $("#vg-cc-toggle-btn");
      if (btn) {
        btn.setAttribute("aria-pressed", String(state.ccEnabled));
        btn.className = state.ccEnabled ? "vg-dock-btn is-on" : "vg-dock-btn";
      }
      if ($("#vg-captions-wrap") && state.recording) {
        $("#vg-captions-wrap").hidden = !state.ccEnabled;
      }
    });
    $("#vg-settings-toggle-btn")?.addEventListener("click", () => {
      const drawer = $("#vg-settings-drawer");
      if (!drawer) return;
      drawer.hidden = !drawer.hidden;
      const btn = $("#vg-settings-toggle-btn");
      if (btn) {
        btn.setAttribute("aria-pressed", String(!drawer.hidden));
        btn.className = !drawer.hidden ? "vg-dock-btn is-on" : "vg-dock-btn";
      }
      if (!drawer.hidden) populateDevices();
    });

    $("#vg-start-btn")?.addEventListener("click", startPitchRecording);
    $("#vg-stop-btn")?.addEventListener("click", stopPitchRecording);
    $("#vg-drill-start-btn")?.addEventListener("click", startDrillPractice);
    $("#vg-drill-stop-btn")?.addEventListener("click", stopDrillPractice);

    $("#vg-cam-select")?.addEventListener("change", (e) => {
      state.camDeviceId = e.target.value;
      if (state.stream && !state.recording) acquireMedia(true);
    });
    $("#vg-mic-select")?.addEventListener("change", (e) => {
      state.micDeviceId = e.target.value;
      if (state.stream && !state.recording) acquireMedia(true);
    });
    $("#vg-quality-select")?.addEventListener("change", (e) => {
      state.qualityId = e.target.value;
      const preset = QUALITY_PRESETS[state.qualityId];
      if ($("#vg-quality-badge") && preset) $("#vg-quality-badge").textContent = preset.label;
      if (state.stream && !state.recording) acquireMedia(true);
    });

    $("#vg-opt-mirror")?.addEventListener("change", applyVisualPrefs);
    $("#vg-opt-enhance")?.addEventListener("change", applyVisualPrefs);
    $("#vg-opt-blur")?.addEventListener("change", applyVisualPrefs);
    $("#vg-opt-ns")?.addEventListener("change", applyAudioConstraints);
    $("#vg-opt-aec")?.addEventListener("change", applyAudioConstraints);
    $("#vg-opt-agc")?.addEventListener("change", applyAudioConstraints);

    $("#vg-copy-transcript-btn")?.addEventListener("click", async () => {
      const txt = state.lastResult?.transcript || "";
      if (!txt || !navigator.clipboard) return;
      try {
        await navigator.clipboard.writeText(txt);
        const btn = $("#vg-copy-transcript-btn");
        if (btn) {
          btn.textContent = "Copied!";
          setTimeout(() => (btn.textContent = "Copy Transcript"), 1800);
        }
      } catch {
        // ignore clipboard denial
      }
    });

    $("#vg-upload-input")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) handleUploadedVideo(file);
    });

    $("#vg-timeline-canvas")?.addEventListener("click", (e) => {
      const playback = $("#vg-playback");
      if (!playback || playback.hidden || !state.lastResult) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pct = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      playback.currentTime = pct * (state.lastResult.durationSec || playback.duration || 1);
      playback.play().catch(() => {});
    });

    window.addEventListener("aevlys:view-changed", (e) => {
      if (e.detail?.view !== "gesture-studio") {
        stopCamera();
      } else {
        updateNameTag();
      }
    });
    window.addEventListener("pagehide", stopCamera);
  }

  function init() {
    if (!$("[data-view='gesture-studio']")) return;
    buildVuBars();
    bindEvents();
    renderSelectors();
    renderHistory();
    applyVisualPrefs();
    updateNameTag();
    setTab("studio");
    updateControlButtons();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
