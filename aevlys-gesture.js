/* Aevlys AI · Next-Gen AI Pose/Hand Capture, Pro Camera Studio & Jarvis Spoken Coach (100% On-Device, Zero Upload) */
(function () {
  const HIST_KEY = "aevlys_gesture_history_v3";
  const ANALYSIS_W = 200;
  const ANALYSIS_H = 150;
  const SAMPLE_MS = 200; // 5 Hz kinematic + AI landmark sampling
  const VU_BAR_COUNT = 20;
  const MP_VISION_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18";
  const MP_WASM_CDN = `${MP_VISION_CDN}/wasm`;
  const MP_POSE_MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
  const MP_HAND_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
  const MP_FACE_MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

  const POSE_CONNECTIONS = [
    [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
    [11, 23], [12, 24], [23, 24], [0, 1], [0, 4], [7, 8],
  ];
  const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
  ];
  // Minimal elegant facial contour loops (oval, eyes, brows, lips, nose bridge)
  const FACE_OVAL_IDX = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10];
  const FACE_L_EYE = [33, 160, 158, 133, 153, 144, 33];
  const FACE_R_EYE = [362, 385, 387, 263, 373, 380, 362];
  const FACE_L_BROW = [70, 63, 105, 66, 107];
  const FACE_R_BROW = [336, 296, 334, 293, 300];
  const FACE_LIPS = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146, 61];
  const FACE_NOSE_BRIDGE = [168, 6, 197, 195, 5, 4];
  const LENS_FOCAL = { "1": "24mm", "1.15": "35mm", "1.3": "50mm", "1.5": "85mm" };
  const HEAT_COLS = 20;
  const HEAT_ROWS = 15;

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
      spineDeg: 14,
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
      spineDeg: 10,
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
      spineDeg: 7.5,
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

  // Subpart practice blueprints matching exact pitch durations (Practice Drill section only)
  // Elevator: 15+15+15+15 = 60s | Intro: 30+40+45+35+30 = 180s | Final: 35+50+60+55+55+45 = 300s
  const PITCH_SUBPART_DRILLS = {
    pitch: [
      {
        id: "ep-1",
        part: "Part 1",
        slot: "0:00–0:15",
        name: "Power Opener",
        duration: 15,
        goal: "Hook attention immediately in your opening 15 seconds with tall posture and steady eye contact.",
        cue: "Square your shoulders, lift your chin, and deliver one crisp opening line straight to the lens.",
        check: "posture",
      },
      {
        id: "ep-2",
        part: "Part 2",
        slot: "0:15–0:30",
        name: "Problem & Pain",
        duration: 15,
        goal: "State the core customer pain sharply in 15 seconds with calm vocal emphasis.",
        cue: "Slow slightly on the cost of the problem and hold hands open inside the chest box.",
        check: "calm",
      },
      {
        id: "ep-3",
        part: "Part 3",
        slot: "0:30–0:45",
        name: "Solution & Edge",
        duration: 15,
        goal: "Explain your unique solution clearly using balanced two-hand framing.",
        cue: "Mirror both hands symmetrically as you contrast before vs. after.",
        check: "symmetry",
      },
      {
        id: "ep-4",
        part: "Part 4",
        slot: "0:45–1:00",
        name: "Ask & Close Hold",
        duration: 15,
        goal: "Land your call to action cleanly before 1:00 and hold composure after your last word.",
        cue: "Lock your eyes on the webcam lens and stay still for 2 full seconds after finishing.",
        check: "framing",
      },
    ],
    intro: [
      {
        id: "ip-1",
        part: "Part 1",
        slot: "0:00–0:30",
        name: "Power Opener & Hook",
        duration: 30,
        goal: "Capture the room immediately with upright posture, warm presence, and a sharp hook.",
        cue: "Pause 1 second on start, breathe deep, and speak cleanly right into the lens.",
        check: "posture",
      },
      {
        id: "ip-2",
        part: "Part 2",
        slot: "0:30–1:10",
        name: "Problem & Stakes",
        duration: 40,
        goal: "Make the audience feel the real-world urgency without fidgeting or rushing.",
        cue: "Drop filler words and swap pauses for composed stillness on key numbers.",
        check: "calm",
      },
      {
        id: "ip-3",
        part: "Part 3",
        slot: "1:10–1:55",
        name: "Solution & Demo Story",
        duration: 45,
        goal: "Walk through how it works with fluid, balanced two-hand gesture arcs.",
        cue: "Show open palms when unveiling benefits and keep hands inside the power zone.",
        check: "symmetry",
      },
      {
        id: "ip-4",
        part: "Part 4",
        slot: "1:55–2:30",
        name: "Traction & Proof",
        duration: 35,
        goal: "Deliver proof points, metrics, and momentum cleanly as you reach the 2:30 mark.",
        cue: "Slow down around every metric and keep shoulders level and steady.",
        check: "calm",
      },
      {
        id: "ip-5",
        part: "Part 5",
        slot: "2:30–3:00",
        name: "Ask & Close Hold",
        duration: 30,
        goal: "Wrap up confidently inside the 3-minute mark with strong eye-contact lock.",
        cue: "State your ask once with conviction and hold your frame steady for 2 seconds.",
        check: "framing",
      },
    ],
    final: [
      {
        id: "fp-1",
        part: "Part 1",
        slot: "0:00–0:35",
        name: "Power Opener & Hook",
        duration: 35,
        goal: "Open with executive command, upright spine, and immediate audience lock-in.",
        cue: "Align eyes with the top guide line and anchor both shoulders square.",
        check: "posture",
      },
      {
        id: "fp-2",
        part: "Part 2",
        slot: "0:35–1:25",
        name: "Problem & Market Pain",
        duration: 50,
        goal: "Establish the scale and urgency of the problem with calm, measured conviction.",
        cue: "Use controlled pitch variation and pause cleanly after each pain point.",
        check: "calm",
      },
      {
        id: "fp-3",
        part: "Part 3",
        slot: "1:25–2:25",
        name: "Solution & Product Edge",
        duration: 60,
        goal: "Showcase your product differentiation using natural, balanced two-hand framing.",
        cue: "Avoid one-sided arm dominance; pair open palms with clear vocal emphasis.",
        check: "symmetry",
      },
      {
        id: "fp-4",
        part: "Part 4",
        slot: "2:25–3:20",
        name: "Business Model & Market",
        duration: 55,
        goal: "Explain revenue, pricing, and market upside crisply with steady composure.",
        cue: "Keep gestures slow and deliberate when naming market size or unit economics.",
        check: "symmetry",
      },
      {
        id: "fp-5",
        part: "Part 5",
        slot: "3:20–4:15",
        name: "Traction, Team & Proof",
        duration: 55,
        goal: "Build investor trust with upright posture, direct gaze, and zero fidget spikes.",
        cue: "Maintain eye contact straight into the lens while naming wins and milestones.",
        check: "posture",
      },
      {
        id: "fp-6",
        part: "Part 6",
        slot: "4:15–5:00",
        name: "Vision, Ask & Close Hold",
        duration: 45,
        goal: "Finish strong inside the 5-minute mark with a memorable vision and clear ask.",
        cue: "Stay centered in the brackets and hold still for 2 full seconds after closing.",
        check: "framing",
      },
    ],
  };

  function getActiveDrill(id = state.drillId) {
    if (DRILLS[id]) return DRILLS[id];
    for (const key of ["pitch", "intro", "final"]) {
      const hit = PITCH_SUBPART_DRILLS[key].find((d) => d.id === id);
      if (hit) return hit;
    }
    return DRILLS.opener;
  }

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
      fix: "Square both shoulders evenly to the camera edge and distribute weight evenly.",
    },
    "face-touch": {
      drillId: "pause",
      title: "Face Touch / Self-Soothing Gesture",
      why: "Touching your face, neck, or hair breaks eye contact and signals nervousness.",
      fix: "Keep hands resting below collarbone height inside the chest-to-waist power box.",
    },
    "eye-away": {
      drillId: "close",
      title: "Eye-Contact Drift / Looking Away",
      why: "Looking off-lens weakens trust with investors and buyers during key claims.",
      fix: "Place your notes right under the webcam lens and anchor gaze forward on headlines.",
    },
    sway: {
      drillId: "close",
      title: "Body Sway / Off-Center Drift",
      why: "Side-to-side swaying distracts viewers and reads as nervous energy.",
      fix: "Anchor both feet flat, frame your chest dead-center on the rule-of-thirds line.",
    },
    freeze: {
      drillId: "balance",
      title: "Frozen / Stiff Delivery",
      why: "Long stretches with zero movement feel rehearsed and flat on camera.",
      fix: "Bring both hands into the chest-to-waist box and open palms naturally when listing points.",
    },
    fidget: {
      drillId: "pause",
      title: "Rapid Fidget / Motion Spike",
      why: "Sharp frantic bursts pull eyes away from your message and lower authority.",
      fix: "Slow hand speed by 30%, park hands calmly between sentences, and move on stressed words.",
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
      fix: "Turn on Studio Light Boost in AV Settings or place a soft lamp behind your screen.",
    },
    "mic-clipping": {
      drillId: "pause",
      title: "Microphone Clipping / Audio Distortion",
      why: "Peaking above 0 dBFS causes harsh distortion that tires listeners instantly.",
      fix: "Step 6–10 inches back from your mic and enable Auto Gain Control in AV Settings.",
    },
    "mic-quiet": {
      drillId: "opener",
      title: "Low Vocal Projection / Quiet Audio",
      why: "Consistently quiet speech makes your pitch sound hesitant and hard to follow.",
      fix: "Speak from the diaphragm and move slightly closer to your microphone.",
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
      why: "Speaking past 185 WPM makes metrics and proof points blur together.",
      fix: "Pause after every number or headline claim and target 130–165 WPM.",
    },
    "pace-slow": {
      drillId: "opener",
      title: "Slow / Low-Momentum Pace",
      why: "Dragging below 105 WPM can lose room energy in short investor pitches.",
      fix: "Tighten intros and move ideas smoothly at 125–160 WPM.",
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
      fix: "Watch the stage Green/Yellow/Red timing glow and begin closing on Yellow.",
    },
  };

  const state = {
    tab: "studio",
    levelId: "pitch",
    coachId: "executive",
    drillId: "opener",
    subpartLevelId: "pitch",
    qualityId: "1080p30",
    zoom: 1,
    colorGrade: "natural",
    aspectMode: "169",
    captureMode: "clean",
    camDeviceId: "",
    micDeviceId: "",
    camEnabled: false,
    micEnabled: true,
    ccEnabled: true,
    stream: null,
    audioCtx: null,
    analyser: null,
    audioData: null,
    audioRaf: null,
    vuBars: [],
    recorder: null,
    chunks: [],
    videoBlobUrl: null,
    prevFrame: null,
    prevMotion: 0,
    prevWrists: null,
    hotspots: [],
    baseline: null,
    samples: [],
    recording: false,
    paused: false,
    countingDown: false,
    practicing: false,
    startedAt: 0,
    pausedAccumMs: 0,
    pausedAt: 0,
    timerId: null,
    overlayRaf: null,
    previewTimer: null,
    aiTick: 0,
    sampleTimer: null,
    lastResult: null,
    lastBriefing: null,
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
    // AI MediaPipe trackers (Pose + Hands + Face Gaze Mesh)
    aiMode: "cv", // "ai" | "cv"
    aiLoading: false,
    poseLandmarker: null,
    handLandmarker: null,
    faceLandmarker: null,
    lastPoseLandmarks: null,
    lastPoseWorldLandmarks: null,
    lastHandLandmarks: null,
    lastFaceLandmarks: null,
    lastAiVideoTime: -1,
    // Science engine accumulators (real PCM prosody + 3D kinematics + EAR blinks + gesture taxonomy)
    audioFloatData: null,
    audioFreqData: null,
    f0History: [],
    dbHistory: [],
    centroidHistory: [],
    zcrHistory: [],
    liveF0Hz: 0,
    prevWristState: null,
    lastSampleAtMs: 0,
    blinkCount: 0,
    wasEyesClosed: false,
    gestureCounts: {},
    filters: null,
    // Volumetric cinema camera & motion-capture state
    gimbalX: 0,
    gimbalY: 0,
    trailLeft: [],
    trailRight: [],
    beatRings: [],
    heatGrid: new Float32Array(HEAT_COLS * HEAT_ROWS),
    wristPoints: [],
    syncHits: 0,
    syncTotal: 0,
    emphasisBeats: 0,
    lastBeatAt: 0,
    fpsFrames: 0,
    fpsLastAt: performance.now(),
    liveFps: 0,
    liveMetrics: {
      upper: 0,
      left: 0,
      right: 0,
      brightness: 120,
      contrast: 45,
      tiltDeg: 0,
      spineDeg: 0,
      forwardHeadDeg: 0,
      opennessPct: 60,
      fluencyScore: 90,
      warmthPct: 50,
      yawDeg: 0,
      pitchDeg: 0,
      eyeContact: 100,
      velocity: 0,
      syncPct: 100,
      jerk: 0,
      handsVisible: 0,
      faceTouch: false,
      mouthOpen: 0,
      cx: 0.5,
      cy: 0.42,
    },
    jarvisSpeaking: false,
    voices: [],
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

  /* ---------- AI Skeleton Engine Loader (MediaPipe Tasks Vision + Seamless CV Fallback) ---------- */
  function setAiBadge(mode, text) {
    state.aiMode = mode;
    const badge = $("#vg-ai-badge");
    if (!badge) return;
    badge.dataset.engine = mode;
    badge.textContent = text;
  }

  async function ensureAiTrackers() {
    if ($("#vg-opt-ai")?.checked === false) {
      setAiBadge("cv", "Optical CV Active");
      return false;
    }
    if (state.poseLandmarker) {
      setAiBadge("ai", "AI 33-Pt Pose + Hands");
      return true;
    }
    if (state.aiLoading) return false;
    state.aiLoading = true;
    setAiBadge("cv", "Loading AI Skeleton…");
    try {
      const vision = await import(/* @vite-ignore */ `${MP_VISION_CDN}/vision_bundle.mjs`);
      const fileset = await vision.FilesetResolver.forVisionTasks(MP_WASM_CDN);

      try {
        state.poseLandmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MP_POSE_MODEL, delegate: "GPU" },
          runningMode: "VIDEO",
          numPoses: 1,
        });
      } catch {
        state.poseLandmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MP_POSE_MODEL, delegate: "CPU" },
          runningMode: "VIDEO",
          numPoses: 1,
        });
      }

      try {
        state.handLandmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MP_HAND_MODEL, delegate: "GPU" },
          runningMode: "VIDEO",
          numHands: 2,
        });
      } catch {
        try {
          state.handLandmarker = await vision.HandLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MP_HAND_MODEL, delegate: "CPU" },
            runningMode: "VIDEO",
            numHands: 2,
          });
        } catch {
          state.handLandmarker = null;
        }
      }

      if ($("#vg-opt-face")?.checked !== false) {
        try {
          state.faceLandmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MP_FACE_MODEL, delegate: "GPU" },
            runningMode: "VIDEO",
            numFaces: 1,
          });
        } catch {
          try {
            state.faceLandmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
              baseOptions: { modelAssetPath: MP_FACE_MODEL, delegate: "CPU" },
              runningMode: "VIDEO",
              numFaces: 1,
            });
          } catch {
            state.faceLandmarker = null;
          }
        }
      }

      const parts = ["Pose"];
      if (state.handLandmarker) parts.push("Hands");
      if (state.faceLandmarker) parts.push("Gaze Mesh");
      setAiBadge("ai", `Volumetric ${parts.join(" + ")}`);
      return true;
    } catch {
      state.poseLandmarker = null;
      state.handLandmarker = null;
      state.faceLandmarker = null;
      setAiBadge("cv", "Optical CV Active");
      return false;
    } finally {
      state.aiLoading = false;
    }
  }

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
    return ((text || "").toLowerCase().match(/[a-z]+/g) || []).filter((t) => POWER_WORDS.has(t)).length;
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

  /* ---------- Jarvis Voice Synthesis Engine ---------- */
  function loadJarvisVoices() {
    if (!("speechSynthesis" in window)) return;
    const list = window.speechSynthesis.getVoices() || [];
    state.voices = list.filter((v) => /^en/i.test(v.lang));
    const sel = $("#vg-jarvis-voice");
    if (!sel) return;
    const cur = sel.value;
    clear(sel);
    sel.appendChild(new Option("Best Coach Voice (Auto)", ""));
    state.voices.forEach((v, idx) => {
      sel.appendChild(new Option(`${v.name} (${v.lang})`, String(idx)));
    });
    if (cur) sel.value = cur;
  }

  function pickJarvisVoice() {
    const selVal = $("#vg-jarvis-voice")?.value;
    if (selVal !== "" && selVal !== undefined && state.voices[Number(selVal)]) {
      return state.voices[Number(selVal)];
    }
    const preferred = [
      /Google UK English Male/i,
      /Microsoft Guy|Microsoft Ryan|Microsoft Andrew/i,
      /Daniel|Arthur|Oliver/i,
      /Google US English/i,
      /Samantha|Karen/i,
    ];
    for (const pat of preferred) {
      const hit = state.voices.find((v) => pat.test(v.name));
      if (hit) return hit;
    }
    return state.voices[0] || null;
  }

  function setJarvisSpeaking(active, statusText) {
    state.jarvisSpeaking = active;
    const orb = $("#vg-jarvis-orb");
    if (orb) orb.dataset.speaking = String(active);
    if ($("#vg-jarvis-stop-btn")) $("#vg-jarvis-stop-btn").disabled = !active;
    if ($("#vg-jarvis-speak-btn")) $("#vg-jarvis-speak-btn").textContent = active ? "Replay Briefing" : "Speak Briefing";
    if (statusText && $("#vg-jarvis-status")) $("#vg-jarvis-status").textContent = statusText;
  }

  function stopJarvis() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setJarvisSpeaking(false, "Jarvis standing by. Click Speak Briefing to replay anytime.");
  }

  function speakJarvis(text) {
    if (!text) return;
    if (!("speechSynthesis" in window)) {
      setJarvisSpeaking(false, "Spoken audio isn't supported in this browser — your written Jarvis briefing is ready below.");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voice = pickJarvisVoice();
    if (voice) utter.voice = voice;
    utter.rate = Number($("#vg-jarvis-rate")?.value || 1.05);
    utter.pitch = 0.98;
    utter.onstart = () => setJarvisSpeaking(true, "Jarvis is speaking your executive gesture debrief…");
    utter.onend = () => setJarvisSpeaking(false, "Briefing complete. Replay or review the written breakdown below.");
    utter.onerror = () => setJarvisSpeaking(false, "Voice playback paused — review your written Jarvis briefing below.");
    window.speechSynthesis.speak(utter);
  }

  function buildJarvisBriefing(r) {
    const f = PITCH_LEVELS[r.levelId];
    const dims = [
      { label: "Posture & Spine Alignment", val: r.postureScore, note: "keeping your shoulders square and spine tall inside the frame." },
      { label: "Hand Balance & Gesture Arc", val: r.gestureScore, note: "using natural, symmetrical hand gestures." },
      { label: "Framing & Lighting", val: r.framingScore, note: "staying sharply lit and centered on camera." },
      { label: "Gesture Smoothness", val: r.smoothScore, note: "controlling motion with calm, composed authority." },
      { label: "Vocal Clarity & Pace", val: r.voiceScore, note: r.voice.wpm ? `holding a steady ${r.voice.wpm} words per minute.` : "delivering clear vocal projection." },
      { label: "Time Efficiency", val: r.efficiency, note: `matching the ${f.name} ${f.range} target window.` },
    ];
    const sorted = dims.slice().sort((a, b) => b.val - a.val);
    const best = sorted[0];

    const verdict = r.score >= 85
      ? "executive-ready"
      : r.score >= 70
      ? "strong and persuasive"
      : r.score >= 55
      ? "solid with clear room to sharpen"
      : "a strong starting baseline with high-impact fixes ready";

    const engineLabel = r.usedAi ? "real-time 3D pose, iris gaze, hand taxonomy, and acoustic prosody analysis" : "on-device optical motion and vocal prosody analysis";
    const rv = r.readiness;
    const pros = r.prosody;
    const prosNote = pros && pros.voicedSamples >= 6
      ? ` Voice fundamental frequency averaged ${pros.meanHz} Hz with ${pros.pitchRangeSt} semitones of variation (${pros.intonationLabel}).`
      : "";
    const summaryText = `Verdict: ${rv.status} (Confidence ${rv.confidenceIndex}/100, ${rv.passedCount}/${rv.totalGates} gates passed). I analyzed your ${fmtClock(r.durationSec)} ${f.name} using ${engineLabel}. Overall score: ${r.score}/100 — ${verdict}. Eye & iris gaze lock held at ${r.eyeAvg}% (blink rate ${r.blinkRate}/min), spine lean averaged ${r.spineAvg}° with forward-head angle ${r.forwardHeadAvg}°, arm openness ${r.opennessAvg}%, fluency ${r.fluencyAvg}%, speech-gesture sync ${r.syncScore}%, and top hand gesture was ${r.topGesture}.${prosNote}`;

    const bestText = `Your #1 standout strength is ${best.label} at ${best.val}% — ${best.note}`;

    const goodItems = r.worked.slice(0, 5);
    if (!goodItems.length) {
      goodItems.push(`Completed a full ${fmtClock(r.durationSec)} studio take cleanly.`);
    }

    const improveItems = r.flaws.length
      ? r.flaws.slice(0, 5).map((fl) => `${fl.title} (${fmtClock(fl.tStart)}): ${fl.fix}`)
      : ["No major gesture flaws detected! Switch to VC Pitch Arena mode for stricter executive standards."];

    const verdictLine = `${rv.status} — Confidence Index ${rv.confidenceIndex}/100 (${rv.passedCount}/${rv.totalGates} investor gates passed). ${rv.headline}`;
    const methodTips = rv.speakingMethodTips.slice();

    const spokenScript = [
      `Jarvis executive briefing ready.`,
      `Is the pitcher ready to pitch? Verdict: ${rv.status}. Confidence index ${rv.confidenceIndex} out of 100, passing ${rv.passedCount} of ${rv.totalGates} investor gates. ${rv.headline}`,
      `Overall score is ${r.score} out of 100 for your ${fmtClock(r.durationSec)} ${f.name}.`,
      `Eye contact and iris gaze lock held at ${r.eyeAvg} percent. Spine lean averaged ${r.spineAvg} degrees with ${r.forwardHeadAvg} degrees forward head angle. Top hand gesture was ${r.topGesture}, with ${r.fluencyAvg} percent gesture smoothness and ${r.syncScore} percent speech-to-gesture sync.`,
      pros && pros.voicedSamples >= 6
        ? `Voice analysis: ${pros.intonationLabel}, averaging ${pros.meanHz} hertz with ${pros.pitchRangeSt} semitones of range.${r.voice.wpm ? ` Speaking pace ${r.voice.wpm} words per minute with ${r.voice.fillers.length} filler words.` : ""}`
        : r.voice.wpm ? `Speaking pace averaged ${r.voice.wpm} words per minute with ${r.voice.fillers.length} filler words.` : "",
      `What was best: ${bestText}`,
      `What was good: ${goodItems.slice(0, 3).join(" ")}`,
      r.flaws.length
        ? `What needs improvement: ${r.flaws.slice(0, 3).map((fl) => `${fl.title}. ${fl.fix}`).join(" ")}`
        : `Zero major flaws detected.`,
      `Speaking method upgrade: ${methodTips.slice(0, 2).join(" ")}`,
    ].filter(Boolean).join(" ");

    const writtenReport = [
      `JARVIS EXECUTIVE GESTURE & READINESS DEBRIEF — ${f.name.toUpperCase()} (${r.score}/100)`,
      `VERDICT: ${rv.status} | CONFIDENCE INDEX: ${rv.confidenceIndex}/100 | GATES: ${rv.passedCount}/${rv.totalGates}`,
      "",
      `1. ANALYZED VIDEO GESTURE & BIOMECHANICS`,
      summaryText,
      "",
      `2. WHAT'S THE BEST (#1 STRENGTH)`,
      bestText,
      "",
      `3. WHAT'S GOOD`,
      ...goodItems.map((x) => `• ${x}`),
      "",
      `4. WHAT NEEDS IMPROVEMENT`,
      ...improveItems.map((x) => `• ${x}`),
      "",
      `5. IS PITCHER READY TO PITCH? & SPEAKING METHOD UPGRADE`,
      verdictLine,
      ...methodTips.map((x) => `• ${x}`),
    ].join("\n");

    return { summaryText, bestText, goodItems, improveItems, verdictLine, methodTips, spokenScript, writtenReport };
  }

  function renderJarvisCard(briefing) {
    state.lastBriefing = briefing;
    if ($("#vg-jarvis-summary")) $("#vg-jarvis-summary").textContent = briefing.summaryText;
    if ($("#vg-jarvis-best")) $("#vg-jarvis-best").textContent = briefing.bestText;
    if ($("#vg-jarvis-verdict-line")) $("#vg-jarvis-verdict-line").textContent = briefing.verdictLine;

    const gUl = $("#vg-jarvis-good");
    if (gUl) {
      clear(gUl);
      briefing.goodItems.forEach((item) => gUl.appendChild(el("li", "", item)));
    }
    const iUl = $("#vg-jarvis-improve");
    if (iUl) {
      clear(iUl);
      briefing.improveItems.forEach((item) => iUl.appendChild(el("li", "", item)));
    }
    const mUl = $("#vg-jarvis-method");
    if (mUl) {
      clear(mUl);
      (briefing.methodTips || []).forEach((item) => mUl.appendChild(el("li", "", item)));
    }

    if ($("#vg-jarvis-autospeak")?.checked) {
      speakJarvis(briefing.spokenScript);
    } else {
      setJarvisSpeaking(false, "Written Jarvis briefing ready. Click Speak Briefing to hear it aloud.");
    }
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
      localStorage.setItem(HIST_KEY, JSON.stringify([entry, ...getHistory()].slice(0, 12)));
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
        b.disabled = state.recording || state.practicing || state.countingDown;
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
        b.disabled = state.recording || state.practicing || state.countingDown;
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
            renderReport(refreshed, false);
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

    // Subpart Pitch Drills (Practice Drill section only — leaves main studio untouched)
    const spSeg = $("#vg-subpart-level-seg");
    if (spSeg) {
      clear(spSeg);
      for (const id of ["pitch", "intro", "final"]) {
        const f = PITCH_LEVELS[id];
        const b = el("button", "fmt-chip", `${f.name} `);
        b.type = "button";
        b.setAttribute("aria-pressed", String(state.subpartLevelId === id));
        b.disabled = state.practicing;
        b.appendChild(el("small", "", f.range));
        b.addEventListener("click", () => {
          state.subpartLevelId = id;
          renderSelectors();
        });
        spSeg.appendChild(b);
      }
    }

    const spGrid = $("#vg-subpart-grid");
    if (spGrid) {
      const list = PITCH_SUBPART_DRILLS[state.subpartLevelId] || PITCH_SUBPART_DRILLS.pitch;
      const totalSec = list.reduce((sum, item) => sum + item.duration, 0);
      const lvl = PITCH_LEVELS[state.subpartLevelId] || PITCH_LEVELS.pitch;
      if ($("#vg-subpart-summary")) {
        $("#vg-subpart-summary").textContent = `${lvl.name} split into ${list.length} timed slots · ${fmtClock(totalSec)} total (${totalSec}s). Click any slot to practice it live.`;
      }
      clear(spGrid);
      for (const d of list) {
        const card = el("button", `fcard ${state.drillId === d.id ? "vg-drill-active" : ""}`);
        card.type = "button";
        card.disabled = state.practicing;
        card.append(
          el("span", "fcard-time", `${d.part} · ${d.slot} (${d.duration}s)`),
          el("span", "fcard-name", d.name),
          el("span", "metric-note", d.goal)
        );
        card.addEventListener("click", () => {
          state.drillId = d.id;
          renderSelectors();
          updateDrillBanner();
          $("#vg-active-drill-name")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
        spGrid.appendChild(card);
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
      const graceTxt = c.grace ? `${c.grace}s grace` : "strict cutoff";
      const lights = f.green
        ? `Green ${fmtClock(f.green)} · Yellow ${fmtClock(f.yellow)} · Red ${fmtClock(f.red)} (${graceTxt})`
        : `Hard timer ${fmtClock(f.limit)} (${graceTxt})`;
      info.textContent = `${f.blurb} Timing: ${lights}.`;
    }
    const timer = $("#vg-timer-readout");
    if (timer && !state.recording) timer.textContent = `0:00 / ${fmtClock(f.limit)}`;
  }

  function updateDrillBanner() {
    const d = getActiveDrill(state.drillId);
    const prefix = d.slot ? `${d.part} (${d.slot}) · ` : "";
    if ($("#vg-active-drill-name")) $("#vg-active-drill-name").textContent = `${prefix}${d.name} (${d.duration}s)`;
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
    state.zoom = Number($("#vg-zoom-select")?.value || 1);
    state.colorGrade = $("#vg-color-select")?.value || "natural";
    state.aspectMode = $("#vg-aspect-select")?.value || "169";

    if (vid) {
      vid.classList.toggle("is-mirrored", mirror);
      vid.classList.toggle("is-enhanced", enhance);
      vid.classList.toggle("is-softfocus", blur);
      vid.classList.toggle("vg-color-crisp", state.colorGrade === "crisp");
      vid.classList.toggle("vg-color-warm", state.colorGrade === "warm");
      vid.classList.toggle("vg-color-teal", state.colorGrade === "teal");
      vid.classList.toggle("vg-color-mono", state.colorGrade === "mono");
      const sx = mirror ? -state.zoom : state.zoom;
      const panX = mirror ? -state.gimbalX : state.gimbalX;
      vid.style.transform = `translate(${panX.toFixed(1)}px, ${state.gimbalY.toFixed(1)}px) scale(${sx}, ${state.zoom})`;
    }
    if (stage) {
      stage.dataset.softblur = blur ? "on" : "off";
      stage.dataset.aspect = state.aspectMode;
      stage.dataset.captureMode = state.captureMode;
    }
    if ($("#vg-sensor-strip")) {
      $("#vg-sensor-strip").hidden = state.captureMode === "clean";
    }
    if ($("#vg-hud-lens")) {
      $("#vg-hud-lens").textContent = LENS_FOCAL[String(state.zoom)] || `${Math.round(24 * state.zoom)}mm`;
    }
  }

  function setCaptureMode(mode) {
    state.captureMode = mode;
    const seg = $("#vg-capture-mode-seg");
    if (seg) {
      seg.querySelectorAll("button[data-mode]").forEach((btn) => {
        btn.setAttribute("aria-pressed", String(btn.dataset.mode === mode));
      });
    }
    const overlayChk = $("#vg-show-overlay");
    if (overlayChk) overlayChk.checked = mode !== "clean";
    if ($("#vg-opt-heatmap")) $("#vg-opt-heatmap").checked = mode === "heatmap";
    if (mode !== "clean" && mode !== "studio") {
      if ($("#vg-opt-trails") && mode === "heatmap") $("#vg-opt-trails").checked = true;
    }
    applyVisualPrefs();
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

  /* ---------- Device Enumeration ---------- */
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
        devices.filter((d) => d.kind === "videoinput").forEach((d, i) => camSel.appendChild(new Option(d.label || `Camera ${i + 1}`, d.deviceId)));
        if (cur) camSel.value = cur;
      }
      if (micSel) {
        const cur = state.micDeviceId || micSel.value;
        clear(micSel);
        micSel.appendChild(new Option("Default microphone", ""));
        devices.filter((d) => d.kind === "audioinput").forEach((d, i) => micSel.appendChild(new Option(d.label || `Microphone ${i + 1}`, d.deviceId)));
        if (cur) micSel.value = cur;
      }
    } catch {
      // non-fatal
    }
  }

  /* ---------- Web Audio Monitor (VU + Waveform + dBFS) ---------- */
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
      state.analyser.fftSize = 1024;
      state.analyser.smoothingTimeConstant = 0.7;
      src.connect(state.analyser);
      state.audioData = new Uint8Array(state.analyser.fftSize);
      state.audioFloatData = new Float32Array(state.analyser.fftSize);
      state.audioFreqData = new Uint8Array(state.analyser.frequencyBinCount);
    } catch {
      return;
    }

    const waveCanvas = $("#vg-waveform");
    const waveCtx = waveCanvas ? waveCanvas.getContext("2d") : null;
    let lastProsodyAt = 0;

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

      // Real F0 fundamental pitch + spectral centroid + ZCR (~10 Hz to stay butter smooth)
      const now = performance.now();
      if (state.micEnabled && window.AevlysScience && now - lastProsodyAt >= 95) {
        lastProsodyAt = now;
        if (state.analyser.getFloatTimeDomainData && state.audioFloatData) {
          state.analyser.getFloatTimeDomainData(state.audioFloatData);
          state.analyser.getByteFrequencyData(state.audioFreqData);
          const pf = window.AevlysScience.analyzeProsodyFrame(state.audioFloatData, state.audioFreqData, state.audioCtx.sampleRate || 48000);
          state.liveF0Hz = pf.f0Hz > 0 ? Math.round(pf.f0Hz) : 0;
          if ($("#vg-live-f0")) $("#vg-live-f0").textContent = state.liveF0Hz > 0 ? `${state.liveF0Hz} Hz` : "— Hz";
          if (state.recording && !state.paused) {
            if (pf.voiced) state.f0History.push(pf.f0Hz);
            if (pf.db > -55) state.dbHistory.push(pf.db);
            if (pf.centroidHz > 150) state.centroidHistory.push(pf.centroidHz);
            if (pf.db > -45) state.zcrHistory.push(pf.zcr);
          }
        }
      }

      if (state.recording && !state.paused && state.micEnabled) {
        state.totalAudioFrames += 1;
        if (db > -40) state.speechActiveFrames += 1;
      }

      const dbEl = $("#vg-db-readout");
      if (dbEl) {
        dbEl.textContent = !state.micEnabled ? "MUTED" : db <= -58 ? "— dB" : `${db} dB`;
        dbEl.style.color = peak > 0.94 ? "#ff6b86" : db > -14 ? "#ffc857" : "var(--em)";
      }

      const lit = Math.round(clamp((db + 55) / 52, 0, 1) * state.vuBars.length);
      for (let i = 0; i < state.vuBars.length; i += 1) {
        const bar = state.vuBars[i];
        bar.className = "vg-vu-bar";
        if (i < lit && state.micEnabled) {
          bar.classList.add(i >= 16 ? "on-r" : i >= 12 ? "on-y" : "on-g");
        }
      }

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
    const preset = QUALITY_PRESETS[state.qualityId] || QUALITY_PRESETS["1080p30"];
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
    ensureAiTrackers(); // Lazily loads MediaPipe 33-point pose + hand tracking in background
    setStatus("Clean Cinema Camera Live — Silent AI analysis active", "ready");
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

  function takeSnapshot() {
    const vid = $("#vg-video-live");
    const overlay = $("#vg-overlay");
    if (!vid || vid.readyState < 2) {
      setStatus("Enable camera before taking a snapshot.", "warn");
      return;
    }
    const c = document.createElement("canvas");
    c.width = vid.videoWidth || 1280;
    c.height = vid.videoHeight || 720;
    const ctx = c.getContext("2d");
    const mirror = $("#vg-opt-mirror")?.checked !== false;
    ctx.save();
    if (mirror) {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(vid, 0, 0, c.width, c.height);
    ctx.restore();
    if (overlay && state.captureMode !== "clean" && $("#vg-show-overlay")?.checked) {
      ctx.drawImage(overlay, 0, 0, c.width, c.height);
    }
    const a = document.createElement("a");
    a.href = c.toDataURL("image/png");
    a.download = `aevlys-snapshot-${Date.now()}.png`;
    a.click();
    setStatus("Studio snapshot saved locally!", "ready");
  }

  async function togglePiP() {
    const vid = $("#vg-video-live");
    if (!vid || !document.pictureInPictureEnabled) {
      setStatus("Picture-in-Picture isn't supported in this browser.", "warn");
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        if (!state.stream) await acquireMedia(false);
        await vid.requestPictureInPicture();
      }
    } catch {
      setStatus("Could not open floating preview.", "warn");
    }
  }

  function stopCamera() {
    stopAnalysisTimers();
    stopSpeechRecognition();
    stopAudioMonitor();
    stopJarvis();
    if (state.overlayRaf) {
      cancelAnimationFrame(state.overlayRaf);
      state.overlayRaf = null;
    }
    if (state.previewTimer) {
      clearInterval(state.previewTimer);
      state.previewTimer = null;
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
    if ($("#vg-countdown")) $("#vg-countdown").hidden = true;
    if ($("#vg-health-badge")) {
      $("#vg-health-badge").textContent = "Standby";
      $("#vg-health-badge").className = "badge good";
    }
    state.prevFrame = null;
    state.lastPoseLandmarks = null;
    state.lastHandLandmarks = null;
    state.lastFaceLandmarks = null;
    state.trailLeft = [];
    state.trailRight = [];
    state.beatRings = [];
    state.gimbalX = 0;
    state.gimbalY = 0;
    state.recording = false;
    state.paused = false;
    state.countingDown = false;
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
    const busy = state.recording || state.practicing || state.countingDown;
    if ($("#vg-start-btn")) $("#vg-start-btn").disabled = busy;
    if ($("#vg-pause-btn")) {
      $("#vg-pause-btn").disabled = !state.recording;
      $("#vg-pause-btn").textContent = state.paused ? "Resume" : "Pause";
    }
    if ($("#vg-stop-btn")) $("#vg-stop-btn").disabled = !state.recording;
    if ($("#vg-drill-start-btn")) $("#vg-drill-start-btn").disabled = busy;
    if ($("#vg-drill-stop-btn")) $("#vg-drill-stop-btn").disabled = !state.practicing;
    if ($("#vg-upload-input")) $("#vg-upload-input").disabled = busy;
    if ($("#vg-rec-badge")) $("#vg-rec-badge").hidden = !state.recording;
    if ($("#vg-rec-label")) $("#vg-rec-label").textContent = state.paused ? "PAUSED" : "REC";
  }

  /* ---------- Live Speech Recognition (CC + Voice DNA) ---------- */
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
      if (state.paused) return;
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const chunk = e.results[i][0]?.transcript || "";
        if (e.results[i].isFinal) state.finalTranscript = `${state.finalTranscript} ${chunk}`.trim();
        else interim += chunk;
      }
      state.interimTranscript = interim.trim();
      const combined = `${state.finalTranscript} ${state.interimTranscript}`.trim();

      const fillers = findFillers(combined);
      if (fillers.length > state.lastFillerSeenCount) {
        const elapsed = activeElapsedSec();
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

      if (state.recording) {
        const elapsed = Math.max(2, activeElapsedSec());
        const wc = wordCount(combined);
        const wpm = Math.round((wc / elapsed) * 60);
        if ($("#vg-live-wpm")) $("#vg-live-wpm").textContent = wc >= 2 ? `${wpm}` : "—";
        if ($("#vg-live-fillers")) $("#vg-live-fillers").textContent = String(fillers.length);
      }
    };

    rec.onerror = () => {};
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

  /* ---------- Dual-Engine Feature Extraction (AI 33-Pt Pose + Hands OR Optical CV) ---------- */
  function extractFrameFeatures(videoEl, tSec, allowAi = true) {
    if (!videoEl || videoEl.readyState < 2 || !analysisCtx) return null;
    const isClean = state.captureMode === "clean";
    const aiWanted = Boolean(allowAi && state.poseLandmarker && $("#vg-opt-ai")?.checked !== false);
    const needOpticalFull = !aiWanted || !isClean;

    let brightness = 128;
    let contrast = 42;
    let upperMotion = 0;
    let leftMotion = 0;
    let rightMotion = 0;
    let cx = state.liveMetrics.cx;
    let cy = state.liveMetrics.cy;
    let tiltDeg = 0;
    let spineDeg = 0;
    let yawDeg = 0;
    let pitchDeg = 0;
    let mouthOpen = 0;
    let eyeContact = state.liveMetrics.eyeContact || 85;
    let handsVisible = 0;
    let faceTouch = false;
    let usedAi = false;

    analysisCtx.drawImage(videoEl, 0, 0, ANALYSIS_W, ANALYSIS_H);
    const img = analysisCtx.getImageData(0, 0, ANALYSIS_W, ANALYSIS_H);
    const data = img.data;

    if (needOpticalFull) {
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
      brightness = sumL / luma.length;
      contrast = Math.sqrt(Math.max(0, sumL2 / luma.length - brightness * brightness));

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

          if (prev && diff > 0.11 && hotspots.length < 28) hotspots.push({ x: xn, y: yn, i: diff });
          if (yn < 0.72) {
            const wt = (prev && diff > 0.04 ? diff * 4 : 0) + (Math.abs(luma[idx] - brightness) > 18 ? 0.12 : 0);
            if (wt > 0) { wSum += wt; wx += xn * wt; wy += yn * wt; }
          }
          if (yn >= 0.04 && yn <= 0.42 && xn >= 0.28 && xn <= 0.72) { upperDiff += diff; upperCount += 1; }
          if (yn >= 0.30 && yn <= 0.62) {
            const edgeW = Math.abs(luma[idx] - brightness) > 16 ? 1 + diff * 3 : 0;
            if (xn >= 0.18 && xn <= 0.44 && edgeW > 0) { lsY += yn * edgeW; lsW += edgeW; }
            else if (xn >= 0.56 && xn <= 0.82 && edgeW > 0) { rsY += yn * edgeW; rsW += edgeW; }
          }
          if (yn >= 0.36 && yn <= 0.96 && xn >= 0.02 && xn < 0.47) { leftDiff += diff; leftCount += 1; }
          if (yn >= 0.36 && yn <= 0.96 && xn > 0.53 && xn <= 0.98) { rightDiff += diff; rightCount += 1; }
        }
      }

      state.prevFrame = luma;
      state.hotspots = hotspots;

      upperMotion = upperCount ? upperDiff / upperCount : 0;
      leftMotion = leftCount ? leftDiff / leftCount : 0;
      rightMotion = rightCount ? rightDiff / rightCount : 0;
      cx = wSum > 0.5 ? wx / wSum : state.liveMetrics.cx;
      cy = wSum > 0.5 ? wy / wSum : state.liveMetrics.cy;
      tiltDeg = clamp(Math.atan2((rsW > 4 ? rsY / rsW : 0.46) - (lsW > 4 ? lsY / lsW : 0.46), 0.36) * (180 / Math.PI) * 0.45, -18, 18);
      spineDeg = Math.abs(cx - 0.5) * 18;
      yawDeg = clamp((cx - 0.5) * 42, -35, 35);
      eyeContact = Math.round(clamp(100 - Math.abs(cx - 0.5) * 120 - upperMotion * 220, 35, 100));
      handsVisible = (leftMotion + rightMotion) > 0.02 ? 2 : 0;
    } else {
      // Ultra-lightweight strided brightness/contrast pass when silent AI models drive analysis
      let sumL = 0;
      let sumL2 = 0;
      let count = 0;
      const stride = 8;
      for (let y = 0; y < ANALYSIS_H; y += stride) {
        const rowOff = y * ANALYSIS_W;
        for (let x = 0; x < ANALYSIS_W; x += stride) {
          const p = (rowOff + x) * 4;
          const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          sumL += l;
          sumL2 += l * l;
          count += 1;
        }
      }
      if (count > 0) {
        brightness = sumL / count;
        contrast = Math.sqrt(Math.max(0, sumL2 / count - brightness * brightness));
      }
      state.hotspots = [];
    }

    let forwardHeadDeg = 0;
    let opennessPct = 60;
    let fluencyScore = 90;
    let warmthPct = 50;
    let gestureLabel = "Ready";

    // Staggered silent AI inference (Pose -> Face -> Hands, 1 model per tick) to eliminate video stutter!
    const SCI = window.AevlysScience;
    if (aiWanted) {
      try {
        const tsMs = performance.now();
        if (videoEl.currentTime !== state.lastAiVideoTime) {
          state.lastAiVideoTime = videoEl.currentTime;
          const slot = state.aiTick % 3;
          state.aiTick += 1;
          if (slot === 0 || !state.lastPoseLandmarks) {
            const poseRes = state.poseLandmarker.detectForVideo(videoEl, tsMs);
            state.lastPoseLandmarks = poseRes?.landmarks?.[0] || null;
            state.lastPoseWorldLandmarks = poseRes?.worldLandmarks?.[0] || null;
          } else if (slot === 1) {
            if (state.faceLandmarker) {
              try {
                const faceRes = state.faceLandmarker.detectForVideo(videoEl, tsMs);
                state.lastFaceLandmarks = faceRes?.faceLandmarks?.[0] || null;
              } catch {
                state.lastFaceLandmarks = null;
              }
            } else {
              state.lastFaceLandmarks = null;
            }
          } else if (state.handLandmarker) {
            const handRes = state.handLandmarker.detectForVideo(videoEl, tsMs);
            state.lastHandLandmarks = handRes?.landmarks || null;
          }
        }
        const lm = state.lastPoseLandmarks;
        if (lm && lm[11] && lm[12] && lm[0]) {
          usedAi = true;
          const smx = (lm[11].x + lm[12].x) / 2;
          const smy = (lm[11].y + lm[12].y) / 2;
          cx = smx;
          cy = smy * 0.7 + lm[0].y * 0.3;

          // Lazy-init One-Euro adaptive low-pass filters (CHI 2012)
          if (SCI && !state.filters) {
            state.filters = {
              cx: new SCI.OneEuroFilter(1.2, 0.03),
              cy: new SCI.OneEuroFilter(1.2, 0.03),
              tilt: new SCI.OneEuroFilter(1.1, 0.02),
              spine: new SCI.OneEuroFilter(1.0, 0.02),
              yaw: new SCI.OneEuroFilter(1.5, 0.04),
            };
          }

          const dtSec = state.lastSampleAtMs ? clamp((tsMs - state.lastSampleAtMs) / 1000, 0.04, 0.8) : 0.2;
          state.lastSampleAtMs = tsMs;

          if (SCI) {
            const kin = SCI.computeKinematics(lm, state.lastPoseWorldLandmarks, state.prevWristState, dtSec);
            if (kin) {
              state.prevWristState = kin.nextWristState;
              tiltDeg = kin.shoulderTiltDeg;
              spineDeg = kin.spineDeg;
              forwardHeadDeg = kin.forwardHeadDeg;
              opennessPct = kin.opennessPct;
              fluencyScore = kin.fluencyScore;
              handsVisible = kin.handsVisible;
              faceTouch = kin.faceTouch;
              leftMotion = clamp(kin.lVel * 0.45, 0, 1);
              rightMotion = clamp(kin.rVel * 0.45, 0, 1);

              const fg = SCI.computeFaceGaze(state.lastFaceLandmarks);
              if (fg) {
                yawDeg = fg.yawDeg;
                pitchDeg = fg.pitchDeg;
                eyeContact = fg.gazeLockPct;
                mouthOpen = fg.mouthOpen;
                warmthPct = fg.warmthPct;
                // EAR blink counting edge detector
                if (fg.eyesClosed && !state.wasEyesClosed && state.recording) {
                  state.blinkCount += 1;
                }
                state.wasEyesClosed = fg.eyesClosed;
              } else {
                const shoulderW = Math.max(0.08, Math.hypot(lm[12].x - lm[11].x, lm[12].y - lm[11].y));
                yawDeg = clamp(((lm[0].x - smx) / shoulderW) * 95, -45, 45);
                eyeContact = Math.round(clamp(100 - Math.abs(yawDeg) * 1.15, 25, 100));
              }

              const gc = SCI.classifyHandGesture(state.lastHandLandmarks, kin.velocityNorm, faceTouch);
              gestureLabel = gc.label;
              if (state.recording) {
                state.gestureCounts[gc.label] = (state.gestureCounts[gc.label] || 0) + 1;
              }
            }
          }

          // Smooth signals via One-Euro filter to kill webcam jitter without lag
          if (state.filters) {
            const tF = tsMs / 1000;
            cx = state.filters.cx.filter(cx, tF);
            cy = state.filters.cy.filter(cy, tF);
            tiltDeg = Number(state.filters.tilt.filter(tiltDeg, tF).toFixed(1));
            spineDeg = Number(state.filters.spine.filter(spineDeg, tF).toFixed(1));
            yawDeg = Number(state.filters.yaw.filter(yawDeg, tF).toFixed(1));
          }

          // Accumulate spatial heatmap + report trajectory points
          const lw = lm[15];
          const rw = lm[16];
          if (lw && lw.visibility > 0.35) {
            const hx = clamp(Math.floor(lw.x * HEAT_COLS), 0, HEAT_COLS - 1);
            const hy = clamp(Math.floor(lw.y * HEAT_ROWS), 0, HEAT_ROWS - 1);
            state.heatGrid[hy * HEAT_COLS + hx] = Math.min(1, state.heatGrid[hy * HEAT_COLS + hx] + 0.08 + leftMotion * 0.25);
            if (state.recording && state.wristPoints.length < 400) state.wristPoints.push({ x: lw.x, y: lw.y, side: "L" });
          }
          if (rw && rw.visibility > 0.35) {
            const hx = clamp(Math.floor(rw.x * HEAT_COLS), 0, HEAT_COLS - 1);
            const hy = clamp(Math.floor(rw.y * HEAT_ROWS), 0, HEAT_ROWS - 1);
            state.heatGrid[hy * HEAT_COLS + hx] = Math.min(1, state.heatGrid[hy * HEAT_COLS + hx] + 0.08 + rightMotion * 0.25);
            if (state.recording && state.wristPoints.length < 400) state.wristPoints.push({ x: rw.x, y: rw.y, side: "R" });
          }
        }
      } catch {
        usedAi = false;
      }
    }

    const totalMotion = leftMotion + rightMotion + upperMotion;
    const jerk = Math.abs(totalMotion - state.prevMotion);
    const velocity = Number(((leftMotion + rightMotion) * 4.5).toFixed(2));
    state.prevMotion = totalMotion;

    // Speech-to-Gesture Synchronization tracking (do gestures match speaking beats?)
    const isSpeakingNow = state.micEnabled && state.liveDb > -40;
    const hasGestureNow = (leftMotion + rightMotion) > 0.024;
    if (isSpeakingNow && state.recording) {
      state.syncTotal += 1;
      if (hasGestureNow) state.syncHits += 1;
    }
    // Emphasis beat ring on strong vocal + gesture alignment
    const nowMs = performance.now();
    if (isSpeakingNow && state.liveDb > -24 && (leftMotion + rightMotion) > 0.095 && nowMs - state.lastBeatAt > 650) {
      state.lastBeatAt = nowMs;
      state.emphasisBeats += 1;
      state.beatRings.push({ x: cx, y: clamp(cy + 0.14, 0.2, 0.8), born: nowMs, color: "#33f3a4" });
      if (state.beatRings.length > 6) state.beatRings.shift();
    }
    const syncPct = state.syncTotal > 2 ? Math.round((state.syncHits / state.syncTotal) * 100) : isSpeakingNow ? (hasGestureNow ? 96 : 62) : 100;

    state.liveMetrics = {
      upper: upperMotion,
      left: leftMotion,
      right: rightMotion,
      brightness,
      contrast,
      tiltDeg,
      spineDeg,
      forwardHeadDeg,
      opennessPct,
      fluencyScore,
      warmthPct,
      gestureLabel,
      yawDeg,
      pitchDeg,
      eyeContact,
      velocity,
      syncPct,
      jerk,
      handsVisible,
      faceTouch,
      mouthOpen,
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
    let label = usedAi ? "AI Locked · Strong Presence" : "Centered · Balanced";

    if (brightness < c.lowLight) {
      flag = "lighting";
      label = "Low Light — Boost Lighting";
    } else if (micClip) {
      flag = "mic-clipping";
      label = "Mic Clipping — Move Back";
    } else if (faceTouch) {
      flag = "face-touch";
      label = "Hands Near Face — Lower to Chest Box";
    } else if (eyeContact < 62) {
      flag = "eye-away";
      label = "Eyes Drifted — Look at Lens";
    } else if (cy - base.cy > c.postureDrop || spineDeg > c.spineDeg) {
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

    // Update live telemetry tiles + HUD cinema sensor readout + live score
    if ($("#vg-live-tilt")) $("#vg-live-tilt").textContent = `${tiltDeg >= 0 ? "+" : ""}${tiltDeg.toFixed(1)}°`;
    if ($("#vg-live-spine")) $("#vg-live-spine").textContent = `${spineDeg.toFixed(1)}°`;
    if ($("#vg-live-yaw")) $("#vg-live-yaw").textContent = `${yawDeg >= 0 ? "+" : ""}${Math.round(yawDeg)}°`;
    if ($("#vg-live-eye")) $("#vg-live-eye").textContent = `${eyeContact}%`;
    if ($("#vg-live-vel")) $("#vg-live-vel").textContent = `${velocity.toFixed(1)} m/s`;
    if ($("#vg-live-sync")) $("#vg-live-sync").textContent = `${syncPct}%`;
    if ($("#vg-live-fwdhead")) $("#vg-live-fwdhead").textContent = `${forwardHeadDeg.toFixed(1)}°`;
    if ($("#vg-live-open")) $("#vg-live-open").textContent = `${opennessPct}%`;
    if ($("#vg-live-gesture")) $("#vg-live-gesture").textContent = gestureLabel;
    if ($("#vg-live-balance")) $("#vg-live-balance").textContent = `${handSum > 0.025 ? Math.round((1 - asym) * 100) : 100}%`;
    if ($("#vg-live-light")) $("#vg-live-light").textContent = `${Math.round(clamp((brightness / 180) * 100, 5, 100))}%`;
    if ($("#vg-live-voicepct") && state.totalAudioFrames > 0) {
      $("#vg-live-voicepct").textContent = `${Math.round((state.speechActiveFrames / state.totalAudioFrames) * 100)}%`;
    }
    if ($("#vg-hud-yaw")) $("#vg-hud-yaw").textContent = `${yawDeg >= 0 ? "+" : ""}${Math.round(yawDeg)}°`;
    if ($("#vg-hud-sync")) $("#vg-hud-sync").textContent = `${syncPct}%`;
    if (state.recording && state.samples.length >= 4 && $("#vg-live-score-pill")) {
      const okRatio = state.samples.filter((s) => s.flag === "ok").length / state.samples.length;
      const liveEst = Math.round(clamp(55 + okRatio * 42 - (faceTouch ? 8 : 0), 30, 99));
      $("#vg-live-score-pill").textContent = `Live ${liveEst}/100`;
    }

    return {
      t: Number(tSec.toFixed(2)),
      upperMotion,
      leftMotion,
      rightMotion,
      tiltDeg,
      spineDeg,
      forwardHeadDeg,
      opennessPct,
      fluencyScore,
      warmthPct,
      gestureLabel,
      yawDeg,
      pitchDeg,
      eyeContact,
      velocity,
      syncPct,
      faceTouch,
      handsVisible,
      jerk,
      cx,
      cy,
      brightness,
      contrast,
      db: state.liveDb,
      peak: state.livePeak,
      usedAi,
      flag,
    };
  }

  /* ---------- Volumetric Cinema Motion-Capture Overlay & Auto-Track Gimbal ---------- */
  function strokeFacePath(ctx, flm, indices, mapX, mapY) {
    ctx.beginPath();
    for (let i = 0; i < indices.length; i += 1) {
      const pt = flm[indices[i]];
      if (!pt) continue;
      if (i === 0) ctx.moveTo(mapX(pt.x), mapY(pt.y));
      else ctx.lineTo(mapX(pt.x), mapY(pt.y));
    }
    ctx.stroke();
  }

  function startOverlayLoop() {
    const canvas = $("#vg-overlay");
    const video = $("#vg-video-live");
    if (!canvas || !video) return;
    if (state.overlayRaf) {
      cancelAnimationFrame(state.overlayRaf);
      state.overlayRaf = null;
    }
    if (state.previewTimer) {
      clearInterval(state.previewTimer);
      state.previewTimer = null;
    }
    const ctx = canvas.getContext("2d");
    let wasCanvasDirty = true;

    // Non-blocking background silent AI analysis during live preview (kept off rAF for 30-60 FPS video)
    state.previewTimer = setInterval(() => {
      if (!state.camEnabled || state.recording || state.practicing || video.readyState < 2) return;
      extractFrameFeatures(video, 0, true);
    }, 450);

    const draw = () => {
      const now = performance.now();
      state.fpsFrames += 1;
      if (now - state.fpsLastAt >= 1000) {
        state.liveFps = state.fpsFrames;
        state.fpsFrames = 0;
        state.fpsLastAt = now;
        if ($("#vg-hud-fps")) $("#vg-hud-fps").textContent = String(state.liveFps);
        if ($("#vg-live-fps")) $("#vg-live-fps").textContent = `${state.liveFps} fps`;
      }

      if (state.camEnabled) {
        const mode = state.captureMode || "clean";
        const isClean = mode === "clean";
        const showOverlay = !isClean && Boolean($("#vg-show-overlay")?.checked);
        const showGrid = Boolean($("#vg-show-grid")?.checked);
        const showHeat = !isClean && (mode === "heatmap" || Boolean($("#vg-opt-heatmap")?.checked));
        const isCinema = mode === "cinema" || mode === "wireframe";
        const showTrails = mode !== "studio" && Boolean($("#vg-opt-trails")?.checked);
        const showFace = Boolean($("#vg-opt-face")?.checked);
        const showSyncPulse = Boolean($("#vg-opt-syncpulse")?.checked);
        const mirrored = $("#vg-opt-mirror")?.checked !== false;
        const m = state.liveMetrics;

        const w = canvas.clientWidth || 640;
        const h = canvas.clientHeight || 360;

        // Smooth Auto-Track Gimbal follow when zoomed
        if ($("#vg-opt-autotrack")?.checked !== false && state.zoom > 1.02) {
          const maxShiftX = ((state.zoom - 1) * w) * 0.42;
          const maxShiftY = ((state.zoom - 1) * h) * 0.36;
          const targetX = clamp((0.5 - m.cx) * w * 0.55, -maxShiftX, maxShiftX);
          const targetY = clamp((0.42 - m.cy) * h * 0.45, -maxShiftY, maxShiftY);
          state.gimbalX += (targetX - state.gimbalX) * 0.08;
          state.gimbalY += (targetY - state.gimbalY) * 0.08;
          const sx = mirrored ? -state.zoom : state.zoom;
          const panX = mirrored ? -state.gimbalX : state.gimbalX;
          video.style.transform = `translate(${panX.toFixed(1)}px, ${state.gimbalY.toFixed(1)}px) scale(${sx}, ${state.zoom})`;
        } else if (Math.abs(state.gimbalX) > 0.4 || Math.abs(state.gimbalY) > 0.4) {
          state.gimbalX *= 0.85;
          state.gimbalY *= 0.85;
          const sx = mirrored ? -state.zoom : state.zoom;
          video.style.transform = `translate(0px, 0px) scale(${sx}, ${state.zoom})`;
        }

        // Clean Cinema fast path: zero canvas redraws so browser hardware-composites <video> at native FPS!
        if (!showOverlay && !showGrid && !showHeat) {
          if (wasCanvasDirty) {
            if (canvas.width !== w || canvas.height !== h) {
              canvas.width = w;
              canvas.height = h;
            }
            ctx.clearRect(0, 0, w, h);
            wasCanvasDirty = false;
          }
          if (state.stream) state.overlayRaf = requestAnimationFrame(draw);
          return;
        }

        wasCanvasDirty = true;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.clearRect(0, 0, w, h);

        const mapX = (nx) => {
          const rx = mirrored ? 1 - nx : nx;
          return (rx - 0.5) * w * state.zoom + w * 0.5 + (mirrored ? -state.gimbalX : state.gimbalX);
        };
        const mapY = (ny) => (ny - 0.5) * h * state.zoom + h * 0.5 + state.gimbalY;

        if (showGrid) {
          ctx.strokeStyle = "rgba(67,217,255,0.28)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(w / 3, 0); ctx.lineTo(w / 3, h);
          ctx.moveTo((w * 2) / 3, 0); ctx.lineTo((w * 2) / 3, h);
          ctx.moveTo(0, h / 3); ctx.lineTo(w, h / 3);
          ctx.moveTo(0, (h * 2) / 3); ctx.lineTo(w, (h * 2) / 3);
          ctx.stroke();
        }

        // Real-time Gesture Density Heatmap Layer
        if (showHeat) {
          const cw = w / HEAT_COLS;
          const ch = h / HEAT_ROWS;
          for (let ry = 0; ry < HEAT_ROWS; ry += 1) {
            for (let rx = 0; rx < HEAT_COLS; rx += 1) {
              const v = state.heatGrid[ry * HEAT_COLS + rx];
              if (v < 0.04) continue;
              const px = mapX((rx + 0.5) / HEAT_COLS);
              const py = mapY((ry + 0.5) / HEAT_ROWS);
              const grad = ctx.createRadialGradient(px, py, 2, px, py, Math.max(cw, ch) * 1.15);
              if (v > 0.65) {
                grad.addColorStop(0, `rgba(255,200,87,${v * 0.48})`);
                grad.addColorStop(1, "rgba(255,200,87,0)");
              } else {
                grad.addColorStop(0, `rgba(51,243,164,${v * 0.42})`);
                grad.addColorStop(1, "rgba(67,217,255,0)");
              }
              ctx.fillStyle = grad;
              ctx.fillRect(px - cw * 1.2, py - ch * 1.2, cw * 2.4, ch * 2.4);
              // gentle decay when idle so heatmap stays responsive
              if (!state.recording) state.heatGrid[ry * HEAT_COLS + rx] *= 0.996;
            }
          }
        }

        if (showOverlay) {
          const ok = state.lastStatus.startsWith("AI Locked") || state.lastStatus.startsWith("Centered") || state.lastStatus.startsWith("Studio") || state.lastStatus.startsWith("Recording");
          const col = ok ? "rgba(51,243,164,0.86)" : "rgba(255,200,87,0.92)";

          // Adaptive Power-Zone Gesture Frame (cinema & wireframe)
          const lm = state.lastPoseLandmarks;
          if (isCinema && lm && lm[11] && lm[12]) {
            const pLeft = Math.min(mapX(lm[11].x), mapX(lm[12].x)) - 56;
            const pRight = Math.max(mapX(lm[11].x), mapX(lm[12].x)) + 56;
            const pTop = (mapY(lm[11].y) + mapY(lm[12].y)) / 2 + 12;
            const pBot = Math.min(h - 24, pTop + h * 0.34);
            ctx.save();
            ctx.strokeStyle = "rgba(51,243,164,0.34)";
            ctx.fillStyle = "rgba(51,243,164,0.035)";
            ctx.lineWidth = 1.2;
            ctx.setLineDash([6, 6]);
            ctx.fillRect(pLeft, pTop, pRight - pLeft, pBot - pTop);
            ctx.strokeRect(pLeft, pTop, pRight - pLeft, pBot - pTop);
            ctx.setLineDash([]);
            ctx.fillStyle = "rgba(51,243,164,0.68)";
            ctx.font = "600 9.5px ui-monospace, monospace";
            ctx.fillText("POWER GESTURE ZONE", pLeft + 6, pTop + 13);
            ctx.restore();
          }

          // Cinema Anamorphic Horizon Leveler + Corner Viewfinder Reticles
          const bx = w * 0.18, by = h * 0.08, bw = w * 0.64, bh = h * 0.84;
          const len = Math.min(30, bw * 0.09);
          ctx.strokeStyle = isCinema ? "rgba(67,217,255,0.72)" : col;
          ctx.lineWidth = isCinema ? 1.8 : 2.2;
          ctx.beginPath();
          ctx.moveTo(bx, by + len); ctx.lineTo(bx, by); ctx.lineTo(bx + len, by);
          ctx.moveTo(bx + bw - len, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + len);
          ctx.moveTo(bx, by + bh - len); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + len, by + bh);
          ctx.moveTo(bx + bw - len, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - len);
          ctx.stroke();

          if (isCinema) {
            // Subtle horizon pitch/roll indicator at center
            const rad = (m.tiltDeg * Math.PI) / 180;
            ctx.save();
            ctx.translate(w / 2, h / 2);
            ctx.rotate(rad * 0.65);
            ctx.strokeStyle = Math.abs(m.tiltDeg) < 5 ? "rgba(51,243,164,0.38)" : "rgba(255,200,87,0.58)";
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(-48, 0); ctx.lineTo(-16, 0);
            ctx.moveTo(16, 0); ctx.lineTo(48, 0);
            ctx.stroke();
            ctx.restore();
          }

          // Speech-to-Gesture Acoustic Emphasis Ring
          if (showSyncPulse && state.micEnabled && state.liveDb > -42) {
            const voiceNorm = clamp((state.liveDb + 44) / 36, 0, 1);
            const rPulse = 16 + voiceNorm * 38;
            ctx.save();
            ctx.beginPath();
            ctx.arc(mapX(m.cx), mapY(m.cy), rPulse, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(67,217,255,${0.18 + voiceNorm * 0.42})`;
            ctx.lineWidth = 1.4 + voiceNorm * 1.6;
            ctx.stroke();
            ctx.restore();
          }

          // Expanding Beat Rings on synchronized vocal+gesture peaks
          for (let i = state.beatRings.length - 1; i >= 0; i -= 1) {
            const br = state.beatRings[i];
            const age = (now - br.born) / 720;
            if (age >= 1) {
              state.beatRings.splice(i, 1);
              continue;
            }
            ctx.save();
            ctx.beginPath();
            ctx.arc(mapX(br.x), mapY(br.y), 14 + age * 76, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(51,243,164,${(1 - age) * 0.72})`;
            ctx.lineWidth = 2.2 * (1 - age);
            ctx.stroke();
            ctx.restore();
          }

          // Real Volumetric AI 33-Pt Pose Skeleton
          if (lm && $("#vg-opt-ai")?.checked !== false) {
            ctx.save();
            ctx.lineCap = "round";
            for (const [a, b] of POSE_CONNECTIONS) {
              if (lm[a] && lm[b] && (lm[a].visibility ?? 1) > 0.35 && (lm[b].visibility ?? 1) > 0.35) {
                const depth = clamp(1 - ((lm[a].z ?? 0) + (lm[b].z ?? 0)) * 0.5, 0.75, 1.45);
                ctx.strokeStyle = mode === "wireframe" ? "rgba(51,243,164,0.92)" : "rgba(67,217,255,0.84)";
                ctx.lineWidth = (mode === "wireframe" ? 3.4 : 2.5) * depth;
                ctx.beginPath();
                ctx.moveTo(mapX(lm[a].x), mapY(lm[a].y));
                ctx.lineTo(mapX(lm[b].x), mapY(lm[b].y));
                ctx.stroke();
              }
            }

            // Spine plumb line + tilt arc readout
            if (lm[0] && lm[11] && lm[12]) {
              const smx = (lm[11].x + lm[12].x) / 2;
              const smy = (lm[11].y + lm[12].y) / 2;
              const warnSpine = m.spineDeg > COACH_LEVELS[state.coachId].spineDeg;
              ctx.strokeStyle = warnSpine ? "rgba(255,107,134,0.9)" : "rgba(51,243,164,0.88)";
              ctx.setLineDash([4, 4]);
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(mapX(lm[0].x), mapY(lm[0].y));
              ctx.lineTo(mapX(smx), mapY(smy));
              ctx.stroke();
              ctx.setLineDash([]);
              if (isCinema) {
                ctx.fillStyle = warnSpine ? "#ff6b86" : "#33f3a4";
                ctx.font = "600 10px ui-monospace, monospace";
                ctx.fillText(`SPINE ${m.spineDeg.toFixed(0)}°`, mapX(smx) + 10, mapY(smy) - 6);
              }
            }

            // Glowing articulated joint nodes
            for (const idx of [0, 11, 12, 13, 14, 15, 16]) {
              if (lm[idx] && (lm[idx].visibility ?? 1) > 0.35) {
                const jx = mapX(lm[idx].x);
                const jy = mapY(lm[idx].y);
                const isWrist = idx === 15 || idx === 16;
                ctx.beginPath();
                ctx.arc(jx, jy, isWrist ? 7.5 : 6, 0, Math.PI * 2);
                ctx.fillStyle = isWrist ? "rgba(51,243,164,0.22)" : "rgba(67,217,255,0.2)";
                ctx.fill();
                ctx.beginPath();
                ctx.arc(jx, jy, isWrist ? 4.2 : 3.4, 0, Math.PI * 2);
                ctx.fillStyle = isWrist ? "#33f3a4" : "#43d9ff";
                ctx.fill();
              }
            }

            // Update glowing Motion Trail Ribbons for Left & Right wrists
            if (showTrails && lm[15] && (lm[15].visibility ?? 1) > 0.35) {
              state.trailLeft.push({ x: lm[15].x, y: lm[15].y, spd: m.left, t: now });
            }
            if (showTrails && lm[16] && (lm[16].visibility ?? 1) > 0.35) {
              state.trailRight.push({ x: lm[16].x, y: lm[16].y, spd: m.right, t: now });
            }
            ctx.restore();
          }

          // Render Comet Motion-Trail Ribbons
          if (showTrails) {
            const maxAge = 880;
            for (const trail of [state.trailLeft, state.trailRight]) {
              while (trail.length && now - trail[0].t > maxAge) trail.shift();
              if (trail.length > 2) {
                for (let i = 1; i < trail.length; i += 1) {
                  const p0 = trail[i - 1];
                  const p1 = trail[i];
                  const alpha = clamp(1 - (now - p1.t) / maxAge, 0, 1);
                  const speedCol = p1.spd > 0.16 ? `rgba(255,200,87,${alpha * 0.85})` : p1.spd > 0.06 ? `rgba(51,243,164,${alpha * 0.85})` : `rgba(67,217,255,${alpha * 0.55})`;
                  ctx.strokeStyle = speedCol;
                  ctx.lineWidth = 1.5 + alpha * 3.8;
                  ctx.beginPath();
                  ctx.moveTo(mapX(p0.x), mapY(p0.y));
                  ctx.lineTo(mapX(p1.x), mapY(p1.y));
                  ctx.stroke();
                }
              }
            }
          }

          // 478-Pt Facial Gaze & Expression Contour Mesh
          const flm = state.lastFaceLandmarks;
          if (showFace && flm && $("#vg-opt-ai")?.checked !== false) {
            ctx.save();
            ctx.strokeStyle = mode === "wireframe" ? "rgba(67,217,255,0.72)" : "rgba(67,217,255,0.34)";
            ctx.lineWidth = mode === "wireframe" ? 1.4 : 1;
            strokeFacePath(ctx, flm, FACE_OVAL_IDX, mapX, mapY);
            strokeFacePath(ctx, flm, FACE_L_BROW, mapX, mapY);
            strokeFacePath(ctx, flm, FACE_R_BROW, mapX, mapY);
            strokeFacePath(ctx, flm, FACE_NOSE_BRIDGE, mapX, mapY);
            ctx.strokeStyle = m.eyeContact >= 78 ? "rgba(51,243,164,0.82)" : "rgba(255,200,87,0.82)";
            strokeFacePath(ctx, flm, FACE_L_EYE, mapX, mapY);
            strokeFacePath(ctx, flm, FACE_R_EYE, mapX, mapY);
            ctx.strokeStyle = m.mouthOpen > 0.25 ? "rgba(51,243,164,0.86)" : "rgba(67,217,255,0.52)";
            strokeFacePath(ctx, flm, FACE_LIPS, mapX, mapY);

            // Gaze direction vector from nose tip
            if (isCinema && flm[1]) {
              const nx = mapX(flm[1].x);
              const ny = mapY(flm[1].y);
              const gx = nx + (mirrored ? -1 : 1) * (m.yawDeg * 0.9);
              const gy = ny + m.pitchDeg * 0.7;
              ctx.strokeStyle = m.eyeContact >= 75 ? "rgba(51,243,164,0.72)" : "rgba(255,107,134,0.82)";
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.moveTo(nx, ny);
              ctx.lineTo(gx, gy);
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(gx, gy, 3.2, 0, Math.PI * 2);
              ctx.fillStyle = m.eyeContact >= 75 ? "#33f3a4" : "#ff6b86";
              ctx.fill();
            }
            ctx.restore();
          }

          // Real AI 21-pt Hand Landmarks
          if (state.lastHandLandmarks && $("#vg-opt-ai")?.checked !== false) {
            for (const hand of state.lastHandLandmarks) {
              ctx.strokeStyle = "rgba(51,243,164,0.82)";
              ctx.lineWidth = mode === "wireframe" ? 2.1 : 1.6;
              for (const [a, b] of HAND_CONNECTIONS) {
                ctx.beginPath();
                ctx.moveTo(mapX(hand[a].x), mapY(hand[a].y));
                ctx.lineTo(mapX(hand[b].x), mapY(hand[b].y));
                ctx.stroke();
              }
              for (const idx of [0, 4, 8, 12, 16, 20]) {
                ctx.beginPath();
                ctx.arc(mapX(hand[idx].x), mapY(hand[idx].y), 3, 0, Math.PI * 2);
                ctx.fillStyle = "#ffc857";
                ctx.fill();
              }
            }
          }

          // Fallback optical motion hotspots if AI pose isn't active
          if (!lm) {
            const dy = Math.tan((m.tiltDeg * Math.PI) / 180) * (w * 0.14);
            ctx.strokeStyle = "rgba(67,217,255,0.48)";
            ctx.lineWidth = 1.3;
            ctx.setLineDash([5, 5]);
            ctx.beginPath();
            ctx.moveTo(w * 0.24, h * 0.31);
            ctx.lineTo(w * 0.76, h * 0.31);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.strokeStyle = "rgba(51,243,164,0.52)";
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(w * 0.34, h * 0.52 - dy);
            ctx.lineTo(w * 0.66, h * 0.52 + dy);
            ctx.stroke();

            for (const hp of state.hotspots) {
              ctx.fillStyle = `rgba(67,217,255,${clamp(hp.i * 1.4, 0.14, 0.55)})`;
              ctx.beginPath();
              ctx.arc(mapX(hp.x), mapY(hp.y), clamp(hp.i * 18, 2.5, 6), 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Left / Right gesture energy bars
          const leftH = clamp(m.left * 560, 6, h * 0.48);
          const rightH = clamp(m.right * 560, 6, h * 0.48);
          ctx.fillStyle = "rgba(51,243,164,0.82)";
          ctx.fillRect(14, h - 46 - leftH, 7, leftH);
          ctx.fillRect(w - 21, h - 46 - rightH, 7, rightH);
          ctx.fillStyle = "rgba(232,244,240,0.82)";
          ctx.font = "600 10px ui-monospace, monospace";
          ctx.fillText("L", 14, h - 33);
          ctx.fillText("R", w - 21, h - 33);
        }
      }

      if (state.stream) state.overlayRaf = requestAnimationFrame(draw);
    };
    state.overlayRaf = requestAnimationFrame(draw);
  }

  function activeElapsedSec() {
    if (!state.startedAt) return 0;
    const now = state.paused ? state.pausedAt : performance.now();
    return Math.max(0, (now - state.startedAt - state.pausedAccumMs) / 1000);
  }

  async function runCountdownIfEnabled() {
    if ($("#vg-opt-countdown")?.checked === false) return true;
    const box = $("#vg-countdown");
    const num = $("#vg-countdown-num");
    if (!box || !num) return true;
    state.countingDown = true;
    updateControlButtons();
    renderSelectors();
    box.hidden = false;
    for (const n of [3, 2, 1]) {
      if (!state.countingDown) {
        box.hidden = true;
        return false;
      }
      num.textContent = String(n);
      await new Promise((r) => setTimeout(r, 760));
    }
    box.hidden = true;
    state.countingDown = false;
    return true;
  }

  /* ---------- Start / Pause / Stop Full Pitch Recording ---------- */
  async function startPitchRecording() {
    stopJarvis();
    const ok = await acquireMedia(false);
    if (!ok) return;
    const ready = await runCountdownIfEnabled();
    if (!ready) return;

    state.samples = [];
    state.baseline = null;
    state.prevFrame = null;
    state.prevWrists = null;
    state.prevMotion = 0;
    state.hotspots = [];
    state.trailLeft = [];
    state.trailRight = [];
    state.beatRings = [];
    state.heatGrid.fill(0);
    state.wristPoints = [];
    state.syncHits = 0;
    state.syncTotal = 0;
    state.emphasisBeats = 0;
    state.f0History = [];
    state.dbHistory = [];
    state.centroidHistory = [];
    state.zcrHistory = [];
    state.prevWristState = null;
    state.lastSampleAtMs = 0;
    state.blinkCount = 0;
    state.wasEyesClosed = false;
    state.gestureCounts = {};
    state.filters = null;
    state.chunks = [];
    state.speechActiveFrames = 0;
    state.totalAudioFrames = 0;
    state.paused = false;
    state.pausedAccumMs = 0;
    if (state.videoBlobUrl) {
      URL.revokeObjectURL(state.videoBlobUrl);
      state.videoBlobUrl = null;
    }

    const mimeCandidates = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
    if (window.MediaRecorder) {
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
      try {
        if (mimeType) {
          try {
            state.recorder = new MediaRecorder(state.stream, { mimeType, videoBitsPerSecond: 6_000_000 });
          } catch {
            state.recorder = new MediaRecorder(state.stream, { mimeType });
          }
        } else {
          state.recorder = new MediaRecorder(state.stream);
        }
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
    if ($("#vg-live-score-pill")) $("#vg-live-score-pill").textContent = "Scoring…";
    if ($("#vg-health-badge")) {
      $("#vg-health-badge").textContent = "Recording";
      $("#vg-health-badge").className = "badge low";
    }

    startSpeechRecognition();
    setStatus("Recording pitch — AI posture & voice live", "ready");

    const f = PITCH_LEVELS[state.levelId];
    const c = COACH_LEVELS[state.coachId];
    const hardCap = f.limit + c.grace;
    const vid = $("#vg-video-live");

    state.sampleTimer = setInterval(() => {
      if (state.paused) return;
      const sample = extractFrameFeatures(vid, activeElapsedSec(), true);
      if (sample) state.samples.push(sample);
    }, SAMPLE_MS);

    state.timerId = setInterval(() => {
      if (state.paused) return;
      const elapsed = activeElapsedSec();
      if ($("#vg-timer-readout")) $("#vg-timer-readout").textContent = `${fmtClock(elapsed)} / ${fmtClock(f.limit)}`;
      updateLights(elapsed);
      if (elapsed >= hardCap) stopPitchRecording();
    }, 150);
  }

  function togglePauseRecording() {
    if (!state.recording) return;
    if (!state.paused) {
      state.paused = true;
      state.pausedAt = performance.now();
      if (state.recorder && state.recorder.state === "recording") {
        try { state.recorder.pause(); } catch {}
      }
      setStatus("Recording paused", "warn");
    } else {
      state.pausedAccumMs += performance.now() - state.pausedAt;
      state.paused = false;
      if (state.recorder && state.recorder.state === "paused") {
        try { state.recorder.resume(); } catch {}
      }
      setStatus("Recording resumed", "ready");
    }
    updateControlButtons();
  }

  function stopPitchRecording() {
    if (!state.recording) return;
    const durationSec = Math.max(1, activeElapsedSec());
    state.recording = false;
    state.paused = false;
    stopAnalysisTimers();
    stopSpeechRecognition();
    if (state.recorder && state.recorder.state !== "inactive") {
      try { state.recorder.stop(); } catch {}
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
    const voiceStats = {
      avgDb: activeDbs.length ? Math.round(activeDbs.reduce((a, b) => a + b, 0) / activeDbs.length) : null,
      clipCount: state.samples.filter((s) => s.peak > 0.94).length,
      voiceActivePct: state.totalAudioFrames > 0 ? Math.round((state.speechActiveFrames / state.totalAudioFrames) * 100) : null,
      fillerEvents: state.fillerEvents.slice(),
    };

    const result = analyzeSession(state.samples, durationSec, state.levelId, state.coachId, transcript, voiceStats);
    state.lastResult = result;
    renderReport(result, true);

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
    setStatus("Jarvis debrief ready — see report below", "ready");
  }

  /* ---------- Upload Video Fallback (Local On-Device Analysis + Jarvis) ---------- */
  function handleUploadedVideo(file) {
    if (!file) return;
    stopJarvis();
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
        const s = extractFrameFeatures(hiddenVid, t, false);
        if (s) state.samples.push(s);
      }
      const result = analyzeSession(state.samples, duration, state.levelId, state.coachId, "", {
        avgDb: null,
        clipCount: 0,
        voiceActivePct: null,
        fillerEvents: [],
      });
      state.lastResult = result;
      renderReport(result, true);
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
      setStatus("Uploaded video analyzed — Jarvis briefing ready!", "ready");
    });
  }

  /* ---------- Gesture Practice Drills ---------- */
  async function startDrillPractice() {
    stopJarvis();
    const ok = await acquireMedia(false);
    if (!ok) return;
    const drill = getActiveDrill(state.drillId);
    state.samples = [];
    state.baseline = null;
    state.prevFrame = null;
    state.prevMotion = 0;
    state.practicing = true;
    state.startedAt = performance.now();
    state.paused = false;
    state.pausedAccumMs = 0;
    updateControlButtons();
    renderSelectors();
    if ($("#vg-drill-result")) $("#vg-drill-result").hidden = true;
    setStatus(`Drill live: ${drill.name}`, "ready");

    const vid = $("#vg-video-live");
    state.sampleTimer = setInterval(() => {
      const sample = extractFrameFeatures(vid, activeElapsedSec(), true);
      if (sample) state.samples.push(sample);
    }, SAMPLE_MS);

    state.timerId = setInterval(() => {
      const elapsed = activeElapsedSec();
      const rem = Math.max(0, drill.duration - elapsed);
      if ($("#vg-drill-timer")) $("#vg-drill-timer").textContent = fmtClock(rem);
      if (elapsed >= drill.duration) stopDrillPractice();
    }, 150);
  }

  function stopDrillPractice() {
    if (!state.practicing) return;
    const drill = getActiveDrill(state.drillId);
    const dur = Math.max(1, activeElapsedSec());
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
    const fidgetFlaws = samples.filter((s) => s.flag === "fidget" || s.flag === "head-jitter" || s.flag === "face-touch").length;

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
      feedback = drillScore >= 80 ? "Composed stillness — executive-level pause!" : "Slow down arm motion and keep hands off your face during bold claims.";
    } else {
      drillScore = Math.round(clamp((goodFrames / total) * 105 + 15, 25, 100));
      feedback = drillScore >= 80 ? "Centered, confident close hold!" : "Keep your face centered inside the brackets until 2 seconds after finishing.";
    }

    const box = $("#vg-drill-result");
    if (box) {
      box.hidden = false;
      $("#vg-drill-score").textContent = `${drillScore}/100`;
      $("#vg-drill-verdict").textContent = drillScore >= 80 ? "Passed" : "Needs another rep";
      $("#vg-drill-verdict").className = `badge ${drillScore >= 80 ? "good" : "mid"}`;
      $("#vg-drill-feedback").textContent = `${feedback} (${Math.round(dur)}s analyzed locally.)`;
    }
    if ($("#vg-jarvis-autospeak")?.checked) {
      speakJarvis(`Jarvis drill report for ${drill.name}. Score: ${drillScore} out of 100. ${feedback}`);
    }
    setStatus(`Drill finished — ${drillScore}/100`, "ready");
  }

  /* ---------- Full Combined Video + AI Posture + Voice DNA Analysis ---------- */
  function groupRuns(samples, predicate, minCount) {
    const runs = [];
    let cur = null;
    for (const s of samples) {
      if (predicate(s)) {
        if (!cur) cur = { start: s.t, end: s.t, count: 1 };
        else { cur.end = s.t; cur.count += 1; }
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
      flaws.push({ key, drillId: meta.drillId, severity: sev, title: meta.title, tStart, tEnd, detail, why: meta.why, fix: meta.fix });
    };

    for (const r of groupRuns(samples, (s) => s.flag === "posture-drop", 4).slice(0, 4)) {
      const dur = r.end - r.start;
      addFlaw("posture-drop", dur >= 4 ? "red" : "watch", r.start, r.end, `Head/shoulder posture dropped for ${dur.toFixed(1)}s (${fmtClock(r.start)}–${fmtClock(r.end)}).`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "shoulder-tilt", 5).slice(0, 3)) {
      addFlaw("shoulder-tilt", "watch", r.start, r.end, `Uneven shoulder tilt around ${fmtClock(r.start)}–${fmtClock(r.end)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "face-touch", 3).slice(0, 3)) {
      addFlaw("face-touch", "red", r.start, r.end, `Hand moved near face around ${fmtClock(r.start)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "eye-away", 5).slice(0, 3)) {
      addFlaw("eye-away", "watch", r.start, r.end, `Gaze drifted away from the lens (${fmtClock(r.start)}–${fmtClock(r.end)}).`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "sway", 4).slice(0, 3)) {
      addFlaw("sway", "watch", r.start, r.end, `Torso drifted off-center from ${fmtClock(r.start)} to ${fmtClock(r.end)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "fidget", 3).slice(0, 4)) {
      addFlaw("fidget", r.end - r.start >= 2.2 ? "red" : "watch", r.start, r.end, `Rapid gesture/fidget spike around ${fmtClock(r.start)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "head-jitter", 4).slice(0, 2)) {
      addFlaw("head-jitter", "watch", r.start, r.end, `Restless head bobbing from ${fmtClock(r.start)} to ${fmtClock(r.end)}.`);
    }
    for (const r of groupRuns(samples, (s) => s.flag === "asymmetry", 5).slice(0, 3)) {
      addFlaw("asymmetry", "watch", r.start, r.end, `One hand dominated gesturing from ${fmtClock(r.start)} to ${fmtClock(r.end)}.`);
    }
    const minFreeze = Math.max(6, Math.round(c.freezeSec * 5));
    for (const r of groupRuns(samples, (s) => s.flag === "still", minFreeze).slice(0, 3)) {
      addFlaw("freeze", r.end - r.start >= c.freezeSec + 3 ? "red" : "watch", r.start, r.end, `Minimal movement for ${(r.end - r.start).toFixed(1)}s (${fmtClock(r.start)}–${fmtClock(r.end)}).`);
    }
    const lightRuns = groupRuns(samples, (s) => s.flag === "lighting", 5);
    if (lightRuns.length) {
      addFlaw("lighting", "watch", lightRuns[0].start, lightRuns[0].end, `Low lighting reduced facial clarity starting at ${fmtClock(lightRuns[0].start)}.`);
    }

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
    if (wpm > 185) addFlaw("pace-fast", wpm > 205 ? "red" : "watch", 0, durationSec, `Speaking pace averaged ${wpm} WPM (above ideal 130–165 WPM).`);
    else if (wpm > 0 && wpm < 105 && words >= 10) addFlaw("pace-slow", "watch", 0, durationSec, `Speaking pace averaged ${wpm} WPM (below ideal 125–160 WPM).`);

    const minWindow = f.green ? f.green - 30 : f.limit * 0.5;
    const maxWindow = f.limit + c.grace;
    if (durationSec < minWindow) addFlaw("under-time", durationSec < minWindow * 0.65 ? "red" : "watch", durationSec, durationSec, `Finished at ${fmtClock(durationSec)}, under target window (${fmtClock(minWindow)}–${fmtClock(f.limit)}).`);
    else if (durationSec > maxWindow) addFlaw("over-time", durationSec > maxWindow + 20 ? "critical" : "red", f.limit, durationSec, `Ran ${fmtClock(durationSec - f.limit)} past the ${f.range} limit.`);
    else worked.push(`Finished inside the ${f.name} target window (${fmtClock(durationSec)} / ${fmtClock(f.limit)}).`);

    const okPct = Math.round((samples.filter((s) => s.flag === "ok").length / n) * 100);
    const postureFlawPct = samples.filter((s) => s.flag === "posture-drop" || s.flag === "shoulder-tilt").length / n;
    const gestureFlawPct = samples.filter((s) => s.flag === "asymmetry" || s.flag === "still" || s.flag === "face-touch").length / n;
    const lightFlawPct = samples.filter((s) => s.flag === "lighting").length / n;
    const avgJerk = samples.reduce((a, s) => a + (s.jerk || 0), 0) / n;
    const eyeAvg = Math.round(samples.reduce((a, s) => a + (s.eyeContact ?? 85), 0) / n);
    const spineAvg = Number((samples.reduce((a, s) => a + (s.spineDeg ?? 2), 0) / n).toFixed(1));
    const forwardHeadAvg = Number((samples.reduce((a, s) => a + (s.forwardHeadDeg ?? 0), 0) / n).toFixed(1));
    const opennessAvg = Math.round(samples.reduce((a, s) => a + (s.opennessPct ?? 60), 0) / n);
    const fluencyAvg = Math.round(samples.reduce((a, s) => a + (s.fluencyScore ?? 85), 0) / n);
    const warmthAvg = Math.round(samples.reduce((a, s) => a + (s.warmthPct ?? 55), 0) / n);
    const faceTouchCount = samples.filter((s) => s.faceTouch).length;
    const blinkRate = durationSec > 4 ? Math.round((state.blinkCount / durationSec) * 60) : 0;

    // Top hand gesture + open palm ratio from real 21-pt taxonomy counts
    const gEntries = Object.entries(state.gestureCounts).sort((a, b) => b[1] - a[1]);
    const gTotal = gEntries.reduce((acc, e) => acc + e[1], 0) || 1;
    const topGesture = gEntries.length ? gEntries[0][0] : "Anchor / Ready";
    const openPalmRatio = gEntries
      .filter(([k]) => /Open Palm|Steeple/i.test(k))
      .reduce((acc, e) => acc + e[1], 0) / gTotal;

    const usedAi = samples.some((s) => s.usedAi);
    const syncScore = state.syncTotal > 2 ? Math.round((state.syncHits / state.syncTotal) * 100) : Math.round(samples.reduce((a, s) => a + (s.syncPct ?? 82), 0) / n);
    const emphasisBeats = state.emphasisBeats;
    let dominantZone = "Power Box";
    if (state.wristPoints.length >= 6) {
      const avgY = state.wristPoints.reduce((a, p) => a + p.y, 0) / state.wristPoints.length;
      if (avgY < 0.44) dominantZone = "High / Face-Level";
      else if (avgY > 0.78) dominantZone = "Low / Off-Frame";
      else dominantZone = "Chest Power Box";
    }

    const postureScore = Math.round(clamp(100 - postureFlawPct * 125 - spineAvg * 0.9 - Math.max(0, forwardHeadAvg - 10) * 0.8, 20, 100));
    const gestureScore = Math.round(clamp(100 - gestureFlawPct * 90 + (openPalmRatio > 0.25 ? 4 : 0), 20, 100));
    const framingScore = Math.round(clamp(100 - lightFlawPct * 95 - (samples.filter((s) => s.flag === "sway").length / n) * 75 - (100 - eyeAvg) * 0.28, 25, 100));
    const smoothScore = Math.round(clamp(0.55 * fluencyAvg + 0.45 * clamp(100 - avgJerk * 420 - (samples.filter((s) => s.flag === "fidget").length / n) * 85, 25, 100), 25, 100));

    const prosody = window.AevlysScience
      ? window.AevlysScience.summarizeProsody(state.f0History, state.dbHistory, state.centroidHistory, state.zcrHistory)
      : { meanHz: 0, pitchRangeSt: 0, pitchStdSt: 0, intonationLabel: "Calibrating", prosodyScore: 76, voicedSamples: 0 };

    let voiceScore = prosody.prosodyScore || 80;
    if (words >= 5) {
      const pacePenalty = wpm >= 125 && wpm <= 165 ? 0 : wpm > 185 || wpm < 105 ? 18 : 8;
      voiceScore = Math.round(clamp(0.65 * (94 - pacePenalty - clamp(fillerRate * 4.2, 0, 28) - (vs.clipCount >= 2 ? 12 : 0) + Math.min(8, power * 2)) + 0.35 * prosody.prosodyScore, 25, 100));
    } else if (vs.avgDb !== null) {
      voiceScore = Math.round(clamp(0.6 * (85 - (vs.clipCount >= 2 ? 14 : 0) - (vs.avgDb < -38 ? 10 : 0)) + 0.4 * prosody.prosodyScore, 40, 100));
    }

    const ratio = durationSec / f.limit;
    const timeFit = ratio <= 1 ? clamp(ratio / 0.85, 0.25, 1) : clamp(1 - (ratio - 1) * 1.4, 0.2, 1);
    const efficiency = Math.round(clamp((0.5 * timeFit + 0.5 * (okPct / 100)) * 100, 15, 100));

    if (postureScore >= 85) worked.push("Strong upright posture and balanced shoulder alignment.");
    if (eyeAvg >= 85) worked.push(`Consistent eye & iris lens lock (${eyeAvg}%).`);
    if (prosody.intonationLabel === "Expressive & Dynamic") worked.push(`Dynamic vocal melody (${prosody.pitchRangeSt} semitones range at ${prosody.meanHz} Hz).`);
    if (openPalmRatio >= 0.3) worked.push(`Trust-building hand posture (${topGesture}).`);
    if (syncScore >= 75) worked.push(`Strong speech-to-gesture sync (${syncScore}%).`);
    if (emphasisBeats >= 2) worked.push(`Hit ${emphasisBeats} synchronized vocal-gesture emphasis beat(s).`);
    if (gestureScore >= 82) worked.push("Well-proportioned two-hand gesture rhythm.");
    if (smoothScore >= 82) worked.push(`Smooth minimum-jerk gesture fluency (${fluencyAvg}%).`);
    if (wpm >= 125 && wpm <= 165) worked.push(`Ideal vocal pace (${wpm} WPM) inside the executive window.`);
    if (power >= 2) worked.push(`Used ${power} high-conviction power word(s).`);
    if (fillers.length === 0 && words >= 10) worked.push("Zero filler words captured in your transcript.");
    if (!worked.length) worked.push("Completed a full HD studio capture — use the drills below to sharpen presence.");

    const penalty = flaws.reduce((sum, fl) => sum + (fl.severity === "critical" ? 18 : fl.severity === "red" ? 10 : 5) * c.mult, 0);
    let score = Math.round(clamp(0.22 * postureScore + 0.18 * gestureScore + 0.14 * framingScore + 0.14 * smoothScore + 0.16 * voiceScore + 0.16 * efficiency - penalty * 0.22, 10, 100));
    const crits = flaws.filter((x) => x.severity === "critical").length;
    const reds = flaws.filter((x) => x.severity === "red").length;
    if (crits >= 1) score = Math.min(score, c.caps.crit);
    else if (reds >= 2) score = Math.min(score, c.caps.red2);
    else if (reds === 1) score = Math.min(score, c.caps.red1);

    const readiness = window.AevlysScience
      ? window.AevlysScience.computeReadinessVerdict({
          overallScore: score,
          postureScore,
          eyeAvg,
          spineAvg,
          forwardHeadAvg,
          opennessAvg,
          fluencyAvg,
          syncScore,
          prosody,
          wpm,
          fillerRate,
          blinkRate,
          faceTouchCount,
          openPalmRatio,
          efficiency,
          criticalCount: crits,
          redCount: reds,
        })
      : { status: score >= 80 ? "READY TO PITCH" : "ALMOST READY", tone: score >= 80 ? "good" : "mid", headline: "Executive readiness computed.", confidenceIndex: score, passedCount: 4, totalGates: 6, gates: [], speakingMethodTips: [] };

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
      score, postureScore, gestureScore, framingScore, smoothScore, voiceScore, efficiency,
      okPct, eyeAvg, spineAvg, forwardHeadAvg, opennessAvg, fluencyAvg, warmthAvg, blinkRate, topGesture,
      prosody, readiness,
      syncScore, emphasisBeats, dominantZone, usedAi, durationSec, levelId, coachId, transcript,
      voice: { words, wpm, fillers, power, hedges, avgDb: vs.avgDb, voiceActivePct: vs.voiceActivePct },
      voiceStats: vs, flaws, worked, drills, samples,
      wristPoints: state.wristPoints.slice(),
      heatSnapshot: new Float32Array(state.heatGrid),
    };
  }

  function drawHeatmapReport(r) {
    const canvas = $("#vg-heatmap-canvas");
    if (!canvas) return;
    const w = canvas.clientWidth || 380;
    const h = 170;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);

    // Draw reference target power box
    ctx.strokeStyle = "rgba(51,243,164,0.42)";
    ctx.fillStyle = "rgba(51,243,164,0.045)";
    ctx.setLineDash([5, 5]);
    ctx.fillRect(w * 0.24, h * 0.44, w * 0.52, h * 0.4);
    ctx.strokeRect(w * 0.24, h * 0.44, w * 0.52, h * 0.4);
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(51,243,164,0.65)";
    ctx.font = "600 9px ui-monospace, monospace";
    ctx.fillText("TARGET POWER ZONE", w * 0.26, h * 0.52);

    // Draw silhouette guide
    ctx.strokeStyle = "rgba(67,217,255,0.22)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.24, 16, 0, Math.PI * 2);
    ctx.moveTo(w * 0.34, h * 0.44); ctx.lineTo(w * 0.66, h * 0.44);
    ctx.stroke();

    // Render accumulated heatmap cells
    const grid = r.heatSnapshot || state.heatGrid;
    const cw = w / HEAT_COLS;
    const ch = h / HEAT_ROWS;
    for (let ry = 0; ry < HEAT_ROWS; ry += 1) {
      for (let rx = 0; rx < HEAT_COLS; rx += 1) {
        const v = grid[ry * HEAT_COLS + rx];
        if (v < 0.05) continue;
        const px = (rx + 0.5) * cw;
        const py = (ry + 0.5) * ch;
        const g = ctx.createRadialGradient(px, py, 2, px, py, Math.max(cw, ch) * 1.15);
        g.addColorStop(0, v > 0.62 ? `rgba(255,200,87,${v * 0.72})` : `rgba(51,243,164,${v * 0.62})`);
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(px - cw * 1.2, py - ch * 1.2, cw * 2.4, ch * 2.4);
      }
    }

    // Plot left/right trajectory scatter dots
    const pts = r.wristPoints || [];
    for (const p of pts) {
      ctx.fillStyle = p.side === "L" ? "rgba(67,217,255,0.72)" : "rgba(51,243,164,0.72)";
      ctx.beginPath();
      ctx.arc((1 - p.x) * w, p.y * h, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!pts.length) {
      ctx.fillStyle = "rgba(147,168,161,0.72)";
      ctx.font = "500 11px ui-monospace, monospace";
      ctx.fillText("Record with AI Skeleton active to plot hand arcs", 16, h - 16);
    }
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
      if (s.flag === "posture-drop" || s.flag === "fidget" || s.flag === "mic-clipping" || s.flag === "face-touch") col = "#ff6b86";
      else if (s.flag === "sway" || s.flag === "asymmetry" || s.flag === "head-jitter" || s.flag === "lighting" || s.flag === "shoulder-tilt" || s.flag === "eye-away") col = "#ffc857";
      else if (s.flag === "still") col = "#5f746d";
      const motionH = clamp((s.leftMotion + s.rightMotion + s.upperMotion) * 240, 8, h * 0.62);
      ctx.fillStyle = col;
      ctx.fillRect(idx * barW, h - motionH, Math.max(1.5, barW - 1), motionH);
      if (typeof s.db === "number" && s.db > -40) {
        ctx.fillStyle = "rgba(67,217,255,0.8)";
        ctx.fillRect(idx * barW, 2, Math.max(1.5, barW - 1), clamp(((s.db + 55) / 50) * 18, 3, 18));
      }
    });
  }

  function renderHighlightedTranscript(text, fillers) {
    const card = $("#vg-transcript-card");
    const box = $("#vg-transcript-box");
    if (!card || !box) return;
    clear(box);
    if (!text) { card.hidden = true; return; }
    card.hidden = false;
    let cursor = 0;
    for (const fl of fillers) {
      if (fl.start > cursor) box.appendChild(document.createTextNode(text.slice(cursor, fl.start)));
      box.appendChild(el("span", "vg-filler-mark", text.slice(fl.start, fl.end)));
      cursor = fl.end;
    }
    if (cursor < text.length) box.appendChild(document.createTextNode(text.slice(cursor)));
  }

  function renderReport(r, autoJarvis = true) {
    const panel = $("#vg-report-panel");
    if (!panel) return;
    panel.hidden = false;

    const briefing = buildJarvisBriefing(r);
    if (autoJarvis) renderJarvisCard(briefing);
    else {
      state.lastBriefing = briefing;
      if ($("#vg-jarvis-summary")) $("#vg-jarvis-summary").textContent = briefing.summaryText;
      if ($("#vg-jarvis-best")) $("#vg-jarvis-best").textContent = briefing.bestText;
    }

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
    if ($("#vg-rep-sync")) $("#vg-rep-sync").textContent = `${r.syncScore ?? 0}%`;
    if ($("#vg-rep-beats")) $("#vg-rep-beats").textContent = String(r.emphasisBeats ?? 0);
    if ($("#vg-rep-zone")) $("#vg-rep-zone").textContent = r.dominantZone || "Power Box";
    if ($("#vg-rep-gaze")) $("#vg-rep-gaze").textContent = `${r.eyeAvg}%`;

    // Render Ready-to-Pitch Verdict Banner + 6-Gate Investor Checklist + Science Strip
    const rv = r.readiness;
    if (rv) {
      const vb = $("#vg-verdict-banner");
      if (vb) vb.dataset.tone = rv.tone;
      if ($("#vg-verdict-status")) $("#vg-verdict-status").textContent = rv.status;
      if ($("#vg-verdict-gates")) {
        $("#vg-verdict-gates").textContent = `${rv.passedCount}/${rv.totalGates} Gates Passed`;
        $("#vg-verdict-gates").className = `badge ${rv.tone} mono`;
      }
      if ($("#vg-verdict-headline")) $("#vg-verdict-headline").textContent = rv.headline;
      if ($("#vg-confidence-num")) $("#vg-confidence-num").textContent = `${rv.confidenceIndex}`;

      const gateBox = $("#vg-gate-grid");
      if (gateBox) {
        clear(gateBox);
        for (const g of rv.gates || []) {
          const pill = el("div", "vg-gate-pill");
          pill.dataset.pass = String(Boolean(g.pass));
          const left = el("div", "flex items-center gap-2");
          left.append(el("span", "vg-gate-dot"), el("span", "", g.label));
          const right = el("span", "mono", `${g.value}`);
          right.style.color = g.pass ? "var(--em)" : "var(--rose)";
          pill.append(left, right);
          gateBox.appendChild(pill);
        }
      }
    }

    const pros = r.prosody || {};
    if ($("#vg-sci-f0")) $("#vg-sci-f0").textContent = pros.meanHz ? `${pros.meanHz} Hz / ${pros.pitchRangeSt} st` : "—";
    if ($("#vg-sci-intonation")) $("#vg-sci-intonation").textContent = pros.intonationLabel || "—";
    if ($("#vg-sci-fwdhead")) $("#vg-sci-fwdhead").textContent = `${r.forwardHeadAvg ?? 0}°`;
    if ($("#vg-sci-openness")) $("#vg-sci-openness").textContent = `${r.opennessAvg ?? 60}%`;
    if ($("#vg-sci-fluency")) $("#vg-sci-fluency").textContent = `${r.fluencyAvg ?? 85}%`;
    if ($("#vg-sci-blinks")) $("#vg-sci-blinks").textContent = r.blinkRate ? `${r.blinkRate} / min` : "—";
    if ($("#vg-sci-warmth")) $("#vg-sci-warmth").textContent = `${r.warmthAvg ?? 55}%`;
    if ($("#vg-sci-gesture")) $("#vg-sci-gesture").textContent = r.topGesture || "Anchor";

    const f = PITCH_LEVELS[r.levelId];
    $("#vg-time-summary").textContent = `Duration: ${fmtClock(r.durationSec)} / ${fmtClock(f.limit)} (${f.name}) · Eye Contact: ${r.eyeAvg}% · Spine: ${r.spineAvg}° · Speech-Sync: ${r.syncScore ?? 0}% · ${r.usedAi ? "Volumetric 3D + Science Engine" : "Optical CV + Prosody"} · Coach: ${COACH_LEVELS[r.coachId].name}`;

    drawTimeline(r.samples);
    drawHeatmapReport(r);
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
        tsBtn.addEventListener("click", () => {
          const playback = $("#vg-playback");
          if (playback && !playback.hidden) {
            playback.currentTime = fl.tStart;
            playback.play().catch(() => {});
            playback.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        });
        top.append(el("span", `badge ${fl.severity === "critical" ? "crit" : fl.severity === "red" ? "low" : "mid"}`, fl.severity), el("span", "flaw-head", fl.title), tsBtn);
        card.append(top, el("p", "metric-note", fl.detail), el("p", "metric-note", `Why it matters: ${fl.why}`), el("p", "drill", `How to improve: ${fl.fix}`));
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
      top.append(el("span", "flaw-head", `${d.name} (${d.duration}s)`), el("span", "badge mid", `Fix: ${d.reason}`));
      const goBtn = el("button", "btn btn-ghost btn-sm", "Practice This Drill");
      goBtn.type = "button";
      goBtn.addEventListener("click", () => { state.drillId = d.id; setTab("practice"); renderSelectors(); updateDrillBanner(); });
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
    if (tab === "practice" && $("#vg-report-panel")) $("#vg-report-panel").hidden = true;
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
      if ($("#vg-captions-wrap") && state.recording) $("#vg-captions-wrap").hidden = !state.ccEnabled;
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
    $("#vg-pause-btn")?.addEventListener("click", togglePauseRecording);
    $("#vg-stop-btn")?.addEventListener("click", stopPitchRecording);
    $("#vg-snapshot-btn")?.addEventListener("click", takeSnapshot);
    $("#vg-pip-btn")?.addEventListener("click", togglePiP);
    $("#vg-drill-start-btn")?.addEventListener("click", startDrillPractice);
    $("#vg-drill-stop-btn")?.addEventListener("click", stopDrillPractice);

    $("#vg-jarvis-speak-btn")?.addEventListener("click", () => {
      if (state.lastBriefing) speakJarvis(state.lastBriefing.spokenScript);
    });
    $("#vg-jarvis-stop-btn")?.addEventListener("click", stopJarvis);
    $("#vg-jarvis-copy-btn")?.addEventListener("click", async () => {
      const txt = state.lastBriefing?.writtenReport || "";
      if (!txt || !navigator.clipboard) return;
      try {
        await navigator.clipboard.writeText(txt);
        const btn = $("#vg-jarvis-copy-btn");
        if (btn) { btn.textContent = "Copied!"; setTimeout(() => (btn.textContent = "Copy Written Report"), 1800); }
      } catch {}
    });

    $("#vg-cam-select")?.addEventListener("change", (e) => { state.camDeviceId = e.target.value; if (state.stream && !state.recording) acquireMedia(true); });
    $("#vg-mic-select")?.addEventListener("change", (e) => { state.micDeviceId = e.target.value; if (state.stream && !state.recording) acquireMedia(true); });
    $("#vg-quality-select")?.addEventListener("change", (e) => {
      state.qualityId = e.target.value;
      const preset = QUALITY_PRESETS[state.qualityId];
      if ($("#vg-quality-badge") && preset) $("#vg-quality-badge").textContent = preset.label;
      if (state.stream && !state.recording) acquireMedia(true);
    });

    $("#vg-capture-mode-seg")?.querySelectorAll("button[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setCaptureMode(btn.dataset.mode));
    });
    $("#vg-show-overlay")?.addEventListener("change", (e) => {
      if (e.target.checked && state.captureMode === "clean") setCaptureMode("cinema");
      else if (!e.target.checked && state.captureMode === "cinema" && !$("#vg-opt-heatmap")?.checked) setCaptureMode("clean");
    });
    $("#vg-opt-heatmap")?.addEventListener("change", (e) => {
      if (e.target.checked && state.captureMode === "clean") {
        state.captureMode = "heatmap";
        const seg = $("#vg-capture-mode-seg");
        if (seg) seg.querySelectorAll("button[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === "heatmap")));
        applyVisualPrefs();
      }
    });
    $("#vg-opt-mirror")?.addEventListener("change", applyVisualPrefs);
    $("#vg-opt-enhance")?.addEventListener("change", applyVisualPrefs);
    $("#vg-opt-blur")?.addEventListener("change", applyVisualPrefs);
    $("#vg-zoom-select")?.addEventListener("change", applyVisualPrefs);
    $("#vg-color-select")?.addEventListener("change", applyVisualPrefs);
    $("#vg-aspect-select")?.addEventListener("change", applyVisualPrefs);
    $("#vg-opt-ai")?.addEventListener("change", () => { if (state.stream) ensureAiTrackers(); });
    $("#vg-opt-face")?.addEventListener("change", () => { if (state.stream && !state.faceLandmarker) ensureAiTrackers(); });
    $("#vg-opt-ns")?.addEventListener("change", applyAudioConstraints);
    $("#vg-opt-aec")?.addEventListener("change", applyAudioConstraints);
    $("#vg-opt-agc")?.addEventListener("change", applyAudioConstraints);

    $("#vg-copy-transcript-btn")?.addEventListener("click", async () => {
      const txt = state.lastResult?.transcript || "";
      if (!txt || !navigator.clipboard) return;
      try {
        await navigator.clipboard.writeText(txt);
        const btn = $("#vg-copy-transcript-btn");
        if (btn) { btn.textContent = "Copied!"; setTimeout(() => (btn.textContent = "Copy Transcript"), 1800); }
      } catch {}
    });

    $("#vg-upload-input")?.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) handleUploadedVideo(file);
    });

    $("#vg-timeline-canvas")?.addEventListener("click", (e) => {
      const playback = $("#vg-playback");
      if (!playback || playback.hidden || !state.lastResult) return;
      const rect = e.currentTarget.getBoundingClientRect();
      playback.currentTime = clamp((e.clientX - rect.left) / rect.width, 0, 1) * (state.lastResult.durationSec || playback.duration || 1);
      playback.play().catch(() => {});
    });

    window.addEventListener("aevlys:view-changed", (e) => {
      if (e.detail?.view !== "gesture-studio") stopCamera();
      else updateNameTag();
    });
    window.addEventListener("pagehide", stopCamera);
  }

  function init() {
    if (!$("[data-view='gesture-studio']")) return;
    buildVuBars();
    bindEvents();
    renderSelectors();
    renderHistory();
    setCaptureMode(state.captureMode);
    applyVisualPrefs();
    updateNameTag();
    setTab("studio");
    updateControlButtons();
    if ("speechSynthesis" in window) {
      loadJarvisVoices();
      window.speechSynthesis.onvoiceschanged = loadJarvisVoices;
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
