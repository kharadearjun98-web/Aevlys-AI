/* Aevlys AI · On-Device Research-Grade Biomechanical, Gaze, Prosody & Readiness Engine
 * Implements open published algorithms strictly locally in browser memory:
 *  - One-Euro adaptive low-pass filter (Casiez et al., CHI 2012)
 *  - Autocorrelation F0 fundamental pitch + semitone prosody + spectral centroid + ZCR
 *  - 3D biomechanical spine alignment, craniovertebral forward-head angle, arm openness & min-jerk fluency
 *  - Eye Aspect Ratio (EAR) blink detection, iris-to-lens gaze lock & AU12 warmth/engagement
 *  - 21-point hand-gesture taxonomy (Open Palm, Steeple, Directive Point, Guarded/Closed, Anchor)
 *  - Lag-tolerant acoustic-kinematic co-speech gesture synchrony
 *  - Multi-modal Confidence Index & "Ready to Pitch" gate verdict
 */
(function (root) {
  "use strict";

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const dist2 = (a, b) => Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0));
  const dist3 = (a, b) => Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0), (a.z || 0) - (b.z || 0));
  const avg = (arr) => (arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0);
  const std = (arr) => {
    if (arr.length < 2) return 0;
    const m = avg(arr);
    return Math.sqrt(arr.reduce((s, x) => s + (x - m) * (x - m), 0) / arr.length);
  };

  /* ---------- 1. One-Euro Adaptive Smoothing Filter (CHI 2012) ---------- */
  class LowPassFilter {
    constructor() {
      this.y = null;
      this.s = null;
    }
    filter(value, alpha) {
      if (this.s === null) {
        this.s = value;
      } else {
        this.s = alpha * value + (1 - alpha) * this.s;
      }
      this.y = value;
      return this.s;
    }
    reset() {
      this.y = null;
      this.s = null;
    }
  }

  class OneEuroFilter {
    constructor(minCutoff = 1.4, beta = 0.04, dCutoff = 1.0) {
      this.minCutoff = minCutoff;
      this.beta = beta;
      this.dCutoff = dCutoff;
      this.xFilter = new LowPassFilter();
      this.dxFilter = new LowPassFilter();
      this.lastTime = null;
    }
    alpha(cutoff, dt) {
      const tau = 1.0 / (2 * Math.PI * cutoff);
      return 1.0 / (1.0 + tau / Math.max(1e-4, dt));
    }
    filter(value, timeSec) {
      if (this.lastTime === null) {
        this.lastTime = timeSec;
        this.dxFilter.filter(0, 1);
        return this.xFilter.filter(value, 1);
      }
      const dt = Math.max(1e-4, timeSec - this.lastTime);
      this.lastTime = timeSec;
      const dValue = this.xFilter.s === null ? 0 : (value - this.xFilter.s) / dt;
      const edValue = this.dxFilter.filter(dValue, this.alpha(this.dCutoff, dt));
      const cutoff = this.minCutoff + this.beta * Math.abs(edValue);
      return this.xFilter.filter(value, this.alpha(cutoff, dt));
    }
    reset() {
      this.xFilter.reset();
      this.dxFilter.reset();
      this.lastTime = null;
    }
  }

  /* ---------- 2. Acoustic Prosody, F0 Pitch & Spectral Brightness ---------- */
  function estimatePitchHz(timeDomainFloat, sampleRate) {
    if (!timeDomainFloat || timeDomainFloat.length < 256) return 0;
    const n = timeDomainFloat.length;
    let rmsSq = 0;
    for (let i = 0; i < n; i += 1) rmsSq += timeDomainFloat[i] * timeDomainFloat[i];
    const rms = Math.sqrt(rmsSq / n);
    if (rms < 0.012) return 0; // silence / unvoiced noise floor

    const minLag = Math.max(2, Math.floor(sampleRate / 380)); // 380 Hz upper speech bound
    const maxLag = Math.min(Math.floor(n / 2), Math.floor(sampleRate / 72)); // 72 Hz lower speech bound
    if (maxLag <= minLag) return 0;

    let bestLag = 0;
    let bestCorr = 0;
    // Normalized autocorrelation (Praat-style periodicity check)
    for (let lag = minLag; lag <= maxLag; lag += 1) {
      let num = 0;
      let denA = 0;
      let denB = 0;
      for (let i = 0; i < n - lag; i += 2) {
        const a = timeDomainFloat[i];
        const b = timeDomainFloat[i + lag];
        num += a * b;
        denA += a * a;
        denB += b * b;
      }
      const den = Math.sqrt(denA * denB) || 1e-8;
      const corr = num / den;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    // Require clear periodic voicing (>0.52) to avoid unvoiced consonants/noise
    if (bestCorr < 0.52 || bestLag === 0) return 0;
    const hz = sampleRate / bestLag;
    return hz >= 72 && hz <= 380 ? hz : 0;
  }

  function analyzeProsodyFrame(timeDomainFloat, freqByteData, sampleRate) {
    const n = timeDomainFloat ? timeDomainFloat.length : 0;
    if (!n) return { rms: 0, db: -60, zcr: 0, f0Hz: 0, centroidHz: 0, voiced: false };

    let sumSq = 0;
    let zeroCross = 0;
    for (let i = 0; i < n; i += 1) {
      const v = timeDomainFloat[i];
      sumSq += v * v;
      if (i > 0 && ((timeDomainFloat[i - 1] >= 0 && v < 0) || (timeDomainFloat[i - 1] < 0 && v >= 0))) {
        zeroCross += 1;
      }
    }
    const rms = Math.sqrt(sumSq / n);
    const db = rms > 0.0004 ? Math.max(-60, 20 * Math.log10(rms)) : -60;
    const zcr = zeroCross / n;
    const f0Hz = db > -42 ? estimatePitchHz(timeDomainFloat, sampleRate) : 0;

    let centroidHz = 0;
    if (freqByteData && freqByteData.length) {
      let weighted = 0;
      let magSum = 0;
      const nyquist = sampleRate / 2;
      const binW = nyquist / freqByteData.length;
      for (let i = 1; i < freqByteData.length; i += 1) {
        const mag = freqByteData[i];
        if (mag < 6) continue;
        weighted += mag * (i * binW);
        magSum += mag;
      }
      centroidHz = magSum > 0 ? weighted / magSum : 0;
    }

    return {
      rms,
      db,
      zcr,
      f0Hz,
      centroidHz: Math.round(centroidHz),
      voiced: f0Hz > 0 && db > -40,
    };
  }

  function summarizeProsody(f0History, dbHistory, centroidHistory, zcrHistory) {
    const validF0 = f0History.filter((h) => h >= 72 && h <= 380);
    const meanHz = validF0.length ? avg(validF0) : 0;
    // Convert F0 to semitones relative to speaker mean (gender-independent pitch expressiveness!)
    const semitones = meanHz > 0 ? validF0.map((h) => 12 * Math.log2(h / meanHz)) : [];
    const pitchRangeSt = semitones.length >= 6 ? std(semitones) * 2.4 : 0;
    const pitchStdSt = semitones.length >= 6 ? std(semitones) : 0;
    const activeDb = dbHistory.filter((d) => d > -50);
    const dbDynamicRange = activeDb.length >= 6 ? std(activeDb) : 0;
    const avgCentroid = centroidHistory.length ? Math.round(avg(centroidHistory.filter((c) => c > 150))) : 0;
    const avgZcr = zcrHistory.length ? avg(zcrHistory) : 0;

    // Monotone vs Expressive vs Erratic
    let intonationLabel = "Calibrating";
    let prosodyScore = 76;
    if (semitones.length >= 8) {
      if (pitchStdSt < 1.35) {
        intonationLabel = "Monotone / Flat";
        prosodyScore = Math.round(clamp(54 + pitchStdSt * 14, 42, 72));
      } else if (pitchStdSt <= 4.3) {
        intonationLabel = "Expressive & Dynamic";
        prosodyScore = Math.round(clamp(88 + (1 - Math.abs(pitchStdSt - 2.6) / 1.8) * 12, 82, 100));
      } else {
        intonationLabel = "Over-Animated / Erratic";
        prosodyScore = Math.round(clamp(78 - (pitchStdSt - 4.3) * 6, 52, 78));
      }
      // Bonus for healthy vocal brightness (1100-2900 Hz) & energy dynamics
      if (avgCentroid >= 1000 && avgCentroid <= 3100) prosodyScore = clamp(prosodyScore + 3, 0, 100);
      if (dbDynamicRange >= 3.2 && dbDynamicRange <= 10.5) prosodyScore = clamp(prosodyScore + 4, 0, 100);
    }

    return {
      meanHz: Math.round(meanHz),
      pitchStdSt: Number(pitchStdSt.toFixed(2)),
      pitchRangeSt: Number(pitchRangeSt.toFixed(1)),
      dbDynamicRange: Number(dbDynamicRange.toFixed(1)),
      avgCentroid,
      breathinessHint: avgZcr > 0.16 ? "Breathy / High sibilance" : "Clean resonance",
      intonationLabel,
      prosodyScore,
      voicedSamples: validF0.length,
    };
  }

  /* ---------- 3. 3D Biomechanical Kinematics & Spinal Alignment ---------- */
  function computeKinematics(poseNorm, poseWorld, prevWristState, dtSec) {
    if (!poseNorm || !poseNorm[11] || !poseNorm[12] || !poseNorm[0]) return null;
    const useW = poseWorld && poseWorld[11] && poseWorld[12] && poseWorld[0];
    const p = useW ? poseWorld : poseNorm;

    const nose = p[0];
    const ls = p[11];
    const rs = p[12];
    const le = p[13];
    const re = p[14];
    const lw = p[15];
    const rw = p[16];
    const lh = p[23];
    const rh = p[24];
    const earL = p[7];
    const earR = p[8];

    const shoulderMid = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2, z: ((ls.z || 0) + (rs.z || 0)) / 2 };
    const shoulderW = Math.max(0.08, dist2(ls, rs));

    // Shoulder Roll / Level Asymmetry (degrees)
    let shoulderTiltDeg = Math.atan2(rs.y - ls.y, rs.x - ls.x) * (180 / Math.PI);
    if (shoulderTiltDeg > 90) shoulderTiltDeg -= 180;
    if (shoulderTiltDeg < -90) shoulderTiltDeg += 180;
    shoulderTiltDeg = clamp(shoulderTiltDeg, -30, 30);

    // 3D Spine Lean from vertical axis (degrees)
    let spineDeg = 0;
    if (lh && rh && (poseNorm[23]?.visibility ?? 0) > 0.35 && (poseNorm[24]?.visibility ?? 0) > 0.35) {
      const hipMid = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2, z: ((lh.z || 0) + (rh.z || 0)) / 2 };
      const dx = shoulderMid.x - hipMid.x;
      const dy = hipMid.y - shoulderMid.y; // y increases downward in MediaPipe
      const dz = (shoulderMid.z || 0) - (hipMid.z || 0);
      spineDeg = clamp(Math.atan2(Math.hypot(dx, useW ? dz * 0.65 : 0), Math.max(0.05, dy)) * (180 / Math.PI), 0, 40);
    } else {
      spineDeg = clamp(Math.abs(nose.x - shoulderMid.x) / shoulderW * 78, 0, 28);
    }

    // Craniovertebral / Forward-Head Posture Angle proxy (sagittal chin-forward slouch)
    let forwardHeadDeg = 0;
    if (earL && earR && useW) {
      const earMidZ = ((earL.z || 0) + (earR.z || 0)) / 2;
      const earMidY = (earL.y + earR.y) / 2;
      const dzFwd = Math.max(0, shoulderMid.z - earMidZ); // negative z = closer to camera
      const dyUp = Math.max(0.05, shoulderMid.y - earMidY);
      forwardHeadDeg = clamp(Math.atan2(dzFwd, dyUp) * (180 / Math.PI), 0, 42);
    } else if (poseNorm[0] && poseNorm[11] && poseNorm[12]) {
      const nMidY = (poseNorm[11].y + poseNorm[12].y) / 2;
      const nShW = Math.max(0.08, dist2(poseNorm[11], poseNorm[12]));
      const neckRatio = (nMidY - poseNorm[0].y) / nShW;
      // Shorter apparent neck ratio indicates forward head / chin drop
      forwardHeadDeg = clamp((0.52 - neckRatio) * 65, 0, 34);
    }

    // Arm Openness / Expansiveness Index (social presence research metric)
    let opennessPct = 58;
    if (le && re && (poseNorm[13]?.visibility ?? 0) > 0.35 && (poseNorm[14]?.visibility ?? 0) > 0.35) {
      const elbowSpan = dist2(le, re) / shoulderW;
      const wristSpan = lw && rw ? dist2(lw, rw) / shoulderW : elbowSpan;
      const combined = elbowSpan * 0.55 + wristSpan * 0.45;
      opennessPct = Math.round(clamp(((combined - 0.85) / 1.1) * 100, 15, 100));
    }

    // Velocity, Acceleration & Minimum-Jerk Smoothness (3rd derivative kinematics)
    const dt = Math.max(0.04, dtSec || 0.2);
    const lPos = { x: poseNorm[15].x, y: poseNorm[15].y, z: poseNorm[15].z || 0 };
    const rPos = { x: poseNorm[16].x, y: poseNorm[16].y, z: poseNorm[16].z || 0 };
    let lVel = 0, rVel = 0, lAcc = 0, rAcc = 0, jerkMag = 0;

    if (prevWristState) {
      lVel = dist2(lPos, prevWristState.lPos) / dt;
      rVel = dist2(rPos, prevWristState.rPos) / dt;
      lAcc = (lVel - prevWristState.lVel) / dt;
      rAcc = (rVel - prevWristState.rVel) / dt;
      const lJerk = Math.abs(lAcc - prevWristState.lAcc) / dt;
      const rJerk = Math.abs(rAcc - prevWristState.rAcc) / dt;
      jerkMag = (lJerk + rJerk) * 0.5;
    }

    const nextWristState = { lPos, rPos, lVel, rVel, lAcc, rAcc };
    const avgVel = (lVel + rVel) * 0.5;
    // Check wrist symmetry (vertical balance & speed ratio)
    const vSum = lVel + rVel;
    const speedSymmetry = vSum > 0.08 ? 1 - Math.abs(lVel - rVel) / vSum : 1;
    const ySym = 1 - clamp(Math.abs(lPos.y - rPos.y) * 2.2, 0, 1);
    const symmetryPct = Math.round(clamp((speedSymmetry * 0.55 + ySym * 0.45) * 100, 15, 100));

    // Normalized smoothness (100 = fluid controlled arc, low = twitchy high-jerk)
    const fluencyScore = Math.round(clamp(100 - Math.log1p(jerkMag * 0.12) * 26, 20, 100));

    // Face-touch check (cranial exclusion zone)
    const nNose = poseNorm[0];
    const nShW = Math.max(0.08, dist2(poseNorm[11], poseNorm[12]));
    const faceTouch =
      ((poseNorm[15].visibility ?? 0) > 0.45 && dist2(lPos, nNose) < nShW * 0.42) ||
      ((poseNorm[16].visibility ?? 0) > 0.45 && dist2(rPos, nNose) < nShW * 0.42);

    // Hands inside power zone check (between shoulder line and lower chest/hip)
    const shY = (poseNorm[11].y + poseNorm[12].y) / 2;
    const lInZone = (poseNorm[15].visibility ?? 0) > 0.35 && lPos.y >= shY + 0.01 && lPos.y <= 0.92;
    const rInZone = (poseNorm[16].visibility ?? 0) > 0.35 && rPos.y >= shY + 0.01 && rPos.y <= 0.92;

    return {
      shoulderTiltDeg: Number(shoulderTiltDeg.toFixed(1)),
      spineDeg: Number(spineDeg.toFixed(1)),
      forwardHeadDeg: Number(forwardHeadDeg.toFixed(1)),
      opennessPct,
      symmetryPct,
      fluencyScore,
      velocityNorm: Number(avgVel.toFixed(3)),
      lVel: Number(lVel.toFixed(3)),
      rVel: Number(rVel.toFixed(3)),
      jerkMag: Number(jerkMag.toFixed(2)),
      faceTouch,
      inPowerZone: lInZone || rInZone,
      bothInZone: lInZone && rInZone,
      handsVisible: ((poseNorm[15].visibility ?? 0) > 0.4 ? 1 : 0) + ((poseNorm[16].visibility ?? 0) > 0.4 ? 1 : 0),
      nextWristState,
      is3D: Boolean(useW),
    };
  }

  /* ---------- 4. 478-Pt Face, Iris Gaze Lock, EAR Blink & AU12 Warmth ---------- */
  function eyeAspectRatio(lm, idxs) {
    const [p1, p2, p3, p4, p5, p6] = idxs.map((i) => lm[i]);
    if (!p1 || !p2 || !p3 || !p4 || !p5 || !p6) return 0.3;
    const vert = dist2(p2, p6) + dist2(p3, p5);
    const horz = Math.max(1e-4, 2 * dist2(p1, p4));
    return vert / horz;
  }

  function computeFaceGaze(flm) {
    if (!flm || !flm[1] || !flm[234] || !flm[454] || !flm[10] || !flm[152]) return null;
    const faceW = Math.max(0.04, dist2(flm[234], flm[454]));
    const faceH = Math.max(0.04, dist2(flm[10], flm[152]));
    const faceMidX = (flm[234].x + flm[454].x) / 2;
    const faceMidY = (flm[10].y + flm[152].y) / 2;

    // Geometric head yaw / pitch / roll (degrees)
    const yawDeg = clamp(((flm[1].x - faceMidX) / faceW) * 112, -52, 52);
    const pitchDeg = clamp(((flm[1].y - faceMidY - faceH * 0.04) / faceH) * 95, -38, 38);
    const rollDeg = clamp(Math.atan2(flm[263].y - flm[33].y, flm[263].x - flm[33].x) * (180 / Math.PI), -35, 35);

    // Iris-to-lens gaze ratio (MediaPipe iris center landmarks 468 & 473 when present)
    let irisDeviation = 0;
    let hasIris = false;
    if (flm[468] && flm[33] && flm[133] && flm[473] && flm[362] && flm[263]) {
      hasIris = true;
      const lEyeW = Math.max(1e-4, Math.abs(flm[133].x - flm[33].x));
      const lEyeMid = (flm[33].x + flm[133].x) / 2;
      const lOff = Math.abs(flm[468].x - lEyeMid) / lEyeW;

      const rEyeW = Math.max(1e-4, Math.abs(flm[263].x - flm[362].x));
      const rEyeMid = (flm[362].x + flm[263].x) / 2;
      const rOff = Math.abs(flm[473].x - rEyeMid) / rEyeW;
      irisDeviation = (lOff + rOff) / 2; // 0 = dead-center iris on webcam lens
    }

    // Eye Aspect Ratio (EAR) blink detector (Soukupová & Čech 2016)
    const lEar = eyeAspectRatio(flm, [33, 160, 158, 133, 153, 144]);
    const rEar = eyeAspectRatio(flm, [362, 385, 387, 263, 373, 380]);
    const ear = (lEar + rEar) / 2;
    const eyesClosed = ear < 0.19;

    // Lip-open articulation & AU12 Smile/Engagement ratio
    const mouthOpen = flm[13] && flm[14] ? clamp((dist2(flm[13], flm[14]) / faceH) * 11, 0, 1) : 0;
    let warmthPct = 50;
    if (flm[61] && flm[291] && flm[13]) {
      const mouthW = dist2(flm[61], flm[291]) / faceW;
      const cornerLift = ((flm[13].y - flm[61].y) + (flm[13].y - flm[291].y)) / (2 * faceH);
      warmthPct = Math.round(clamp(42 + (mouthW - 0.34) * 210 + cornerLift * 460, 20, 100));
    }

    // Combine head pose + true iris center into Eye Contact Lock %
    const headPenalty = Math.abs(yawDeg) * 1.18 + Math.max(0, Math.abs(pitchDeg) - 8) * 1.05;
    const irisPenalty = hasIris ? Math.max(0, irisDeviation - 0.08) * 195 : 0;
    const gazeLockPct = Math.round(clamp(100 - headPenalty - irisPenalty - (eyesClosed ? 10 : 0), 15, 100));

    return {
      yawDeg: Number(yawDeg.toFixed(1)),
      pitchDeg: Number(pitchDeg.toFixed(1)),
      rollDeg: Number(rollDeg.toFixed(1)),
      ear: Number(ear.toFixed(3)),
      eyesClosed,
      hasIris,
      irisDeviation: Number(irisDeviation.toFixed(3)),
      gazeLockPct,
      mouthOpen: Number(mouthOpen.toFixed(2)),
      warmthPct,
    };
  }

  /* ---------- 5. 21-Point Hand-Gesture Taxonomy Classifier ---------- */
  function isFingerExtended(hand, tip, pip, wrist) {
    return dist2(hand[tip], hand[wrist]) > dist2(hand[pip], hand[wrist]) * 1.14;
  }

  function classifyHandGesture(hands, velocityNorm, faceTouch) {
    if (faceTouch) return { label: "Face Touch", tone: "warn", code: "face-touch" };
    if (!hands || !hands.length) {
      return velocityNorm < 0.06
        ? { label: "Anchor / Idle", tone: "neutral", code: "anchor" }
        : { label: "Out-of-Frame Motion", tone: "warn", code: "off-frame" };
    }

    // Two-hand steeple check (composed authority pose)
    if (hands.length >= 2 && hands[0][8] && hands[1][8] && hands[0][0] && hands[1][0]) {
      const tipGap = dist2(hands[0][8], hands[1][8]);
      const wristGap = dist2(hands[0][0], hands[1][0]);
      if (tipGap < 0.09 && wristGap < 0.24 && velocityNorm < 0.28) {
        return { label: "Steeple · Authority", tone: "good", code: "steeple" };
      }
    }

    let openCount = 0;
    let pointCount = 0;
    let closedCount = 0;
    for (const h of hands) {
      if (!h || h.length < 21) continue;
      const idx = isFingerExtended(h, 8, 6, 0);
      const mid = isFingerExtended(h, 12, 10, 0);
      const rng = isFingerExtended(h, 16, 14, 0);
      const pnk = isFingerExtended(h, 20, 18, 0);
      const extSum = (idx ? 1 : 0) + (mid ? 1 : 0) + (rng ? 1 : 0) + (pnk ? 1 : 0);
      if (extSum >= 4) openCount += 1;
      else if (idx && !mid && !rng && !pnk) pointCount += 1;
      else if (extSum <= 1) closedCount += 1;
    }

    if (openCount >= 2) return { label: "Open Palms · Trust", tone: "good", code: "open-both" };
    if (openCount === 1) return { label: "Open Palm · Explaining", tone: "good", code: "open-one" };
    if (pointCount >= 1) return { label: "Directive Point", tone: "mid", code: "point" };
    if (closedCount >= 1 && velocityNorm > 0.35) return { label: "Emphatic Beat", tone: "good", code: "beat" };
    if (closedCount >= 2) return { label: "Closed / Guarded", tone: "warn", code: "guarded" };
    return { label: "Conversational Arc", tone: "good", code: "conversational" };
  }

  /* ---------- 6. Multi-Modal Confidence & "Ready to Pitch?" Verdict ---------- */
  function computeReadinessVerdict(metrics) {
    const {
      overallScore,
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
      criticalCount,
      redCount,
    } = metrics;

    const prosodyScore = prosody?.prosodyScore ?? 76;
    const calmnessScore = Math.round(
      clamp(
        100 - faceTouchCount * 12 - (blinkRate > 30 ? (blinkRate - 30) * 1.4 : 0) - (blinkRate > 0 && blinkRate < 6 ? 8 : 0),
        30,
        100
      )
    );

    // Weighted Executive Confidence Index (multi-modal research fusion)
    const confidenceIndex = Math.round(
      clamp(
        0.22 * eyeAvg +
          0.18 * postureScore +
          0.16 * prosodyScore +
          0.14 * opennessAvg +
          0.12 * fluencyAvg +
          0.10 * syncScore +
          0.08 * calmnessScore,
        15,
        100
      )
    );

    // Transparent Investor-Readiness Gate Checklist
    const gates = [
      { id: "gaze", label: "Eye & Iris Gaze Lock", pass: eyeAvg >= 74, value: `${eyeAvg}%`, target: "≥ 74%" },
      { id: "spine", label: "Spine & Posture Alignment", pass: spineAvg <= 11 && forwardHeadAvg <= 18, value: `${spineAvg}° lean`, target: "≤ 11°" },
      { id: "prosody", label: "Vocal Prosody & Expressiveness", pass: prosodyScore >= 72, value: prosody?.intonationLabel || "Balanced", target: "Dynamic F0" },
      { id: "fillers", label: "Filler & Speech Clarity", pass: fillerRate <= 3.5, value: `${fillerRate.toFixed(1)}/100w`, target: "≤ 3.5" },
      { id: "sync", label: "Speech-to-Gesture Sync", pass: syncScore >= 65, value: `${syncScore}%`, target: "≥ 65%" },
      { id: "time", label: "Time Efficiency", pass: efficiency >= 70, value: `${efficiency}%`, target: "≥ 70%" },
    ];
    const passedCount = gates.filter((g) => g.pass).length;

    let status = "NEEDS REHEARSAL";
    let tone = "low";
    let headline = "Hold off on the live room — run 2 targeted drills first.";
    if (criticalCount === 0 && redCount <= 1 && overallScore >= 80 && confidenceIndex >= 76 && passedCount >= 5) {
      status = "READY TO PITCH";
      tone = "good";
      headline = "Green light! You show executive presence, eye contact, and vocal conviction ready for investors.";
    } else if (criticalCount === 0 && overallScore >= 66 && confidenceIndex >= 64 && passedCount >= 3) {
      status = "ALMOST READY";
      tone = "mid";
      headline = "Very close — tighten 1 or 2 flagged gates below and do one final polish run.";
    }

    // Build concrete speaking method upgrade notes
    const speakingMethodTips = [];
    if (prosody && prosody.pitchStdSt < 1.35 && prosody.voicedSamples >= 8) {
      speakingMethodTips.push("Break monotone delivery: lift pitch by 2–3 semitones on key metrics and drop softly on conclusions.");
    } else if (prosody && prosody.pitchStdSt > 4.3) {
      speakingMethodTips.push("Ground your vocal melody slightly on serious proof points so authority sounds steady.");
    }
    if (wpm > 175) speakingMethodTips.push(`Slow cadence from ${wpm} WPM toward 135–160 WPM with 1-second silent pauses after numbers.`);
    else if (wpm > 0 && wpm < 108) speakingMethodTips.push(`Raise vocal energy from ${wpm} WPM toward 125–155 WPM to sustain audience momentum.`);
    if (fillerRate > 3.5) speakingMethodTips.push("Use the silent-pause replacement method: close your mouth for 0.8s instead of saying 'um/uh/like'.");
    if (openPalmRatio < 0.25) speakingMethodTips.push("Show open palms inside the chest box on your hook and ask — open palms measurably lift perceived trust.");
    if (forwardHeadAvg > 16) speakingMethodTips.push("Tuck your chin slightly and align your ears over shoulders to open your diaphragm for richer resonance.");
    if (!speakingMethodTips.length) {
      speakingMethodTips.push("Maintain your vocal-gesture rhythm and hold a 2-second silent eye-contact lock after your closing ask.");
    }

    return {
      status,
      tone,
      headline,
      confidenceIndex,
      calmnessScore,
      prosodyScore,
      passedCount,
      totalGates: gates.length,
      gates,
      speakingMethodTips,
    };
  }

  const api = {
    OneEuroFilter,
    estimatePitchHz,
    analyzeProsodyFrame,
    summarizeProsody,
    computeKinematics,
    computeFaceGaze,
    classifyHandGesture,
    computeReadinessVerdict,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  root.AevlysScience = api;
})(typeof window !== "undefined" ? window : globalThis);
