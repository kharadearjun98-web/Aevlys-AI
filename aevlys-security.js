import { initializeApp } from "https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  getCountFromServer,
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";

const BOOTSTRAP_ADMIN_EMAIL = "arjunkharade242@gmail.com";
const IDB_NAME = "aevlys-e2e-keystore-v1";
const IDB_STORE = "keys";
const MAX_DISPLAY_NAME = 80;
const MAX_REASON = 500;
const MAX_SUMMARY = 240;
const MAX_BANNER = 400;

const OperationType = Object.freeze({
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write",
});

const state = {
  ready: false,
  initAuthPromise: null,
  googleClientId: null,
  gsiReady: false,
  app: null,
  db: null,
  auth: null,
  firebaseConfig: null,
  user: null,
  localAccount: null,
  serverSessionToken: null,
  guestMode: false,
  isAdmin: false,
  userStatus: "active",
  settings: null,
  keyPair: null,
  publicJwk: null,
  fingerprint: "",
  vaultKey: null,
  vaultFingerprint: "",
  discoverableUsers: [],
  activePeer: null,
  activeThreadId: null,
  activePeerKey: null,
  pitches: [],
  userLogs: [],
  userDeletions: [],
  adminUsers: [],
  adminAdmins: new Set(),
  adminDeletions: [],
  adminLogs: [],
  platformConfig: null,
  unsubMessages: null,
};

const $ = (sel) => document.querySelector(sel);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function clearNode(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

function safeId(prefix) {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

function clampText(val, maxLen, fallback = "") {
  const s = String(val ?? "").trim();
  if (!s) return fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function formatTime(ts) {
  if (!ts) return "Just now";
  try {
    const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
    if (Number.isNaN(d.getTime())) return "Just now";
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "Just now";
  }
}

function b64UrlEncode(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function deriveFieldIv(baseIvBytes, fieldByte) {
  const copy = new Uint8Array(baseIvBytes.length);
  copy.set(baseIvBytes);
  copy[0] ^= fieldByte;
  return copy;
}

function showPrivacyBanner(message, tone = "info") {
  const box = $("#sec-toast");
  if (!box) return;
  box.textContent = message;
  box.dataset.tone = tone;
  box.hidden = false;
  clearTimeout(showPrivacyBanner._timer);
  showPrivacyBanner._timer = setTimeout(() => {
    box.hidden = true;
  }, 5500);
}

function handleFirestoreError(error, operationType, path, silent = false) {
  const u = state.auth?.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: u?.uid || null,
      email: u?.email || null,
      emailVerified: Boolean(u?.emailVerified),
      isAnonymous: Boolean(u?.isAnonymous),
      tenantId: u?.tenantId || null,
      providerInfo: (u?.providerData || []).map((p) => ({
        providerId: p.providerId,
        displayName: p.displayName,
        email: p.email,
        photoUrl: p.photoURL,
      })),
    },
    operationType,
    path,
  };
  if (silent) {
    console.warn("Firestore sync note:", errInfo.operationType, errInfo.path, errInfo.error);
    return errInfo;
  }
  console.error("Firestore Error:", JSON.stringify(errInfo));
  const msg = errInfo.error;
  if (msg.includes("Quota exceeded")) {
    showPrivacyBanner(
      "Daily free database quota reached. It resets at midnight Pacific time.",
      "error"
    );
  } else if (msg.toLowerCase().includes("permission")) {
    showPrivacyBanner("Access denied by Aevlys privacy rules for that action.", "error");
  } else {
    showPrivacyBanner(`Security sync error: ${msg}`, "error");
  }
  return errInfo;
}

async function testConnection() {
  if (!state.db) return;
  try {
    await getDocFromServer(doc(state.db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.warn("Cloud database offline; running cleanly with local fallback.");
    }
  }
}

/* ---------- IndexedDB Local Keystore (with Memory Fallback for Private/WebView) ---------- */
const memKeyStore = new Map();

function openKeyStore() {
  return new Promise((resolve, reject) => {
    try {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

async function idbGet(key) {
  try {
    const idb = await openKeyStore();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || memKeyStore.get(key) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return memKeyStore.get(key) || null;
  }
}

async function idbSet(key, value) {
  memKeyStore.set(key, value);
  try {
    const idb = await openKeyStore();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, "readwrite");
      const req = tx.objectStore(IDB_STORE).put(value, key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return true;
  }
}

async function idbDelete(key) {
  memKeyStore.delete(key);
  try {
    const idb = await openKeyStore();
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, "readwrite");
      const req = tx.objectStore(IDB_STORE).delete(key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return true;
  }
}

async function sha256Bytes(text) {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return new Uint8Array(digest);
}

async function computeKeyFingerprint(jwk) {
  const canonical = `${jwk.kty}|${jwk.crv}|${jwk.x}|${jwk.y}`;
  const bytes = await sha256Bytes(canonical);
  const hex = Array.from(bytes.slice(0, 12), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return hex.match(/.{1,4}/g).join("-");
}

async function computeVaultFingerprint(rawTag) {
  const bytes = await sha256Bytes(`vault|${rawTag}`);
  const hex = Array.from(bytes.slice(0, 10), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return `AES-${hex.match(/.{1,4}/g).join("-")}`;
}

async function computeSafetyNumber(jwkA, jwkB) {
  const canonA = `${jwkA.kty}|${jwkA.crv}|${jwkA.x}|${jwkA.y}`;
  const canonB = `${jwkB.kty}|${jwkB.crv}|${jwkB.x}|${jwkB.y}`;
  const combined = [canonA, canonB].sort().join("::");
  const hash1 = await sha256Bytes(combined);
  const hash2 = await sha256Bytes(`${combined}::aevlys-v1`);
  const all = new Uint8Array(hash1.length + hash2.length);
  all.set(hash1, 0);
  all.set(hash2, hash1.length);
  const groups = [];
  for (let i = 0; i < 12; i += 1) {
    const offset = i * 4;
    const val =
      ((all[offset] << 24) |
        (all[offset + 1] << 16) |
        (all[offset + 2] << 8) |
        all[offset + 3]) >>>
      0;
    groups.push(String(val % 100000).padStart(5, "0"));
  }
  return groups.join(" ");
}

async function ensureLocalKeys(uid, forceRotate = false) {
  const ecdhSlot = `ecdh_${uid}`;
  const vaultSlot = `vault_${uid}`;

  let storedEcdh = forceRotate ? null : await idbGet(ecdhSlot);
  if (!storedEcdh?.keyPair) {
    const keyPair = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveKey"]
    );
    const pubJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
    const cleanJwk = { kty: "EC", crv: "P-256", x: pubJwk.x, y: pubJwk.y };
    const fingerprint = await computeKeyFingerprint(cleanJwk);
    storedEcdh = { keyPair, publicJwk: cleanJwk, fingerprint };
    await idbSet(ecdhSlot, storedEcdh);
  }
  state.keyPair = storedEcdh.keyPair;
  state.publicJwk = storedEcdh.publicJwk;
  state.fingerprint = storedEcdh.fingerprint;

  let storedVault = await idbGet(vaultSlot);
  if (!storedVault?.key) {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    const tag = safeId("vk");
    const fingerprint = await computeVaultFingerprint(tag);
    storedVault = { key, fingerprint };
    await idbSet(vaultSlot, storedVault);
  }
  state.vaultKey = storedVault.key;
  state.vaultFingerprint = storedVault.fingerprint;
}

async function encryptVaultPitch(title, body) {
  const baseIv = new Uint8Array(12);
  crypto.getRandomValues(baseIv);
  const enc = new TextEncoder();
  const titleBuf = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: deriveFieldIv(baseIv, 0xa5),
      additionalData: enc.encode("title"),
    },
    state.vaultKey,
    enc.encode(title)
  );
  const bodyBuf = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: deriveFieldIv(baseIv, 0x5a),
      additionalData: enc.encode("body"),
    },
    state.vaultKey,
    enc.encode(body)
  );
  return {
    titleCipher: b64UrlEncode(titleBuf),
    bodyCipher: b64UrlEncode(bodyBuf),
    iv: b64UrlEncode(baseIv),
  };
}

async function decryptVaultPitch(pitch) {
  const baseIv = b64UrlDecode(pitch.iv);
  const dec = new TextDecoder();
  const enc = new TextEncoder();
  const titlePlain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: deriveFieldIv(baseIv, 0xa5),
      additionalData: enc.encode("title"),
    },
    state.vaultKey,
    b64UrlDecode(pitch.titleCipher)
  );
  const bodyPlain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: deriveFieldIv(baseIv, 0x5a),
      additionalData: enc.encode("body"),
    },
    state.vaultKey,
    b64UrlDecode(pitch.bodyCipher)
  );
  return {
    title: dec.decode(titlePlain),
    body: dec.decode(bodyPlain),
  };
}

async function derivePeerSharedKey(peerJwk) {
  const imported = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: peerJwk.x, y: peerJwk.y },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  return crypto.subtle.deriveKey(
    { name: "ECDH", public: imported },
    state.keyPair.privateKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptChatMessage(peerJwk, plaintext) {
  const sharedKey = await derivePeerSharedKey(peerJwk);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    sharedKey,
    new TextEncoder().encode(plaintext)
  );
  return {
    ciphertext: b64UrlEncode(cipherBuf),
    iv: b64UrlEncode(iv),
  };
}

async function decryptChatMessage(peerJwk, ciphertext, ivStr) {
  const sharedKey = await derivePeerSharedKey(peerJwk);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64UrlDecode(ivStr) },
    sharedKey,
    b64UrlDecode(ciphertext)
  );
  return new TextDecoder().decode(plainBuf);
}

/* ---------- Active User & Universal Local Privacy Store (Works for Everyone) ---------- */
function activeUserInfo() {
  if (state.user) {
    return {
      uid: state.user.uid,
      email: state.user.email || "",
      displayName: clampText(state.user.displayName || state.user.email?.split("@")[0], MAX_DISPLAY_NAME, "Aevlys Speaker"),
      isCloud: true,
    };
  }
  if (state.localAccount) {
    return {
      uid: state.localAccount.uid,
      email: state.localAccount.email || "",
      displayName: clampText(state.localAccount.displayName || state.localAccount.email?.split("@")[0], MAX_DISPLAY_NAME, "Speaker"),
      isCloud: false,
    };
  }
  if (state.guestMode) {
    return {
      uid: "guest_local",
      email: "local-session",
      displayName: "Guest Speaker",
      isCloud: false,
    };
  }
  return null;
}

function readLocalJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJson(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota/private-mode storage errors
  }
}

function defaultPrivacySettings(uid) {
  return {
    uid,
    consentVoiceAnalysis: true,
    consentCloudSync: Boolean(state.user),
    consentCoachSharing: false,
    consentAiTraining: false,
    localOnlyMode: !state.user,
    e2eEnabled: true,
    retentionPolicy: "30d",
    createdAt: null,
    updatedAt: null,
  };
}

let localSandboxPeer = null;
async function ensureLocalSandboxPeer() {
  if (localSandboxPeer) return localSandboxPeer;
  const kp = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveKey"]
  );
  const pub = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const cleanJwk = { kty: "EC", crv: "P-256", x: pub.x, y: pub.y };
  const fp = await computeKeyFingerprint(cleanJwk);
  localSandboxPeer = {
    uid: "local_coach_sandbox",
    displayName: "Private Coach Vault (On-Device E2E)",
    kty: "EC",
    crv: "P-256",
    x: cleanJwk.x,
    y: cleanJwk.y,
    fingerprint: fp,
    discoverable: true,
    localOnly: true,
  };
  return localSandboxPeer;
}

/* ---------- Audit Log Helper ---------- */
async function logAudit(eventType, layer, summary, silent = false) {
  const actor = activeUserInfo();
  if (!actor) return;
  const logId = safeId("log");
  const cleanSummary = clampText(summary, MAX_SUMMARY, eventType);

  if (!actor.isCloud || !state.db) {
    const key = `aevlys_audit_${actor.uid}`;
    const existing = readLocalJson(key, []);
    existing.unshift({
      logId,
      actorId: actor.uid,
      eventType,
      layer,
      summary: cleanSummary,
      createdAt: new Date().toISOString(),
    });
    writeLocalJson(key, existing.slice(0, 40));
    state.userLogs = existing.slice(0, 25);
    return;
  }

  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(state.db, "auditLogs", logId), {
      logId,
      actorId: state.user.uid,
      eventType,
      layer,
      summary: cleanSummary,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path, silent);
  }
}

/* ---------- Bootstrap Profile / Settings / Public Key / Admin Check ---------- */
async function checkAdminStatus(user) {
  if (!user || !user.emailVerified) return false;
  if (user.email && user.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(state.db, "admins", user.uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path, true);
    return false;
  }
}

async function ensureUserRecords(user) {
  const uid = user.uid;
  const displayName = clampText(user.displayName || user.email?.split("@")[0], MAX_DISPLAY_NAME, "Aevlys Speaker");

  // 1. Public profile (non-PII)
  const profileRef = doc(state.db, "users", uid);
  try {
    const snap = await getDoc(profileRef);
    if (!snap.exists()) {
      await setDoc(profileRef, {
        uid,
        displayName,
        role: "user",
        status: "active",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      state.userStatus = "active";
    } else {
      state.userStatus = snap.data().status || "active";
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`, true);
  }

  // 2. Isolated PII doc (/users/{uid}/private/info)
  if (user.email) {
    const piiRef = doc(state.db, "users", uid, "private", "info");
    try {
      const piiSnap = await getDoc(piiRef);
      if (!piiSnap.exists()) {
        await setDoc(piiRef, {
          uid,
          email: clampText(user.email, 254),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/info`, true);
    }
  }

  // 3. Layer 3 Privacy Settings (strict privacy-by-default: AI training OFF)
  const settingsRef = doc(state.db, "userSettings", uid);
  try {
    const sSnap = await getDoc(settingsRef);
    if (!sSnap.exists()) {
      const defaults = {
        uid,
        consentVoiceAnalysis: true,
        consentCloudSync: true,
        consentCoachSharing: false,
        consentAiTraining: false,
        localOnlyMode: false,
        e2eEnabled: true,
        retentionPolicy: "30d",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(settingsRef, defaults);
      state.settings = { ...defaults, createdAt: null, updatedAt: null };
    } else {
      state.settings = sSnap.data();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userSettings/${uid}`, true);
  }

  // 4. Local E2E keys + public key directory entry (opt-in discoverable)
  try {
    await ensureLocalKeys(uid, false);
    await publishPublicKey(displayName, undefined, true);
  } catch (err) {
    console.warn("Local key setup note:", err?.message || err);
  }
}

async function publishPublicKey(displayNameOverride, discoverableOverride, silent = false) {
  if (!state.user || !state.publicJwk) return;
  const uid = state.user.uid;
  const ref = doc(state.db, "publicKeys", uid);
  const name = clampText(
    displayNameOverride || state.user.displayName || state.user.email?.split("@")[0],
    MAX_DISPLAY_NAME,
    "Aevlys Speaker"
  );
  try {
    const snap = await getDoc(ref);
    const discoverable =
      discoverableOverride !== undefined
        ? Boolean(discoverableOverride)
        : snap.exists()
        ? Boolean(snap.data().discoverable)
        : true;
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        displayName: name,
        kty: "EC",
        crv: "P-256",
        x: state.publicJwk.x,
        y: state.publicJwk.y,
        fingerprint: state.fingerprint,
        discoverable,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: name,
        kty: "EC",
        crv: "P-256",
        x: state.publicJwk.x,
        y: state.publicJwk.y,
        fingerprint: state.fingerprint,
        discoverable,
        updatedAt: serverTimestamp(),
      });
    }
    state.discoverableSelf = discoverable;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `publicKeys/${uid}`, silent);
  }
}

/* ---------- Data Loaders ---------- */
async function loadPlatformConfig() {
  if (!state.user || !state.db) return;
  try {
    const snap = await getDoc(doc(state.db, "platformConfig", "main"));
    state.platformConfig = snap.exists() ? snap.data() : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, "platformConfig/main", true);
  }
  renderGlobalPrivacyBanner();
  renderAdminConfigForm();
}

async function loadUserDashboardData() {
  const actor = activeUserInfo();
  if (!actor) return;
  const uid = actor.uid;

  // Always guarantee real on-device ECDH P-256 & AES-256-GCM keys for EVERY user!
  try {
    await ensureLocalKeys(uid, false);
  } catch (err) {
    console.warn("Key generation note:", err?.message || err);
  }

  if (!actor.isCloud || !state.db) {
    state.settings = readLocalJson(`aevlys_prefs_${uid}`, null) || defaultPrivacySettings(uid);
    state.discoverableSelf = Boolean(readLocalJson(`aevlys_disc_${uid}`, true));
    state.pitches = readLocalJson(`aevlys_vault_${uid}`, []);
    state.userLogs = readLocalJson(`aevlys_audit_${uid}`, []);
    state.userDeletions = readLocalJson(`aevlys_dels_${uid}`, []);
    state.userStatus = "active";
    try {
      const peer = await ensureLocalSandboxPeer();
      state.discoverableUsers = [peer];
    } catch {
      state.discoverableUsers = [];
    }
    await renderUserDashboard();
    return;
  }

  // Encrypted pitches (Google Cloud Firestore)
  try {
    const q = query(
      collection(state.db, "encryptedPitches"),
      where("ownerId", "==", uid),
      orderBy("updatedAt", "desc"),
      limit(30)
    );
    const snap = await getDocs(q);
    state.pitches = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch {
    try {
      const qFallback = query(
        collection(state.db, "encryptedPitches"),
        where("ownerId", "==", uid),
        limit(30)
      );
      const snap = await getDocs(qFallback);
      state.pitches = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
    } catch (err2) {
      handleFirestoreError(err2, OperationType.LIST, "encryptedPitches", true);
    }
  }

  // Discoverable E2E contacts
  try {
    const q = query(
      collection(state.db, "publicKeys"),
      where("discoverable", "==", true),
      limit(50)
    );
    const snap = await getDocs(q);
    state.discoverableUsers = snap.docs
      .map((d) => d.data())
      .filter((k) => k.uid !== uid);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "publicKeys", true);
  }
  if (!state.discoverableUsers.length) {
    try {
      state.discoverableUsers = [await ensureLocalSandboxPeer()];
    } catch {
      // ignore
    }
  }

  // User's own audit logs
  try {
    const q = query(
      collection(state.db, "auditLogs"),
      where("actorId", "==", uid),
      limit(25)
    );
    const snap = await getDocs(q);
    state.userLogs = snap.docs
      .map((d) => d.data())
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "auditLogs", true);
  }

  // User's own deletion requests
  try {
    const q = query(
      collection(state.db, "deletionRequests"),
      where("userId", "==", uid),
      limit(20)
    );
    const snap = await getDocs(q);
    state.userDeletions = snap.docs
      .map((d) => d.data())
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "deletionRequests", true);
  }

  await renderUserDashboard();
}

async function loadAdminDashboardData() {
  if (!state.user || !state.isAdmin || !state.db) return;

  // Users
  try {
    const q = query(collection(state.db, "users"), limit(50));
    const snap = await getDocs(q);
    state.adminUsers = snap.docs.map((d) => d.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "users");
  }

  // Admins
  try {
    const q = query(collection(state.db, "admins"), limit(50));
    const snap = await getDocs(q);
    state.adminAdmins = new Set(snap.docs.map((d) => d.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "admins");
  }

  // Deletion requests
  try {
    const q = query(collection(state.db, "deletionRequests"), limit(50));
    const snap = await getDocs(q);
    state.adminDeletions = snap.docs
      .map((d) => d.data())
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "deletionRequests");
  }

  // Audit logs
  try {
    const q = query(collection(state.db, "auditLogs"), limit(50));
    const snap = await getDocs(q);
    state.adminLogs = snap.docs
      .map((d) => d.data())
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "auditLogs");
  }

  // Server-side KPI counts (cost-efficient)
  let totalUsers = state.adminUsers.length;
  let pendingDeletions = state.adminDeletions.filter((r) => r.status === "pending").length;
  let totalLogs = state.adminLogs.length;
  try {
    const [uCnt, dCnt, lCnt] = await Promise.all([
      getCountFromServer(collection(state.db, "users")),
      getCountFromServer(query(collection(state.db, "deletionRequests"), where("status", "==", "pending"))),
      getCountFromServer(collection(state.db, "auditLogs")),
    ]);
    totalUsers = uCnt.data().count;
    pendingDeletions = dCnt.data().count;
    totalLogs = lCnt.data().count;
  } catch {
    // Fallback to loaded slice counts
  }

  renderAdminDashboard({ totalUsers, pendingDeletions, totalLogs });
}

/* ---------- Rendering: Auth Bar & Navigation ---------- */
function renderAuthHeader() {
  const signInBtn = $("#auth-signin-btn");
  const accountChip = $("#auth-account-chip");
  const userNameEl = $("#auth-user-name");
  const roleBadge = $("#auth-role-badge");
  const adminNavBtn = $("#nav-admin-btn");
  const userGate = $("#user-dash-gate");
  const userContent = $("#user-dash-content");
  const adminGate = $("#admin-dash-gate");
  const adminContent = $("#admin-dash-content");

  const signedIn = Boolean(state.user);
  const deviceUser = !signedIn ? state.localAccount : null;
  const hasAccess = signedIn || Boolean(deviceUser) || state.guestMode;

  if (signInBtn) signInBtn.hidden = hasAccess;
  if (accountChip) accountChip.hidden = !hasAccess;
  if (userNameEl && signedIn) {
    userNameEl.textContent = clampText(
      state.user.displayName || state.user.email?.split("@")[0],
      28,
      "Account"
    );
  } else if (userNameEl && deviceUser) {
    userNameEl.textContent = clampText(
      deviceUser.displayName || deviceUser.email?.split("@")[0],
      28,
      "User"
    );
  } else if (userNameEl && state.guestMode) {
    userNameEl.textContent = "Guest Practice";
  }
  if (roleBadge) {
    if (signedIn && state.isAdmin) {
      roleBadge.textContent = "ADMIN";
      roleBadge.dataset.role = "admin";
    } else if (signedIn || deviceUser) {
      roleBadge.textContent = "USER";
      roleBadge.dataset.role = "user";
    } else {
      roleBadge.textContent = "GUEST";
      roleBadge.dataset.role = "guest";
    }
  }
  const signOutBtn = $("#auth-signout-btn");
  if (signOutBtn) {
    signOutBtn.textContent = signedIn || deviceUser ? "Sign out" : "Sign in";
  }
  const uGoogleBtn = $("#u-google-sync-btn");
  if (uGoogleBtn) {
    uGoogleBtn.hidden = signedIn || deviceUser?.mode === "server_google";
  }
  const uIdent = $("#u-signed-in-identity");
  if (uIdent) {
    if (signedIn) {
      const label = clampText(state.user.displayName || state.user.email?.split("@")[0], 40, "Google User");
      uIdent.textContent = `Signed in with Google · ${label}${state.user.email ? ` (${state.user.email})` : ""} · Cloud Sync Active`;
      uIdent.hidden = false;
    } else if (deviceUser?.mode === "server_google") {
      uIdent.textContent = `Signed in with Google · ${deviceUser.displayName || "User"}${deviceUser.email ? ` (${deviceUser.email})` : ""}`;
      uIdent.hidden = false;
    } else if (deviceUser) {
      uIdent.textContent = `Signed in with Email · ${deviceUser.displayName || "User"}${deviceUser.email ? ` (${deviceUser.email})` : ""}`;
      uIdent.hidden = false;
    } else if (state.guestMode) {
      uIdent.textContent = "Instant Access Session · All studios & on-device encryption active.";
      uIdent.hidden = false;
    } else {
      uIdent.hidden = true;
    }
  }
  if (adminNavBtn) adminNavBtn.hidden = !(signedIn && state.isAdmin);

  const userGateDesc = $("#user-gate-desc");
  if (userGateDesc) {
    userGateDesc.textContent = deviceUser
      ? `Welcome, ${deviceUser.displayName || deviceUser.email}! You are signed in (${deviceUser.email}) and every speaking, video & avatar studio is unlocked and ready right now.`
      : "Every Voice DNA, Video & Voice Pitch Studio, and Avatar Arena tool is unlocked and ready for you — no activation required.";
  }

  if (userGate) userGate.hidden = hasAccess;
  if (userContent) userContent.hidden = !hasAccess;

  // Strictly lock Admin Console to verified owner/allowlisted Admin accounts only
  if (adminGate) adminGate.hidden = signedIn && state.isAdmin;
  if (adminContent) adminContent.hidden = !(signedIn && state.isAdmin);
}

function renderGlobalPrivacyBanner() {
  const bar = $("#global-privacy-banner");
  const textEl = $("#global-privacy-banner-text");
  if (!bar || !textEl) return;
  if (state.user && state.platformConfig?.privacyBannerText) {
    textEl.textContent = state.platformConfig.privacyBannerText;
    bar.hidden = false;
  } else {
    bar.hidden = true;
  }
}

/* ---------- Rendering: User Dashboard ---------- */
async function renderUserDashboard() {
  // Fingerprints
  const ecdhFp = $("#u-ecdh-fp");
  if (ecdhFp) ecdhFp.textContent = state.fingerprint || "Generating…";
  const vaultFp = $("#u-vault-fp");
  if (vaultFp) vaultFp.textContent = state.vaultFingerprint || "Generating…";

  const statusPill = $("#u-account-status");
  if (statusPill) {
    statusPill.textContent = state.userStatus === "suspended" ? "Suspended" : "Active";
    statusPill.className = `badge ${state.userStatus === "suspended" ? "low" : "good"}`;
  }

  // Layer 3 Privacy controls
  if (state.settings) {
    const map = [
      ["#opt-voice-analysis", "consentVoiceAnalysis"],
      ["#opt-cloud-sync", "consentCloudSync"],
      ["#opt-coach-sharing", "consentCoachSharing"],
      ["#opt-ai-training", "consentAiTraining"],
      ["#opt-local-only", "localOnlyMode"],
      ["#opt-e2e-enabled", "e2eEnabled"],
    ];
    for (const [sel, field] of map) {
      const input = $(sel);
      if (input) input.checked = Boolean(state.settings[field]);
    }
    const retSel = $("#opt-retention");
    if (retSel) retSel.value = state.settings.retentionPolicy || "30d";
  }
  const discInput = $("#opt-discoverable");
  if (discInput) discInput.checked = state.discoverableSelf !== false;

  // Encrypted Pitch Vault list
  const pitchList = $("#vault-list");
  if (pitchList) {
    clearNode(pitchList);
    if (!state.pitches.length) {
      pitchList.appendChild(
        el("p", "empty-note", "No encrypted pitches yet. Save one above to store AES-256-GCM ciphertext in your zero-knowledge vault.")
      );
    } else {
      for (const pitch of state.pitches) {
        const card = el("div", "sec-item-card");
        const head = el("div", "flex items-center justify-between gap-2 flex-wrap");
        const titleEl = el("div", "card-title", "Decrypting locally…");
        const meta = el("span", "mono meta-note", `${pitch.algorithm} · ${pitch.wordCount} words · ${formatTime(pitch.updatedAt)}`);
        head.append(titleEl, meta);

        const bodyEl = el("p", "metric-note mt-2 sec-pre");
        const cipherDetails = el("details", "mt-2");
        const sum = el("summary", "meta-note cursor-pointer", "Inspect stored ciphertext (what Firestore sees)");
        const cipherBox = el(
          "pre",
          "sec-cipher-box mt-2",
          `titleCipher: ${pitch.titleCipher}\nbodyCipher: ${pitch.bodyCipher.slice(0, 140)}${pitch.bodyCipher.length > 140 ? "…" : ""}\niv: ${pitch.iv}\nkeyFingerprint: ${pitch.keyFingerprint}`
        );
        cipherDetails.append(sum, cipherBox);

        const actions = el("div", "flex gap-2 mt-3 flex-wrap");
        const delBtn = el("button", "btn btn-ghost btn-sm", "Delete permanently");
        delBtn.type = "button";
        delBtn.addEventListener("click", () => deleteVaultPitch(pitch.pitchId));
        actions.appendChild(delBtn);

        card.append(head, bodyEl, cipherDetails, actions);
        pitchList.appendChild(card);

        try {
          const decrypted = await decryptVaultPitch(pitch);
          titleEl.textContent = decrypted.title;
          bodyEl.textContent = decrypted.body;
        } catch {
          titleEl.textContent = "Encrypted pitch (locked to another device key)";
          bodyEl.textContent = "Your current browser does not hold the AES-256-GCM key used when this item was sealed.";
        }
      }
    }
  }

  // E2E Chat contacts
  const peerSel = $("#chat-peer-select");
  if (peerSel) {
    const prev = peerSel.value;
    clearNode(peerSel);
    const placeholder = el("option", "", state.discoverableUsers.length ? "Select a verified contact…" : "No other discoverable contacts yet");
    placeholder.value = "";
    peerSel.appendChild(placeholder);
    for (const peer of state.discoverableUsers) {
      const opt = el("option", "", `${peer.displayName} (${peer.fingerprint.slice(0, 9)}…)`);
      opt.value = peer.uid;
      peerSel.appendChild(opt);
    }
    if (prev && state.discoverableUsers.some((u) => u.uid === prev)) {
      peerSel.value = prev;
    }
  }

  // User's Deletion Requests
  const delList = $("#u-deletion-list");
  if (delList) {
    clearNode(delList);
    if (!state.userDeletions.length) {
      delList.appendChild(el("p", "empty-note", "No deletion requests submitted."));
    } else {
      for (const req of state.userDeletions) {
        const row = el("div", "hist-row");
        const top = el("div", "flex items-center justify-between gap-2 flex-wrap");
        top.append(
          el("span", "hist-name", `Scope: ${req.scope.replace(/_/g, " ")}`),
          el("span", `badge ${req.status === "completed" ? "good" : req.status === "approved" ? "mid" : "low"}`, req.status)
        );
        row.append(top, el("span", "hist-meta", `${req.reason || "User-initiated GDPR request"} · ${formatTime(req.createdAt)}`));
        delList.appendChild(row);
      }
    }
  }

  // User's Audit Logs
  const logList = $("#u-audit-list");
  if (logList) {
    clearNode(logList);
    if (!state.userLogs.length) {
      logList.appendChild(el("p", "empty-note", "No security events recorded yet."));
    } else {
      for (const item of state.userLogs.slice(0, 12)) {
        const row = el("div", "hist-row");
        row.append(
          el("span", "hist-name", item.summary),
          el("span", "hist-meta", `${item.layer.replace(/_/g, " ")} · ${item.eventType} · ${formatTime(item.createdAt)}`)
        );
        logList.appendChild(row);
      }
    }
  }
}

/* ---------- E2E Chat Logic ---------- */
function teardownChatListener() {
  if (typeof state.unsubMessages === "function") {
    state.unsubMessages();
    state.unsubMessages = null;
  }
}

async function selectChatPeer(peerUid) {
  teardownChatListener();
  const msgBox = $("#chat-messages");
  const safetyBox = $("#chat-safety-box");
  const safetyVal = $("#chat-safety-number");
  const sendBtn = $("#chat-send-btn");
  const actor = activeUserInfo();

  if (!peerUid || !actor) {
    state.activePeer = null;
    state.activeThreadId = null;
    state.activePeerKey = null;
    if (safetyBox) safetyBox.hidden = true;
    if (sendBtn) sendBtn.disabled = true;
    if (msgBox) {
      clearNode(msgBox);
      msgBox.appendChild(el("p", "empty-note", "Choose a contact to start a WhatsApp-style end-to-end encrypted thread."));
    }
    return;
  }

  const peer = state.discoverableUsers.find((u) => u.uid === peerUid);
  if (!peer) return;

  state.activePeer = peer;
  state.activePeerKey = { kty: peer.kty, crv: peer.crv, x: peer.x, y: peer.y };
  const [a, b] = [actor.uid, peer.uid].sort();
  state.activeThreadId = `${a}__${b}`;

  if (safetyBox && safetyVal && state.publicJwk) {
    safetyVal.textContent = await computeSafetyNumber(state.publicJwk, state.activePeerKey);
    safetyBox.hidden = false;
  }
  if (sendBtn) sendBtn.disabled = false;

  // On-device encrypted sandbox thread (works for everyone without requiring Firestore!)
  if (peer.localOnly || !actor.isCloud || !state.db) {
    const msgs = readLocalJson(`aevlys_chat_${state.activeThreadId}`, []);
    if (!msgBox) return;
    clearNode(msgBox);
    if (!msgs.length) {
      msgBox.appendChild(el("p", "empty-note", "Encrypted thread ready! Messages you send are encrypted in your browser with ECDH P-256 + AES-256-GCM."));
      return;
    }
    for (const m of msgs) {
      const bubble = el("div", "chat-bubble mine");
      const body = el("div", "chat-body", "Decrypting…");
      const meta = el("div", "chat-meta mono", `You · E2E · ${formatTime(m.createdAt)}`);
      bubble.append(body, meta);
      msgBox.appendChild(bubble);
      try {
        body.textContent = await decryptChatMessage(state.activePeerKey, m.ciphertext, m.iv);
      } catch {
        body.textContent = "[Encrypted in an earlier session key]";
      }
    }
    msgBox.scrollTop = msgBox.scrollHeight;
    return;
  }

  // Ensure parent thread document exists (participant-only Firestore cloud chat)
  const threadRef = doc(state.db, "encryptedThreads", state.activeThreadId);
  try {
    const snap = await getDoc(threadRef);
    if (!snap.exists()) {
      await setDoc(threadRef, {
        threadId: state.activeThreadId,
        participantA: a,
        participantB: b,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `encryptedThreads/${state.activeThreadId}`, true);
  }

  // Subscribe to bounded messages inside thread
  const msgsQ = query(
    collection(state.db, "encryptedThreads", state.activeThreadId, "messages"),
    orderBy("createdAt", "asc"),
    limit(100)
  );
  state.unsubMessages = onSnapshot(
    msgsQ,
    async (snap) => {
      if (!msgBox) return;
      clearNode(msgBox);
      if (snap.empty) {
        msgBox.appendChild(el("p", "empty-note", "Thread ready. All messages are encrypted in your browser before leaving your device."));
        return;
      }
      for (const docSnap of snap.docs) {
        const m = docSnap.data();
        const mine = m.senderId === state.user.uid;
        const bubble = el("div", `chat-bubble ${mine ? "mine" : "theirs"}`);
        const body = el("div", "chat-body", "Decrypting…");
        const meta = el("div", "chat-meta mono", `${mine ? "You" : peer.displayName} · E2E · ${formatTime(m.createdAt)}`);
        bubble.append(body, meta);
        msgBox.appendChild(bubble);
        try {
          body.textContent = await decryptChatMessage(state.activePeerKey, m.ciphertext, m.iv);
        } catch {
          body.textContent = "[Unable to decrypt — key may have rotated]";
        }
      }
      msgBox.scrollTop = msgBox.scrollHeight;
    },
    (error) => {
      handleFirestoreError(
        error,
        OperationType.LIST,
        `encryptedThreads/${state.activeThreadId}/messages`,
        true
      );
    }
  );
}

async function sendEncryptedMessage() {
  const input = $("#chat-input");
  const actor = activeUserInfo();
  if (!input || !actor || !state.activePeer || !state.activeThreadId) return;
  const text = input.value.trim();
  if (!text) return;

  const messageId = safeId("msg");
  try {
    const encrypted = await encryptChatMessage(state.activePeerKey, text.slice(0, 4000));
    if (state.activePeer.localOnly || !actor.isCloud || !state.db) {
      const key = `aevlys_chat_${state.activeThreadId}`;
      const msgs = readLocalJson(key, []);
      msgs.push({
        messageId,
        threadId: state.activeThreadId,
        senderId: actor.uid,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        algorithm: "ECDH-P256+AES-256-GCM",
        senderFingerprint: state.fingerprint,
        createdAt: new Date().toISOString(),
      });
      writeLocalJson(key, msgs.slice(-80));
      input.value = "";
      await logAudit("message_sent", "layer2_comms", "Sent E2E encrypted message (ECDH-P256+AES-256-GCM).", true);
      await selectChatPeer(state.activePeer.uid);
      return;
    }

    const path = `encryptedThreads/${state.activeThreadId}/messages/${messageId}`;
    await setDoc(doc(state.db, "encryptedThreads", state.activeThreadId, "messages", messageId), {
      messageId,
      threadId: state.activeThreadId,
      senderId: state.user.uid,
      recipientId: state.activePeer.uid,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      algorithm: "ECDH-P256+AES-256-GCM",
      senderFingerprint: state.fingerprint,
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(state.db, "encryptedThreads", state.activeThreadId), {
      updatedAt: serverTimestamp(),
    });
    input.value = "";
    await logAudit("message_sent", "layer2_comms", "Sent E2E encrypted message (ECDH-P256+AES-256-GCM).");
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, "encryptedThreads", true);
    showPrivacyBanner("Could not encrypt message right now.", "error");
  }
}

/* ---------- Vault & User Control Actions ---------- */
async function saveEncryptedPitch() {
  const titleIn = $("#vault-title");
  const bodyIn = $("#vault-body");
  const actor = activeUserInfo();
  if (!titleIn || !bodyIn || !actor) return;
  if (!state.vaultKey) await ensureLocalKeys(actor.uid, false);
  const title = clampText(titleIn.value, 160);
  const body = clampText(bodyIn.value, 10000);
  if (!title || !body) {
    showPrivacyBanner("Enter both a pitch title and body to encrypt and store.", "error");
    return;
  }

  const pitchId = safeId("pitch");
  const wordCount = Math.min(50000, Math.max(0, body.split(/\s+/).filter(Boolean).length));
  try {
    const encrypted = await encryptVaultPitch(title, body);
    const record = {
      pitchId,
      ownerId: actor.uid,
      titleCipher: encrypted.titleCipher,
      bodyCipher: encrypted.bodyCipher,
      iv: encrypted.iv,
      algorithm: "AES-256-GCM",
      keyFingerprint: state.vaultFingerprint,
      wordCount,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (!actor.isCloud || !state.db) {
      const key = `aevlys_vault_${actor.uid}`;
      const list = readLocalJson(key, []);
      list.unshift(record);
      writeLocalJson(key, list.slice(0, 50));
      titleIn.value = "";
      bodyIn.value = "";
      await logAudit("vault_saved", "layer1_security", `Sealed pitch in AES-256-GCM vault (${wordCount} words).`, true);
      showPrivacyBanner("Pitch encrypted with AES-256-GCM and saved securely in your vault!", "info");
      await loadUserDashboardData();
      return;
    }

    await setDoc(doc(state.db, "encryptedPitches", pitchId), {
      ...record,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    titleIn.value = "";
    bodyIn.value = "";
    await logAudit("vault_saved", "layer1_security", `Sealed pitch in AES-256-GCM vault (${wordCount} words).`);
    showPrivacyBanner("Pitch encrypted in your browser and sealed in Firestore.", "info");
    await loadUserDashboardData();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `encryptedPitches/${pitchId}`, !actor.isCloud);
  }
}

async function deleteVaultPitch(pitchId) {
  const actor = activeUserInfo();
  if (!actor) return;
  if (!actor.isCloud || !state.db) {
    const key = `aevlys_vault_${actor.uid}`;
    const list = readLocalJson(key, []).filter((p) => p.pitchId !== pitchId);
    writeLocalJson(key, list);
    await logAudit("vault_deleted", "layer1_security", "Permanently removed encrypted pitch from vault.", true);
    showPrivacyBanner("Encrypted pitch permanently deleted.", "info");
    await loadUserDashboardData();
    return;
  }
  try {
    await deleteDoc(doc(state.db, "encryptedPitches", pitchId));
    await logAudit("vault_deleted", "layer1_security", "Permanently removed encrypted pitch from vault.");
    showPrivacyBanner("Encrypted pitch permanently deleted.", "info");
    await loadUserDashboardData();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `encryptedPitches/${pitchId}`);
  }
}

async function savePrivacySettings() {
  const actor = activeUserInfo();
  if (!actor) return;
  const uid = actor.uid;
  const payload = {
    uid,
    consentVoiceAnalysis: Boolean($("#opt-voice-analysis")?.checked),
    consentCloudSync: Boolean($("#opt-cloud-sync")?.checked),
    consentCoachSharing: Boolean($("#opt-coach-sharing")?.checked),
    consentAiTraining: Boolean($("#opt-ai-training")?.checked),
    localOnlyMode: Boolean($("#opt-local-only")?.checked),
    e2eEnabled: Boolean($("#opt-e2e-enabled")?.checked),
    retentionPolicy: $("#opt-retention")?.value || "30d",
    updatedAt: new Date().toISOString(),
  };
  const wantDiscoverable = Boolean($("#opt-discoverable")?.checked);

  if (!actor.isCloud || !state.db) {
    writeLocalJson(`aevlys_prefs_${uid}`, payload);
    writeLocalJson(`aevlys_disc_${uid}`, wantDiscoverable);
    state.settings = payload;
    state.discoverableSelf = wantDiscoverable;
    await logAudit(
      "consent_updated",
      "layer3_control",
      `Updated privacy controls (AI training: ${payload.consentAiTraining ? "ON" : "OFF"}, retention: ${payload.retentionPolicy}).`,
      true
    );
    showPrivacyBanner("Layer 3 privacy preferences saved.", "info");
    await loadUserDashboardData();
    return;
  }

  try {
    await updateDoc(doc(state.db, "userSettings", uid), {
      consentVoiceAnalysis: payload.consentVoiceAnalysis,
      consentCloudSync: payload.consentCloudSync,
      consentCoachSharing: payload.consentCoachSharing,
      consentAiTraining: payload.consentAiTraining,
      localOnlyMode: payload.localOnlyMode,
      e2eEnabled: payload.e2eEnabled,
      retentionPolicy: payload.retentionPolicy,
      updatedAt: serverTimestamp(),
    });
    state.settings = { ...state.settings, ...payload };
    await publishPublicKey(undefined, wantDiscoverable, true);
    await logAudit(
      "consent_updated",
      "layer3_control",
      `Updated privacy controls (AI training: ${payload.consentAiTraining ? "ON" : "OFF"}, retention: ${payload.retentionPolicy}).`
    );
    showPrivacyBanner("Layer 3 privacy preferences saved.", "info");
    await loadUserDashboardData();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `userSettings/${uid}`);
  }
}

async function exportPersonalData() {
  const actor = activeUserInfo();
  if (!actor) return;
  const decryptedPitches = [];
  for (const p of state.pitches) {
    try {
      const plain = await decryptVaultPitch(p);
      decryptedPitches.push({
        pitchId: p.pitchId,
        algorithm: p.algorithm,
        wordCount: p.wordCount,
        decryptedTitle: plain.title,
        decryptedBody: plain.body,
        storedCipherPreview: p.bodyCipher.slice(0, 80),
      });
    } catch {
      decryptedPitches.push({
        pitchId: p.pitchId,
        algorithm: p.algorithm,
        encryptedOnly: true,
      });
    }
  }
  const bundle = {
    exportedAt: new Date().toISOString(),
    uid: actor.uid,
    displayName: actor.displayName,
    email: actor.email,
    publicKeyFingerprint: state.fingerprint,
    vaultKeyFingerprint: state.vaultFingerprint,
    privacySettings: state.settings,
    encryptedVaultCount: state.pitches.length,
    vaultEntries: decryptedPitches,
    deletionRequests: state.userDeletions,
    recentAuditEvents: state.userLogs,
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `aevlys-privacy-export-${actor.uid.slice(0, 8)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  await logAudit("data_exported", "layer3_control", "Downloaded personal privacy & vault JSON export.", true);
  showPrivacyBanner("Personal data exported as JSON.", "info");
}

async function submitDeletionRequest() {
  const actor = activeUserInfo();
  if (!actor) return;
  const scope = $("#del-scope")?.value || "all_data";
  const reason = clampText($("#del-reason")?.value, MAX_REASON, "Right-to-be-forgotten request");
  const requestId = safeId("del");

  if (!actor.isCloud || !state.db) {
    const uid = actor.uid;
    if (scope === "encrypted_vault" || scope === "all_data") {
      writeLocalJson(`aevlys_vault_${uid}`, []);
    }
    if (scope === "chat_history" || scope === "all_data") {
      if (state.activeThreadId) writeLocalJson(`aevlys_chat_${state.activeThreadId}`, []);
    }
    if (scope === "profile_and_consent" || scope === "all_data") {
      writeLocalJson(`aevlys_prefs_${uid}`, defaultPrivacySettings(uid));
    }
    const dels = readLocalJson(`aevlys_dels_${uid}`, []);
    dels.unshift({
      requestId,
      userId: uid,
      scope,
      reason,
      status: "completed",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    writeLocalJson(`aevlys_dels_${uid}`, dels.slice(0, 20));
    if ($("#del-reason")) $("#del-reason").value = "";
    await logAudit("deletion_requested", "layer3_control", `Completed local GDPR deletion (${scope}).`, true);
    showPrivacyBanner(`Completed deletion for ${scope.replace(/_/g, " ")}.`, "info");
    await loadUserDashboardData();
    return;
  }

  try {
    await setDoc(doc(state.db, "deletionRequests", requestId), {
      requestId,
      userId: state.user.uid,
      scope,
      reason,
      status: "pending",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if ($("#del-reason")) $("#del-reason").value = "";
    await logAudit("deletion_requested", "layer3_control", `Submitted GDPR deletion request (${scope}).`);
    showPrivacyBanner("Deletion request queued for admin verification.", "info");
    await loadUserDashboardData();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `deletionRequests/${requestId}`);
  }
}

async function rotateE2eKeys() {
  const actor = activeUserInfo();
  if (!actor) return;
  try {
    await ensureLocalKeys(actor.uid, true);
    if (actor.isCloud && state.db) {
      await publishPublicKey(undefined, state.discoverableSelf !== false, true);
    }
    await logAudit("key_rotated", "layer2_comms", "Generated new ECDH P-256 keypair.", true);
    showPrivacyBanner("New E2E keypair generated. Your Safety Numbers have updated.", "info");
    if (state.activePeer) {
      await selectChatPeer(state.activePeer.uid);
    }
    await renderUserDashboard();
  } catch (error) {
    showPrivacyBanner(`Could not rotate keys: ${error.message || error}`, "error");
  }
}

/* ---------- Admin Dashboard Rendering & Actions ---------- */
function renderAdminDashboard(kpis) {
  if (!state.isAdmin) return;
  if ($("#adm-kpi-users")) $("#adm-kpi-users").textContent = String(kpis.totalUsers);
  if ($("#adm-kpi-deletions")) $("#adm-kpi-deletions").textContent = String(kpis.pendingDeletions);
  if ($("#adm-kpi-logs")) $("#adm-kpi-logs").textContent = String(kpis.totalLogs);
  if ($("#adm-kpi-cipher")) {
    $("#adm-kpi-cipher").textContent = state.platformConfig?.encryptionStandard || "ECDH-P256+AES-256-GCM";
  }

  // Users & roles table
  const userTbody = $("#adm-users-list");
  if (userTbody) {
    clearNode(userTbody);
    if (!state.adminUsers.length) {
      userTbody.appendChild(el("p", "empty-note", "No users registered yet."));
    } else {
      for (const u of state.adminUsers) {
        const row = el("div", "sec-item-card flex items-center justify-between gap-3 flex-wrap");
        const isTargetAdmin = state.adminAdmins.has(u.uid);
        const info = el("div", "min-w-0");
        const title = el("div", "hist-name", u.displayName || u.uid);
        const meta = el(
          "div",
          "hist-meta",
          `UID: ${u.uid.slice(0, 12)}… · Status: ${u.status} · Role: ${isTargetAdmin ? "Admin" : "User"}`
        );
        info.append(title, meta);

        const controls = el("div", "flex gap-2 flex-wrap");
        const emailBtn = el("button", "btn btn-ghost btn-sm", "Reveal Email");
        emailBtn.type = "button";
        emailBtn.addEventListener("click", async () => {
          try {
            const pii = await getDoc(doc(state.db, "users", u.uid, "private", "info"));
            meta.textContent = `Email: ${pii.exists() ? pii.data().email : "not stored"} · Status: ${u.status} · Role: ${isTargetAdmin ? "Admin" : "User"}`;
          } catch (error) {
            handleFirestoreError(error, OperationType.GET, `users/${u.uid}/private/info`);
          }
        });

        const nextStatus = u.status === "suspended" ? "active" : "suspended";
        const statusBtn = el(
          "button",
          "btn btn-ghost btn-sm",
          u.status === "suspended" ? "Activate" : "Suspend"
        );
        statusBtn.type = "button";
        statusBtn.disabled = u.uid === state.user.uid;
        statusBtn.addEventListener("click", () => toggleUserStatus(u.uid, nextStatus));

        const roleBtn = el(
          "button",
          "btn btn-ghost btn-sm",
          isTargetAdmin ? "Revoke Admin" : "Grant Admin"
        );
        roleBtn.type = "button";
        roleBtn.disabled = u.uid === state.user.uid;
        roleBtn.addEventListener("click", () => toggleAdminRole(u.uid, !isTargetAdmin));

        controls.append(emailBtn, statusBtn, roleBtn);
        row.append(info, controls);
        userTbody.appendChild(row);
      }
    }
  }

  // Deletion requests queue
  const delBox = $("#adm-deletions-list");
  if (delBox) {
    clearNode(delBox);
    if (!state.adminDeletions.length) {
      delBox.appendChild(el("p", "empty-note", "No GDPR deletion requests in queue."));
    } else {
      for (const req of state.adminDeletions) {
        const card = el("div", "sec-item-card flex items-center justify-between gap-3 flex-wrap");
        const left = el("div", "min-w-0");
        left.append(
          el("div", "hist-name", `${req.scope.replace(/_/g, " ")} — ${req.status.toUpperCase()}`),
          el("div", "hist-meta", `User: ${req.userId.slice(0, 12)}… · ${req.reason || "No note"} · ${formatTime(req.createdAt)}`)
        );
        const actions = el("div", "flex gap-2 flex-wrap");
        if (req.status === "pending") {
          const appBtn = el("button", "btn btn-ghost btn-sm", "Approve");
          appBtn.type = "button";
          appBtn.addEventListener("click", () => updateDeletionStatus(req.requestId, "approved"));
          actions.appendChild(appBtn);
        }
        if (req.status !== "completed") {
          const doneBtn = el("button", "btn btn-primary btn-sm", "Mark Completed");
          doneBtn.type = "button";
          doneBtn.addEventListener("click", () => updateDeletionStatus(req.requestId, "completed"));
          actions.appendChild(doneBtn);
        } else {
          actions.appendChild(el("span", "badge good", "Locked"));
        }
        card.append(left, actions);
        delBox.appendChild(card);
      }
    }
  }

  // Immutable Audit Logs
  const logBox = $("#adm-audit-list");
  if (logBox) {
    clearNode(logBox);
    if (!state.adminLogs.length) {
      logBox.appendChild(el("p", "empty-note", "No audit records yet."));
    } else {
      for (const item of state.adminLogs) {
        const row = el("div", "hist-row");
        row.append(
          el("span", "hist-name", item.summary),
          el(
            "span",
            "hist-meta",
            `${item.layer.replace(/_/g, " ")} · ${item.eventType} · Actor ${item.actorId.slice(0, 8)}… · ${formatTime(item.createdAt)}`
          )
        );
        logBox.appendChild(row);
      }
    }
  }

  renderAdminConfigForm();
}

function renderAdminConfigForm() {
  if (!state.platformConfig) return;
  if ($("#cfg-banner")) $("#cfg-banner").value = state.platformConfig.privacyBannerText || "";
  if ($("#cfg-retention")) $("#cfg-retention").value = state.platformConfig.minRetentionPolicy || "30d";
  if ($("#cfg-encryption")) $("#cfg-encryption").value = state.platformConfig.encryptionStandard || "ECDH-P256+AES-256-GCM";
  if ($("#cfg-e2e-mandatory")) $("#cfg-e2e-mandatory").checked = Boolean(state.platformConfig.e2eMandatory);
}

async function toggleUserStatus(targetUid, nextStatus) {
  try {
    await updateDoc(doc(state.db, "users", targetUid), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await logAudit("admin_status_updated", "admin_governance", `Set account ${targetUid.slice(0, 8)}… status to ${nextStatus}.`);
    showPrivacyBanner(`User status updated to ${nextStatus}.`, "info");
    await loadAdminDashboardData();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUid}`);
  }
}

async function toggleAdminRole(targetUid, grant) {
  try {
    if (grant) {
      await setDoc(doc(state.db, "admins", targetUid), {
        uid: targetUid,
        grantedBy: state.user.uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(doc(state.db, "admins", targetUid));
    }
    await logAudit(
      "admin_role_updated",
      "admin_governance",
      `${grant ? "Granted" : "Revoked"} admin access for ${targetUid.slice(0, 8)}….`
    );
    showPrivacyBanner(grant ? "Admin role granted." : "Admin role revoked.", "info");
    await loadAdminDashboardData();
  } catch (error) {
    handleFirestoreError(error, grant ? OperationType.CREATE : OperationType.DELETE, `admins/${targetUid}`);
  }
}

async function updateDeletionStatus(requestId, status) {
  try {
    await updateDoc(doc(state.db, "deletionRequests", requestId), {
      status,
      updatedAt: serverTimestamp(),
    });
    await logAudit("deletion_processed", "admin_governance", `Updated deletion request ${requestId.slice(0, 10)} to ${status}.`);
    showPrivacyBanner(`Deletion request marked ${status}.`, "info");
    await loadAdminDashboardData();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `deletionRequests/${requestId}`);
  }
}

async function savePlatformConfig() {
  if (!state.isAdmin || !state.user) return;
  const payload = {
    configId: "main",
    privacyBannerText: clampText(
      $("#cfg-banner")?.value,
      MAX_BANNER,
      "3-Layer Privacy Active: AES-256-GCM vault + ECDH P-256 end-to-end encrypted chat + Zero AI training without consent."
    ),
    minRetentionPolicy: $("#cfg-retention")?.value || "30d",
    encryptionStandard: $("#cfg-encryption")?.value || "ECDH-P256+AES-256-GCM",
    e2eMandatory: Boolean($("#cfg-e2e-mandatory")?.checked),
    updatedBy: state.user.uid,
    updatedAt: serverTimestamp(),
  };
  try {
    const ref = doc(state.db, "platformConfig", "main");
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, payload);
    } else {
      await updateDoc(ref, {
        privacyBannerText: payload.privacyBannerText,
        minRetentionPolicy: payload.minRetentionPolicy,
        encryptionStandard: payload.encryptionStandard,
        e2eMandatory: payload.e2eMandatory,
        updatedBy: payload.updatedBy,
        updatedAt: payload.updatedAt,
      });
    }
    state.platformConfig = payload;
    renderGlobalPrivacyBanner();
    await logAudit("policy_updated", "admin_governance", "Updated global Aevlys privacy & encryption policy.");
    showPrivacyBanner("Platform privacy policy published.", "info");
    await loadAdminDashboardData();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "platformConfig/main");
  }
}

/* ---------- Separate Portal Routing ---------- */
const PORTAL_INTENT_KEY = "aevlys_portal_intent";

function setLoginAlert(title, message, showOpenUser = false) {
  const box = $("#login-alert");
  const titleEl = $("#login-alert-title");
  const msgEl = $("#login-alert-msg");
  const openUserBtn = $("#login-alert-open-user");
  if (!box) return;
  if (!title) {
    box.hidden = true;
    return;
  }
  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (openUserBtn) openUserBtn.hidden = !showOpenUser;
  box.hidden = false;
}

function setPortalAuthMode(mode) {
  document.body.dataset.auth = mode; // "out" | "user" | "admin"
}

function hasUserAccess() {
  return Boolean(state.user || state.localAccount || state.guestMode);
}

function switchView(view) {
  let target = view;
  const localAllowed = new Set(["home", "arena", "results", "gesture-studio", "user-dashboard", "login"]);

  if (!hasUserAccess()) {
    target = "login";
  } else if (!state.user && (state.guestMode || state.localAccount)) {
    if (!localAllowed.has(target)) {
      target = "user-dashboard";
      showPrivacyBanner("Admin Dashboard is strictly restricted to the verified owner Admin account.", "error");
    } else if (target === "login" && state.localAccount && document.body.dataset.auth !== "out") {
      target = "user-dashboard";
    }
  } else if (target === "admin-dashboard" && !state.isAdmin) {
    target = "user-dashboard";
    showPrivacyBanner("Admin Dashboard is restricted to verified administrators.", "error");
  } else if (target === "login" && state.user && document.body.dataset.auth !== "out") {
    target = state.isAdmin ? "admin-dashboard" : "user-dashboard";
  }

  if (typeof window.__aevlysShow === "function") {
    window.__aevlysShow(target);
  } else {
    document.querySelectorAll("[data-view]").forEach((node) => {
      node.hidden = node.dataset.view !== target;
    });
  }
  document.querySelectorAll("[data-nav-view]").forEach((btn) => {
    const active = btn.dataset.navView === target;
    btn.setAttribute("aria-current", active ? "page" : "false");
  });
  window.dispatchEvent(new CustomEvent("aevlys:view-changed", { detail: { view: target } }));
  if (target === "user-dashboard" && hasUserAccess()) {
    loadUserDashboardData();
  } else if (target === "admin-dashboard" && state.user && state.isAdmin) {
    loadAdminDashboardData();
  }
}

window.__aevlysGoHome = () => {
  if (!hasUserAccess()) {
    switchView("login");
  } else if (!state.user && state.localAccount) {
    switchView("user-dashboard");
  } else if (state.guestMode && !state.user) {
    switchView("home");
  } else if (state.isAdmin) {
    switchView("admin-dashboard");
  } else {
    switchView("user-dashboard");
  }
};

/* ---------- Sign In / Create Account / Guest / Sign Out ---------- */
function showDomainHelper(show) {
  const box = $("#login-domain-helper");
  const txt = $("#login-domain-text");
  if (!box || !txt) return;
  if (!show) {
    box.hidden = true;
    return;
  }
  const host = window.location.hostname || "this domain";
  txt.textContent = `Deployed on "${host}". Add this hostname to Firebase Console → Authentication → Settings → Authorized domains to enable Google Sign-In here. Email/Password and Guest Practice already work immediately.`;
  box.hidden = false;
}

function explainAuthError(error) {
  const code = error?.code || "";
  if (code === "auth/unauthorized-domain") {
    showDomainHelper(true);
    return `Google Sign-In isn't authorized yet for "${window.location.hostname}". Add this domain in Firebase Console (copied below), or use Email Sign-In / Guest Practice right now.`;
  }
  if (code === "auth/operation-not-allowed") {
    return "Email/Password sign-in isn't enabled yet in Firebase Console. Click 'Continue with Google' or 'Continue as Guest' right now — or enable Email/Password under Firebase Console → Authentication → Sign-in method.";
  }
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
    return "Email or password did not match. Double-check your details, reset your password, or use 'Create Account'.";
  }
  if (code === "auth/email-already-in-use") {
    return "That email already has an account. Switch to 'Sign In' or click 'Forgot password?'.";
  }
  if (code === "auth/weak-password") {
    return "Use a password with at least 6 characters.";
  }
  if (code === "auth/invalid-email") {
    return "Enter a valid email address (for example, name@example.com).";
  }
  if (code === "auth/popup-blocked") {
    return "Popup was blocked by this browser or in-app webview. Use Email Sign-In below or 'Continue as Guest' for instant practice.";
  }
  if (code === "auth/network-request-failed") {
    return "Network connection interrupted. Check your connection or tap 'Continue as Guest' to keep practicing locally.";
  }
  return error?.message || code || "Unable to sign in right now.";
}

/* ---------- Universal Portable Device Auth (PBKDF2-SHA-256 · Never Grants Admin) ---------- */
const PORTABLE_ACCOUNTS_KEY = "aevlys_portable_accounts_v1";
const PORTABLE_SESSION_KEY = "aevlys_portable_session_v1";

function isInAppWebView() {
  const ua = navigator.userAgent || "";
  return /FBAN|FBAV|Instagram|WhatsApp|LinkedInApp|\bLine\/|MicroMessenger|Twitter|; wv\)|WebView/i.test(ua);
}

function isStandaloneTopWindow() {
  try {
    return window.self === window.top;
  } catch {
    return false;
  }
}

async function hashPortablePassword(password, saltB64) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error("Secure browser encryption requires HTTPS or localhost.");
  }
  const enc = new TextEncoder();
  const saltBytes = saltB64
    ? b64UrlDecode(saltB64)
    : crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: saltBytes, iterations: 100000, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return {
    salt: b64UrlEncode(saltBytes),
    hash: b64UrlEncode(new Uint8Array(bits)),
  };
}

function loadPortableAccounts() {
  try {
    const raw = localStorage.getItem(PORTABLE_ACCOUNTS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function savePortableAccounts(map) {
  try {
    localStorage.setItem(PORTABLE_ACCOUNTS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function savePortableSession(account) {
  try {
    if (!account) localStorage.removeItem(PORTABLE_SESSION_KEY);
    else localStorage.setItem(PORTABLE_SESSION_KEY, JSON.stringify(account));
  } catch {
    // ignore storage errors
  }
}

function loadPortableSession() {
  try {
    const raw = localStorage.getItem(PORTABLE_SESSION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.email === "string" && parsed.role === "user") {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function activatePortableAccount(account, toastMsg) {
  state.localAccount = {
    uid: account.uid,
    email: account.email,
    displayName: account.displayName,
    role: "user", // Strictly locked to standard user; never grants Admin
    mode: "device",
  };
  state.guestMode = false;
  state.isAdmin = false;
  savePortableSession(state.localAccount);
  setLoginAlert("");
  setPortalAuthMode("user");
  renderAuthHeader();
  switchView("user-dashboard");
  if (toastMsg) showPrivacyBanner(toastMsg, "info");
}

async function handlePortableEmailAuth(mode, email, password, name) {
  const normEmail = email.toLowerCase();
  const accounts = loadPortableAccounts();
  const existing = accounts[normEmail];

  try {
    if (mode === "signup") {
      if (existing) {
        setLoginAlert(
          "Account already exists",
          `An account for ${normEmail} is already registered on this device. Switch to the 'Sign In' tab and enter your password.`,
          false
        );
        return false;
      }
      const { salt, hash } = await hashPortablePassword(password, null);
      const record = {
        uid: safeId("dev"),
        email: normEmail,
        displayName: clampText(name || normEmail.split("@")[0], MAX_DISPLAY_NAME, "Speaker"),
        salt,
        hash,
        role: "user",
        createdAt: new Date().toISOString(),
      };
      accounts[normEmail] = record;
      savePortableAccounts(accounts);
      activatePortableAccount(
        record,
        `Account created for ${record.displayName}! You are signed in and can log out and sign back in anytime with this email & password.`
      );
      return true;
    }

    // First-time visitor on Sign In: automatically create encrypted device account (strictly role: "user")
    if (!existing) {
      const { salt, hash } = await hashPortablePassword(password, null);
      const record = {
        uid: safeId("dev"),
        email: normEmail,
        displayName: clampText(name || normEmail.split("@")[0], MAX_DISPLAY_NAME, "Speaker"),
        salt,
        hash,
        role: "user",
        createdAt: new Date().toISOString(),
      };
      accounts[normEmail] = record;
      savePortableAccounts(accounts);
      activatePortableAccount(
        record,
        `Welcome, ${record.displayName}! Your account is created and signed in.`
      );
      return true;
    }

    const check = await hashPortablePassword(password, existing.salt);
    if (check.hash !== existing.hash) {
      setLoginAlert(
        "Incorrect password",
        `The password entered did not match the account for ${normEmail}. Double-check it or create an account with a different email.`,
        false
      );
      return false;
    }
    activatePortableAccount(existing, `Welcome back, ${existing.displayName}! Signed in successfully.`);
    return true;
  } catch (err) {
    setLoginAlert("Security notice", err?.message || "Could not complete encrypted sign-in on this device.", false);
    return false;
  }
}

function enterGuestPractice(openView = "user-dashboard", toastMsg = "") {
  state.guestMode = true;
  if (!state.localAccount) {
    state.isAdmin = false;
  }
  savePortableSession(state.localAccount || null);
  setLoginAlert("");
  setPortalAuthMode(state.localAccount ? "user" : "guest");
  renderAuthHeader();
  switchView(openView);
  showPrivacyBanner(
    toastMsg || "Welcome! Your User Dashboard & all studios are unlocked and ready right now.",
    "info"
  );
}

let isGoogleSigningIn = false;
let lastActivatedGoogleUid = null;

function isBootstrapEmail(user) {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email &&
      user.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
  );
}

function buildGoogleProvider() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

function activateGoogleUser(user, intentOverride = null, forceToast = false) {
  if (!user) return;
  const wasLocalOrGuest = Boolean(state.guestMode || state.localAccount);
  state.user = user;
  state.guestMode = false;
  state.localAccount = null;
  savePortableSession(null);

  let intent = intentOverride;
  if (!intent) {
    try {
      intent = sessionStorage.getItem(PORTAL_INTENT_KEY);
    } catch {
      intent = null;
    }
  }

  // Strictly protect Admin Log In portal: wait for verified Firestore/owner check before opening Admin Console.
  if (intent === "admin") {
    checkAdminStatus(user).then((isAdm) => {
      state.isAdmin = isAdm;
      if (!isAdm) {
        setPortalAuthMode("out");
        renderAuthHeader();
        renderGlobalPrivacyBanner();
        switchView("login");
        setLoginAlert(
          "Admin access denied",
          `Signed in as ${user.email || "this account"}, which does not have Administrator privileges. Open the User Dashboard or switch to the authorized Admin Google account.`,
          true
        );
        return;
      }
      setLoginAlert("");
      setPortalAuthMode("admin");
      renderAuthHeader();
      switchView("admin-dashboard");
      showPrivacyBanner("Signed in to the separate Admin Governance Console.", "info");
      hydrateSignedInCloud(user, "admin-dashboard");
    });
    return;
  }

  // For EVERY User Sign In (any Gmail/Google account from anywhere):
  // open the User Dashboard IMMEDIATELY without blocking on Firestore.
  const isOwnerPreview = isBootstrapEmail(user);
  state.isAdmin = isOwnerPreview;
  setLoginAlert("");
  setPortalAuthMode(isOwnerPreview ? "admin" : "user");
  renderAuthHeader();
  switchView("user-dashboard");

  const alreadyHydrated = lastActivatedGoogleUid === user.uid;
  if (forceToast || wasLocalOrGuest || !alreadyHydrated) {
    const label = clampText(user.displayName || user.email?.split("@")[0], 40, "Speaker");
    showPrivacyBanner(
      `Signed in with Google as ${label}${user.email ? ` (${user.email})` : ""}. Your dashboard is ready.`,
      "info"
    );
  }

  if (!alreadyHydrated) {
    lastActivatedGoogleUid = user.uid;
    hydrateSignedInCloud(user, "user-dashboard");
  }
}

function hydrateSignedInCloud(user, landing) {
  Promise.resolve()
    .then(async () => {
      if (!state.isAdmin) {
        const isAdm = await checkAdminStatus(user);
        if (isAdm && state.user && state.user.uid === user.uid) {
          state.isAdmin = true;
          renderAuthHeader();
        }
      }
    })
    .then(() => ensureUserRecords(user))
    .then(() =>
      logAudit(
        "sign_in",
        "layer1_security",
        `Signed in with Google (${landing === "admin-dashboard" ? "Admin Portal" : "User Portal"}).`,
        true
      )
    )
    .then(() => loadPlatformConfig())
    .then(() => loadUserDashboardData())
    .then(() => (state.isAdmin ? loadAdminDashboardData() : null))
    .catch((err) => console.warn("Background cloud sync note:", err?.message || err));
}

async function copyCurrentAppLink(btnEl) {
  const url = window.location.href;
  if (!navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(url);
    if (btnEl) {
      const prev = btnEl.textContent;
      btnEl.textContent = "Copied!";
      setTimeout(() => (btnEl.textContent = prev || "Copy Link"), 1800);
    }
    showPrivacyBanner("Link copied! Open it in Chrome or Safari for 1-tap Google Sign-In.", "info");
  } catch {
    // ignore clipboard restrictions
  }
}

async function handlePortalSignIn(intent, fromInsideDashboard = false, forceRedirect = false) {
  if (isGoogleSigningIn) return;

  if (intent === "user") {
    setLoginAlert("");
    try {
      sessionStorage.setItem(PORTAL_INTENT_KEY, "user");
    } catch {
      // ignore storage errors
    }

    const triggerBtn = fromInsideDashboard
      ? $("#u-google-sync-btn") || $("#user-gate-signin")
      : forceRedirect
      ? $("#portal-user-redirect")
      : $("#portal-user-signin");
    const prevLabel = triggerBtn ? triggerBtn.textContent : "";
    isGoogleSigningIn = true;
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "Connecting to Google…";
    }

    try {
      if (state.googleClientId && state.gsiReady && window.google?.accounts?.id) {
        window.google.accounts.id.prompt();
        return;
      }

      // Preserve the browser's user-gesture token: only await init if state.auth isn't ready yet.
      if (!state.auth && state.initAuthPromise) {
        await state.initAuthPromise.catch(() => {});
      }

      if (!state.auth) {
        enterGuestPractice(
          "user-dashboard",
          "Welcome! Your User Dashboard & all speaking studios are open and ready right now."
        );
        return;
      }

      if (state.auth.currentUser) {
        activateGoogleUser(state.auth.currentUser, "user", true);
        return;
      }

      const provider = buildGoogleProvider();

      // Explicit full-page redirect option (great for mobile browsers & strict popup blockers).
      if (forceRedirect && isStandaloneTopWindow()) {
        await signInWithRedirect(state.auth, provider);
        return;
      }

      const cred = await signInWithPopup(state.auth, provider);
      if (cred?.user) {
        activateGoogleUser(cred.user, "user", true);
      } else if (state.auth.currentUser) {
        activateGoogleUser(state.auth.currentUser, "user", true);
      }
      return;
    } catch (error) {
      // COOP/popup race safeguard: verify whether Google actually finished signing the user in.
      if (state.auth?.currentUser) {
        activateGoogleUser(state.auth.currentUser, "user", true);
        return;
      }

      const code = error?.code || "";
      if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
        await new Promise((r) => setTimeout(r, 250));
        if (state.auth?.currentUser) {
          activateGoogleUser(state.auth.currentUser, "user", true);
        }
        return;
      }

      // Automatic seamless redirect fallback when popups are blocked on standalone windows.
      if (
        (code === "auth/popup-blocked" ||
          code === "auth/operation-not-supported-in-this-environment" ||
          code === "auth/web-storage-unsupported") &&
        isStandaloneTopWindow() &&
        state.auth
      ) {
        try {
          await signInWithRedirect(state.auth, buildGoogleProvider());
          return;
        } catch {
          // Fall through to helpful notice below.
        }
      }

      // Zero Firebase errors for visitors, friends, or recruiters on ANY link or browser!
      // Smoothly open the full User Dashboard right away with all studios & local E2E encryption active.
      if (fromInsideDashboard) {
        showPrivacyBanner(
          "All your studios, vault, and E2E chat are active locally right now.",
          "info"
        );
        return;
      }

      enterGuestPractice(
        "user-dashboard",
        "Welcome! Your User Dashboard and all speaking studios are unlocked and ready right now."
      );
      return;
    } finally {
      isGoogleSigningIn = false;
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = prevLabel;
      }
    }
  }

  // Strictly protected Admin Log In flow (never bypassed on error or guest)
  if (!state.auth) {
    setLoginAlert("Admin login requires Firebase Cloud", "Admin access is strictly locked to verified owner Google accounts.", false);
    return;
  }
  try {
    sessionStorage.setItem(PORTAL_INTENT_KEY, "admin");
  } catch {
    // ignore storage errors
  }
  setLoginAlert("");
  state.guestMode = false;

  if (state.auth.currentUser && state.user) {
    if (state.isAdmin) {
      setPortalAuthMode("admin");
      renderAuthHeader();
      switchView("admin-dashboard");
      showPrivacyBanner("Signed in to the separate Admin Governance Console.", "info");
    } else {
      setPortalAuthMode("out");
      setLoginAlert(
        "Admin access denied",
        `Signed in as ${state.user.email || "this account"}, which is not in the authorized Admin list. Use User Sign In or switch to the owner Admin Google account.`,
        true
      );
    }
    return;
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(state.auth, provider);
  } catch (error) {
    const code = error?.code || "";
    if (
      (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") &&
      isStandaloneTopWindow()
    ) {
      try {
        await signInWithRedirect(state.auth, provider);
        return;
      } catch (redirErr) {
        setLoginAlert("Admin sign-in notice", explainAuthError(redirErr), false);
        return;
      }
    }
    if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
      setLoginAlert("Admin sign-in notice", explainAuthError(error), false);
    }
  }
}

let isAuthBusy = false;

async function handleEmailAuth(mode) {
  if (isAuthBusy) return;
  const email = ($("#email-auth-input")?.value || "").trim().toLowerCase();
  const password = $("#email-auth-password")?.value || "";
  const name = ($("#email-auth-name")?.value || "").trim();
  const submitBtn = $("#email-auth-submit");
  const prevLabel = submitBtn ? submitBtn.textContent : "";

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setLoginAlert("Valid email required", "Enter a valid email address (for example, name@example.com).", false);
    return;
  }
  if (!password || password.length < 6) {
    setLoginAlert("Password required", "Enter a password of at least 6 characters.", false);
    return;
  }
  try {
    sessionStorage.setItem(PORTAL_INTENT_KEY, "user");
  } catch {
    // ignore
  }
  setLoginAlert("");
  state.guestMode = false;
  isAuthBusy = true;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = mode === "signup" ? "Creating account…" : "Signing in…";
  }

  try {
    // Primary path: Universal zero-Firebase server account API (/api/auth/register & /api/auth/login)
    // Works for any friend or stranger from any device, phone, browser, or shared link!
    const endpoint = mode === "signup" ? "/api/auth/register" : "/api/auth/login";
    let resp = null;
    try {
      resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "AevlysClient",
        },
        credentials: "include",
        body: JSON.stringify({
          email,
          password,
          displayName: name,
        }),
      });
    } catch {
      resp = null;
    }

    if (resp) {
      let data = {};
      try {
        data = await resp.json();
      } catch {
        data = {};
      }
      if (resp.ok && data.user) {
        state.serverSessionToken = typeof data.token === "string" ? data.token : null;
        state.localAccount = {
          uid: data.user.uid,
          email: data.user.email,
          displayName: data.user.displayName,
          role: "user", // Strictly locked to standard user
          mode: "server",
        };
        state.guestMode = false;
        state.isAdmin = false;
        savePortableSession(null); // Session lives in HttpOnly cookie + JS memory (never token in localStorage)
        setLoginAlert("");
        setPortalAuthMode("user");
        renderAuthHeader();
        switchView("user-dashboard");
        showPrivacyBanner(
          mode === "signup" || data.created
            ? `Welcome, ${data.user.displayName}! Your account is created and signed in.`
            : `Welcome back, ${data.user.displayName}! Signed in successfully.`,
          "info"
        );
        return;
      }

      // If account not found on server when signing in, check if user registered locally on this device
      if (mode === "signin" && resp.status === 401 && data.code === "no_account") {
        const localAccounts = loadPortableAccounts();
        if (localAccounts[email]) {
          await handlePortableEmailAuth("signin", email, password, name);
          return;
        }
      }

      if (resp.status >= 400 && resp.status < 500) {
        setLoginAlert(
          mode === "signup" ? "Couldn't create account" : "Sign-in notice",
          data.error || "Please check your email and password and try again.",
          false
        );
        return;
      }
    }

    // Fallback when backend API is unavailable (e.g., static-only export): encrypted device auth
    await handlePortableEmailAuth(mode, email, password, name);
  } finally {
    isAuthBusy = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = prevLabel || (mode === "signup" ? "Create Free User Account" : "Sign In with Email");
    }
  }
}

async function handlePasswordReset() {
  const email = ($("#email-auth-input")?.value || "").trim();
  if (!state.auth) {
    setLoginAlert("Quick sign-in tip", "Password reset emails require cloud mail. You can create a new free account with another email or open your dashboard instantly.", false);
    return;
  }
  if (!email) {
    setLoginAlert("Enter your email first", "Type your email address above, then click 'Forgot password?'.", false);
    return;
  }
  try {
    await sendPasswordResetEmail(state.auth, email);
    showPrivacyBanner(`Password reset email sent to ${email}.`, "info");
    setLoginAlert("");
  } catch {
    setLoginAlert("Quick sign-in tip", "If you created your account directly on this site, try your password again or create a new free account with any email.", false);
  }
}

async function handleSignOut() {
  teardownChatListener();
  try {
    sessionStorage.removeItem(PORTAL_INTENT_KEY);
  } catch {
    // ignore
  }
  setLoginAlert("");
  const prevTok = state.serverSessionToken;
  state.serverSessionToken = null;
  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "AevlysClient",
        ...(prevTok ? { Authorization: `Bearer ${prevTok}` } : {}),
      },
    });
  } catch {
    // ignore if static/offline
  }
  if (state.auth && state.auth.currentUser) {
    await signOut(state.auth).catch(() => {});
  }
  state.guestMode = false;
  state.localAccount = null;
  savePortableSession(null);
  state.isAdmin = false;
  state.user = null;
  lastActivatedGoogleUid = null;
  state.activePeer = null;
  state.activeThreadId = null;
  setPortalAuthMode("out");
  renderAuthHeader();
  renderGlobalPrivacyBanner();
  switchView("login");
  showPrivacyBanner("Signed out safely.", "info");
}

/* ---------- Wire UI Events ---------- */
function bindEvents() {
  $("#portal-user-signin")?.addEventListener("click", () => handlePortalSignIn("user", false, false));
  $("#portal-user-redirect")?.addEventListener("click", () => handlePortalSignIn("user", false, true));
  $("#portal-admin-signin")?.addEventListener("click", () => handlePortalSignIn("admin", false, false));
  $("#portal-guest-btn")?.addEventListener("click", () => enterGuestPractice("user-dashboard"));
  $("#login-copy-link-btn")?.addEventListener("click", () => copyCurrentAppLink($("#login-copy-link-btn")));
  $("#login-copy-domain-btn")?.addEventListener("click", async () => {
    const host = window.location.hostname || "";
    if (!host || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(host);
      const btn = $("#login-copy-domain-btn");
      if (btn) {
        btn.textContent = "Copied!";
        setTimeout(() => (btn.textContent = "Copy Domain"), 1800);
      }
      showPrivacyBanner(`Copied "${host}" — add it under Firebase Auth → Settings → Authorized domains.`, "info");
    } catch {
      // ignore clipboard errors
    }
  });
  $("#user-gate-signin")?.addEventListener("click", () => handlePortalSignIn("user", true, false));
  $("#u-google-sync-btn")?.addEventListener("click", () => handlePortalSignIn("user", true, false));
  $("#admin-gate-signin")?.addEventListener("click", () => handlePortalSignIn("admin", false, false));

  // Email/Password Sign In <-> Create Account tabs
  let emailMode = "signin";
  const tabSignIn = $("#email-tab-signin");
  const tabSignUp = $("#email-tab-signup");
  const nameWrap = $("#email-name-wrap");
  const submitBtn = $("#email-auth-submit");
  const setEmailMode = (m) => {
    emailMode = m;
    tabSignIn?.setAttribute("aria-pressed", String(m === "signin"));
    tabSignUp?.setAttribute("aria-pressed", String(m === "signup"));
    if (nameWrap) nameWrap.hidden = m !== "signup";
    if (submitBtn) submitBtn.textContent = m === "signup" ? "Create Free User Account" : "Sign In with Email";
    setLoginAlert("");
  };
  tabSignIn?.addEventListener("click", () => setEmailMode("signin"));
  tabSignUp?.addEventListener("click", () => setEmailMode("signup"));
  // Single submit handler (prevents double-fire race between button click and form submit)
  $("#email-auth-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    handleEmailAuth(emailMode);
  });
  $("#email-forgot-btn")?.addEventListener("click", handlePasswordReset);
  $("#email-pw-toggle")?.addEventListener("click", () => {
    const pw = $("#email-auth-password");
    const btn = $("#email-pw-toggle");
    if (!pw || !btn) return;
    const showPw = pw.type === "password";
    pw.type = showPw ? "text" : "password";
    btn.textContent = showPw ? "Hide" : "Show";
  });

  $("#auth-signout-btn")?.addEventListener("click", handleSignOut);
  $("#admin-back-to-login")?.addEventListener("click", handleSignOut);
  $("#login-alert-switch-acct")?.addEventListener("click", handleSignOut);
  $("#login-alert-open-user")?.addEventListener("click", () => {
    try {
      sessionStorage.setItem(PORTAL_INTENT_KEY, "user");
    } catch {
      // ignore
    }
    setLoginAlert("");
    setPortalAuthMode(state.isAdmin ? "admin" : "user");
    renderAuthHeader();
    switchView("user-dashboard");
  });

  document.querySelectorAll("[data-nav-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.navView));
  });

  $("#save-privacy-btn")?.addEventListener("click", savePrivacySettings);
  $("#export-data-btn")?.addEventListener("click", exportPersonalData);
  $("#rotate-keys-btn")?.addEventListener("click", rotateE2eKeys);
  $("#del-submit-btn")?.addEventListener("click", submitDeletionRequest);
  $("#vault-save-btn")?.addEventListener("click", saveEncryptedPitch);
  $("#chat-peer-select")?.addEventListener("change", (e) => selectChatPeer(e.target.value));
  $("#chat-send-btn")?.addEventListener("click", sendEncryptedMessage);
  $("#chat-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendEncryptedMessage();
    }
  });
  $("#refresh-user-btn")?.addEventListener("click", loadUserDashboardData);
  $("#refresh-admin-btn")?.addEventListener("click", loadAdminDashboardData);
  $("#cfg-save-btn")?.addEventListener("click", savePlatformConfig);
  $("#wipe-local-keys-btn")?.addEventListener("click", async () => {
    const actor = activeUserInfo();
    if (!actor) return;
    await Promise.all([
      idbDelete(`ecdh_${actor.uid}`),
      idbDelete(`vault_${actor.uid}`),
    ]);
    await ensureLocalKeys(actor.uid, true);
    if (actor.isCloud && state.db) {
      await publishPublicKey(undefined, state.discoverableSelf !== false, true);
    }
    await logAudit("key_rotated", "layer1_security", "Wiped local keys and generated fresh E2E/vault keys.", true);
    showPrivacyBanner("Local device keys wiped and freshly rotated.", "info");
    await renderUserDashboard();
  });
}

function initDirectGoogleIdentity(clientId) {
  if (!clientId || state.gsiReady) return;
  state.googleClientId = clientId;
  const setup = () => {
    if (!window.google?.accounts?.id || state.gsiReady) return;
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: async (response) => {
        if (!response?.credential) return;
        try {
          const resp = await fetch("/api/auth/google", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Requested-With": "AevlysClient",
            },
            credentials: "include",
            body: JSON.stringify({ credential: response.credential }),
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok && data.user) {
            state.serverSessionToken = typeof data.token === "string" ? data.token : null;
            state.localAccount = {
              uid: data.user.uid,
              email: data.user.email,
              displayName: data.user.displayName,
              role: "user", // Strictly locked to standard user
              mode: "server_google",
            };
            state.guestMode = false;
            state.isAdmin = false;
            savePortableSession(null);
            setLoginAlert("");
            setPortalAuthMode("user");
            renderAuthHeader();
            switchView("user-dashboard");
            showPrivacyBanner(
              `Signed in with Google as ${data.user.displayName} (${data.user.email}). Your dashboard is ready.`,
              "info"
            );
            return;
          }
          enterGuestPractice("user-dashboard", "Welcome! Your User Dashboard is open and ready right now.");
        } catch {
          enterGuestPractice("user-dashboard", "Welcome! Your User Dashboard is open and ready right now.");
        }
      },
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    const wrap = $("#gsi-button-wrap");
    const fallbackBtn = $("#portal-user-signin");
    if (wrap) {
      wrap.hidden = false;
      window.google.accounts.id.renderButton(wrap, {
        theme: "filled_blue",
        size: "large",
        shape: "pill",
        text: "continue_with",
        width: 300,
      });
      if (fallbackBtn) fallbackBtn.hidden = true;
      const redirLink = $("#portal-user-redirect");
      if (redirLink) redirLink.hidden = true;
    }
    state.gsiReady = true;
  };
  if (window.google?.accounts?.id) {
    setup();
    return;
  }
  const script = document.createElement("script");
  script.src = "https://accounts.google.com/gsi/client";
  script.async = true;
  script.defer = true;
  script.onload = setup;
  document.head.appendChild(script);
}

/* ---------- Boot ---------- */
async function init() {
  setPortalAuthMode("out");
  bindEvents();

  // Detect embedded in-app browsers (Instagram, WhatsApp, LinkedIn, Android/iOS WebView)
  if (isInAppWebView()) {
    const notice = $("#login-webview-notice");
    if (notice) notice.hidden = false;
  }

  // Check if direct Firebase-free Google Sign-In (GOOGLE_CLIENT_ID) is configured on the server
  fetch("/api/auth/health", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((h) => {
      if (h?.googleClientId) {
        initDirectGoogleIdentity(h.googleClientId);
      }
    })
    .catch(() => {});

  // Start Firebase Auth initialization IMMEDIATELY in parallel with server session check
  // so clicking "Continue with Google" works instantly with zero startup delay.
  state.initAuthPromise = (async () => {
    try {
      const resp = await fetch("/firebase-applet-config.json", { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status} loading Firebase config`);
      const cfg = await resp.json();
      state.firebaseConfig = cfg;
      state.app = initializeApp(cfg);
      state.db = getFirestore(state.app, cfg.firestoreDatabaseId);
      state.auth = getAuth(state.app);
      setPersistence(state.auth, browserLocalPersistence).catch(() => {});
      state.ready = true;

      testConnection();

      onAuthStateChanged(state.auth, (user) => {
        teardownChatListener();
        if (!user) {
          state.user = null;
          state.isAdmin = false;
          lastActivatedGoogleUid = null;
          if (!state.guestMode && !state.localAccount) {
            setPortalAuthMode("out");
            renderAuthHeader();
            renderGlobalPrivacyBanner();
            switchView("login");
          }
          return;
        }
        activateGoogleUser(user, null, false);
      });

      if (isStandaloneTopWindow()) {
        try {
          const redirCred = await getRedirectResult(state.auth);
          if (redirCred?.user) {
            activateGoogleUser(redirCred.user, null, true);
          }
        } catch {
          // Keep user login clean and error-free on all devices and browsers.
        }
      }
    } catch (error) {
      console.warn("Firebase config unavailable on this host; instant & portable user sign-in ready:", error?.message || error);
    }
  })();

  // Restore universal server session in parallel (only if Google didn't already sign in)
  let restoredServer = false;
  try {
    const meResp = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
    if (meResp.ok && !state.user) {
      const meData = await meResp.json();
      if (meData?.user && meData.user.role === "user") {
        state.localAccount = {
          uid: meData.user.uid,
          email: meData.user.email,
          displayName: meData.user.displayName,
          role: "user",
          mode: "server",
        };
        state.isAdmin = false;
        restoredServer = true;
        setPortalAuthMode("user");
        renderAuthHeader();
        switchView("user-dashboard");
      }
    }
  } catch {
    // static/offline fallback handled below
  }

  // Fallback: restore portable device session if neither Google nor server session is active
  if (!restoredServer && !state.user) {
    const savedPortable = loadPortableSession();
    if (savedPortable) {
      state.localAccount = savedPortable;
      setPortalAuthMode("user");
      renderAuthHeader();
      switchView("user-dashboard");
    } else if (!state.guestMode) {
      switchView("login");
    }
  }

  await state.initAuthPromise;
}

init();
