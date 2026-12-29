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
  app: null,
  db: null,
  auth: null,
  firebaseConfig: null,
  user: null,
  localAccount: null,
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

function handleFirestoreError(error, operationType, path) {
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
      console.error("Please check your Firebase configuration.");
      showPrivacyBanner("Unable to reach the encrypted cloud database. Check connection.", "error");
    }
  }
}

/* ---------- IndexedDB Local Keystore (Private Keys Never Leave Device) ---------- */
function openKeyStore() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  const idb = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const idb = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readwrite");
    const req = tx.objectStore(IDB_STORE).put(value, key);
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key) {
  const idb = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readwrite");
    const req = tx.objectStore(IDB_STORE).delete(key);
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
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

/* ---------- Audit Log Helper ---------- */
async function logAudit(eventType, layer, summary) {
  if (!state.user || !state.db) return;
  const logId = safeId("log");
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(state.db, "auditLogs", logId), {
      logId,
      actorId: state.user.uid,
      eventType,
      layer,
      summary: clampText(summary, MAX_SUMMARY, eventType),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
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
    handleFirestoreError(error, OperationType.GET, path);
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
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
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
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}/private/info`);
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
    handleFirestoreError(error, OperationType.WRITE, `userSettings/${uid}`);
  }

  // 4. Local E2E keys + public key directory entry (opt-in discoverable)
  await ensureLocalKeys(uid, false);
  await publishPublicKey(displayName, undefined);
}

async function publishPublicKey(displayNameOverride, discoverableOverride) {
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
    handleFirestoreError(error, OperationType.WRITE, `publicKeys/${uid}`);
  }
}

/* ---------- Data Loaders ---------- */
async function loadPlatformConfig() {
  if (!state.user || !state.db) return;
  try {
    const snap = await getDoc(doc(state.db, "platformConfig", "main"));
    state.platformConfig = snap.exists() ? snap.data() : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, "platformConfig/main");
  }
  renderGlobalPrivacyBanner();
  renderAdminConfigForm();
}

async function loadUserDashboardData() {
  if (!state.user || !state.db) return;
  const uid = state.user.uid;

  // Encrypted pitches
  try {
    const q = query(
      collection(state.db, "encryptedPitches"),
      where("ownerId", "==", uid),
      orderBy("updatedAt", "desc"),
      limit(30)
    );
    const snap = await getDocs(q);
    state.pitches = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (error) {
    // Fallback without orderBy in case composite index isn't built yet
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
      handleFirestoreError(err2, OperationType.LIST, "encryptedPitches");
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
    handleFirestoreError(error, OperationType.LIST, "publicKeys");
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
    handleFirestoreError(error, OperationType.LIST, "auditLogs");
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
    handleFirestoreError(error, OperationType.LIST, "deletionRequests");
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
    } else if (signedIn) {
      roleBadge.textContent = "USER";
      roleBadge.dataset.role = "user";
    } else if (deviceUser) {
      roleBadge.textContent = "USER · DEVICE";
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
  if (adminNavBtn) adminNavBtn.hidden = !(signedIn && state.isAdmin);

  const userGateDesc = $("#user-gate-desc");
  if (userGateDesc) {
    userGateDesc.textContent = deviceUser
      ? `Signed in locally as ${deviceUser.email} (PBKDF2 encrypted on this device). Both studios are unlocked right now — connect Google Cloud anytime for cross-device encrypted vault & E2E chat.`
      : "Sign in with Google for cloud-synced encrypted vaults and E2E chats — or practice immediately using your portable device account.";
  }

  if (userGate) userGate.hidden = signedIn;
  if (userContent) userContent.hidden = !signedIn;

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

  if (!peerUid || !state.user) {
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
  const [a, b] = [state.user.uid, peer.uid].sort();
  state.activeThreadId = `${a}__${b}`;

  if (safetyBox && safetyVal && state.publicJwk) {
    safetyVal.textContent = await computeSafetyNumber(state.publicJwk, state.activePeerKey);
    safetyBox.hidden = false;
  }
  if (sendBtn) sendBtn.disabled = false;

  // Ensure parent thread document exists (participant-only)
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
    handleFirestoreError(error, OperationType.WRITE, `encryptedThreads/${state.activeThreadId}`);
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
        `encryptedThreads/${state.activeThreadId}/messages`
      );
    }
  );
}

async function sendEncryptedMessage() {
  const input = $("#chat-input");
  if (!input || !state.user || !state.activePeer || !state.activeThreadId) return;
  const text = input.value.trim();
  if (!text) return;

  const messageId = safeId("msg");
  const path = `encryptedThreads/${state.activeThreadId}/messages/${messageId}`;
  try {
    const encrypted = await encryptChatMessage(state.activePeerKey, text.slice(0, 4000));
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
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/* ---------- Vault & User Control Actions ---------- */
async function saveEncryptedPitch() {
  const titleIn = $("#vault-title");
  const bodyIn = $("#vault-body");
  if (!titleIn || !bodyIn || !state.user || !state.vaultKey) return;
  const title = clampText(titleIn.value, 160);
  const body = clampText(bodyIn.value, 10000);
  if (!title || !body) {
    showPrivacyBanner("Enter both a pitch title and body to encrypt and store.", "error");
    return;
  }

  const pitchId = safeId("pitch");
  const path = `encryptedPitches/${pitchId}`;
  const wordCount = Math.min(50000, Math.max(0, body.split(/\s+/).filter(Boolean).length));
  try {
    const encrypted = await encryptVaultPitch(title, body);
    await setDoc(doc(state.db, "encryptedPitches", pitchId), {
      pitchId,
      ownerId: state.user.uid,
      titleCipher: encrypted.titleCipher,
      bodyCipher: encrypted.bodyCipher,
      iv: encrypted.iv,
      algorithm: "AES-256-GCM",
      keyFingerprint: state.vaultFingerprint,
      wordCount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    titleIn.value = "";
    bodyIn.value = "";
    await logAudit("vault_saved", "layer1_security", `Sealed pitch in AES-256-GCM vault (${wordCount} words).`);
    showPrivacyBanner("Pitch encrypted in your browser and sealed in Firestore.", "info");
    await loadUserDashboardData();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function deleteVaultPitch(pitchId) {
  if (!state.user) return;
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
  if (!state.user || !state.db) return;
  const uid = state.user.uid;
  const payload = {
    consentVoiceAnalysis: Boolean($("#opt-voice-analysis")?.checked),
    consentCloudSync: Boolean($("#opt-cloud-sync")?.checked),
    consentCoachSharing: Boolean($("#opt-coach-sharing")?.checked),
    consentAiTraining: Boolean($("#opt-ai-training")?.checked),
    localOnlyMode: Boolean($("#opt-local-only")?.checked),
    e2eEnabled: Boolean($("#opt-e2e-enabled")?.checked),
    retentionPolicy: $("#opt-retention")?.value || "30d",
    updatedAt: serverTimestamp(),
  };
  try {
    await updateDoc(doc(state.db, "userSettings", uid), payload);
    state.settings = { ...state.settings, ...payload };
    const wantDiscoverable = Boolean($("#opt-discoverable")?.checked);
    await publishPublicKey(undefined, wantDiscoverable);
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
  if (!state.user) return;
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
    uid: state.user.uid,
    displayName: state.user.displayName,
    email: state.user.email,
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
  a.download = `aevlys-privacy-export-${state.user.uid.slice(0, 8)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  await logAudit("data_exported", "layer3_control", "Downloaded personal privacy & vault JSON export.");
  showPrivacyBanner("Personal data exported as JSON.", "info");
}

async function submitDeletionRequest() {
  if (!state.user) return;
  const scope = $("#del-scope")?.value || "all_data";
  const reason = clampText($("#del-reason")?.value, MAX_REASON, "Right-to-be-forgotten request");
  const requestId = safeId("del");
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
  if (!state.user) return;
  try {
    await ensureLocalKeys(state.user.uid, true);
    await publishPublicKey(undefined, state.discoverableSelf !== false);
    await logAudit("key_rotated", "layer2_comms", "Generated new ECDH P-256 keypair and updated public key directory.");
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
  if (target === "user-dashboard" && state.user) {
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

    // Strict Sign-In verification
    if (!existing) {
      setLoginAlert(
        "No account found for this email",
        `We couldn't find ${normEmail} yet. Click the 'Create Account' tab above to register your account in seconds, then log in anytime.`,
        false
      );
      return false;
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

function enterGuestPractice() {
  state.guestMode = true;
  state.localAccount = null;
  savePortableSession(null);
  setLoginAlert("");
  setPortalAuthMode("guest");
  renderAuthHeader();
  switchView("home");
  showPrivacyBanner("Guest Practice Mode active — Voice DNA & Video & Voice Pitch Studio are ready locally.", "info");
}

async function handlePortalSignIn(intent) {
  if (!state.auth) {
    if (intent === "user") {
      setLoginAlert("Cloud sign-in unavailable here", "This host doesn't have Firebase Cloud connected yet — use Email Sign-In right below to create an encrypted device account instantly, or continue as Guest.", false);
    } else {
      setLoginAlert("Admin login requires Firebase Cloud", "Admin access is strictly locked to verified owner Google accounts.", false);
    }
    return;
  }
  try {
    sessionStorage.setItem(PORTAL_INTENT_KEY, intent);
  } catch {
    // ignore storage errors
  }
  setLoginAlert("");
  state.guestMode = false;

  if (state.auth.currentUser && state.user) {
    if (intent === "admin") {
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
    setPortalAuthMode(state.isAdmin ? "admin" : "user");
    renderAuthHeader();
    switchView("user-dashboard");
    return;
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(state.auth, provider);
  } catch (error) {
    const code = error?.code || "";
    // On standalone top-level deployments where popups are blocked, automatically fall back to redirect
    if (
      (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") &&
      isStandaloneTopWindow()
    ) {
      try {
        await signInWithRedirect(state.auth, provider);
        return;
      } catch (redirErr) {
        setLoginAlert("Sign-in notice", explainAuthError(redirErr), false);
        return;
      }
    }
    if (code !== "auth/popup-closed-by-user") {
      setLoginAlert("Sign-in notice", explainAuthError(error), false);
    }
  }
}

let isAuthBusy = false;

async function handleEmailAuth(mode) {
  if (isAuthBusy) return;
  const email = ($("#email-auth-input")?.value || "").trim();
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
    // If Firebase isn't configured/reachable on this host (e.g., static deploy), use Portable Device Auth seamlessly
    if (!state.auth) {
      await handlePortableEmailAuth(mode, email, password, name);
      return;
    }

    if (mode === "signup") {
      const cred = await createUserWithEmailAndPassword(state.auth, email, password);
      if (name) {
        try {
          await updateProfile(cred.user, { displayName: clampText(name, MAX_DISPLAY_NAME, "Aevlys Speaker") });
        } catch {
          // non-blocking
        }
      }
      try {
        await sendEmailVerification(cred.user);
      } catch {
        // non-blocking
      }
      showPrivacyBanner("Account created and signed in! Check your inbox to verify your email for cloud backup.", "info");
    } else {
      await signInWithEmailAndPassword(state.auth, email, password);
    }
  } catch (error) {
    const code = error?.code || "";
    // Automatic anywhere-deployment fallback when Firebase Email/Password isn't enabled, domain isn't authorized, or offline
    if (
      code === "auth/operation-not-allowed" ||
      code === "auth/unauthorized-domain" ||
      code === "auth/network-request-failed" ||
      code === "auth/web-storage-unsupported" ||
      code === "auth/internal-error"
    ) {
      await handlePortableEmailAuth(mode, email, password, name);
      return;
    }
    // If signing in and no cloud match, check if user registered on this device earlier
    if (mode === "signin" && (code === "auth/invalid-credential" || code === "auth/user-not-found")) {
      const localAccounts = loadPortableAccounts();
      if (localAccounts[email.toLowerCase()]) {
        await handlePortableEmailAuth("signin", email, password, name);
        return;
      }
    }
    setLoginAlert("Email sign-in notice", explainAuthError(error), false);
  } finally {
    isAuthBusy = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = prevLabel || (mode === "signup" ? "Create Free User Account" : "Sign In with Email");
    }
  }
}

async function handlePasswordReset() {
  if (!state.auth) {
    setLoginAlert("Reset on device account", "Cloud email reset isn't available on this host. You can sign in with a different email or continue as Guest.", false);
    return;
  }
  const email = ($("#email-auth-input")?.value || "").trim();
  if (!email) {
    setLoginAlert("Enter your email first", "Type your email address above, then click 'Forgot password?'.", false);
    return;
  }
  try {
    await sendPasswordResetEmail(state.auth, email);
    showPrivacyBanner(`Password reset email sent to ${email}.`, "info");
    setLoginAlert("");
  } catch (error) {
    setLoginAlert("Reset notice", explainAuthError(error), false);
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
  if (state.auth && state.auth.currentUser) {
    await signOut(state.auth);
  }
  state.guestMode = false;
  state.localAccount = null;
  savePortableSession(null);
  state.isAdmin = false;
  state.user = null;
  state.activePeer = null;
  state.activeThreadId = null;
  setPortalAuthMode("out");
  renderAuthHeader();
  renderGlobalPrivacyBanner();
  switchView("login");
  showPrivacyBanner("Signed out. Your private encryption keys stay safely on this device.", "info");
}

/* ---------- Wire UI Events ---------- */
function bindEvents() {
  $("#portal-user-signin")?.addEventListener("click", () => handlePortalSignIn("user"));
  $("#portal-admin-signin")?.addEventListener("click", () => handlePortalSignIn("admin"));
  $("#portal-guest-btn")?.addEventListener("click", enterGuestPractice);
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
  $("#user-gate-signin")?.addEventListener("click", () => handlePortalSignIn("user"));
  $("#admin-gate-signin")?.addEventListener("click", () => handlePortalSignIn("admin"));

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
    if (!state.user) return;
    await Promise.all([
      idbDelete(`ecdh_${state.user.uid}`),
      idbDelete(`vault_${state.user.uid}`),
    ]);
    await ensureLocalKeys(state.user.uid, true);
    await publishPublicKey(undefined, state.discoverableSelf !== false);
    showPrivacyBanner("Local device keys wiped and freshly rotated.", "info");
    await renderUserDashboard();
  });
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

  // Restore portable device session seamlessly on any host/app
  const savedPortable = loadPortableSession();
  if (savedPortable) {
    state.localAccount = savedPortable;
    setPortalAuthMode("user");
    renderAuthHeader();
    switchView("user-dashboard");
  } else {
    switchView("login");
  }

  try {
    const resp = await fetch("/firebase-applet-config.json", { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} loading Firebase config`);
    const cfg = await resp.json();
    state.firebaseConfig = cfg;
    state.app = initializeApp(cfg);
    state.db = getFirestore(state.app, cfg.firestoreDatabaseId);
    state.auth = getAuth(state.app);
    await setPersistence(state.auth, browserLocalPersistence).catch(() => {});
    if (isStandaloneTopWindow()) {
      await getRedirectResult(state.auth).catch(() => null);
    }
    state.ready = true;

    testConnection();

    onAuthStateChanged(state.auth, async (user) => {
      teardownChatListener();
      state.user = user || null;
      if (!user) {
        state.isAdmin = false;
        if (!state.guestMode && !state.localAccount) {
          setPortalAuthMode("out");
          renderAuthHeader();
          renderGlobalPrivacyBanner();
          switchView("login");
        }
        return;
      }

      state.guestMode = false;
      state.localAccount = null;
      savePortableSession(null);
      let intent = null;
      try {
        intent = sessionStorage.getItem(PORTAL_INTENT_KEY);
      } catch {
        intent = null;
      }

      state.isAdmin = await checkAdminStatus(user);
      await ensureUserRecords(user);

      // Strictly lock Admin Log In to verified owner/allowlisted Admin accounts
      if (intent === "admin" && !state.isAdmin) {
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
      const landing =
        intent === "admin"
          ? "admin-dashboard"
          : intent === "user"
          ? "user-dashboard"
          : state.isAdmin
          ? "admin-dashboard"
          : "user-dashboard";

      setPortalAuthMode(state.isAdmin ? "admin" : "user");
      await logAudit(
        "sign_in",
        "layer1_security",
        `Signed in (${landing === "admin-dashboard" ? "Admin Portal" : "User Portal"}).`
      );
      renderAuthHeader();
      await loadPlatformConfig();
      await loadUserDashboardData();
      if (state.isAdmin) {
        await loadAdminDashboardData();
      }
      switchView(landing);
    });
  } catch (error) {
    console.error("Failed to initialize Aevlys Security:", error);
    if (!state.localAccount) {
      setLoginAlert("Offline / portable mode", "Cloud sync isn't connected on this deployment — Email Sign-In (encrypted device account) and Guest Practice work right away.", false);
    }
  }
}

init();
