import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const HOST = "0.0.0.0";
const OXFORD_LANGUAGE = process.env.OXFORD_LANGUAGE || "en-gb";
const OXFORD_APP_ID = process.env.OXFORD_APP_ID || "";
const OXFORD_APP_KEY = process.env.OXFORD_APP_KEY || "";
const OXFORD_API_ROOT = (
  process.env.OXFORD_API_ROOT ||
  "https://od-api-sandbox.oxforddictionaries.com:443/api/v2"
).replace(/\/+$/, "");

function findPronunciations(payload) {
  const phonetics = [];
  for (const result of payload?.results || []) {
    for (const lexicalEntry of result?.lexicalEntries || []) {
      for (const pronunciation of lexicalEntry?.pronunciations || []) {
        const ipa = pronunciation?.phoneticSpelling;
        if (ipa) {
          phonetics.push({
            ipa,
            dialect: pronunciation?.dialects || [],
            audio: pronunciation?.audioFile ?? null,
          });
        }
      }
    }
  }
  const unique = [];
  const seen = new Set();
  for (const item of phonetics) {
    if (!seen.has(item.ipa)) {
      seen.add(item.ipa);
      unique.push(item);
    }
  }
  return unique;
}

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "16kb" }));

app.use((_req, res, next) => {
  res.setHeader("Permissions-Policy", "microphone=(self), camera=(self)");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  next();
});

/* ---------- Universal User Auth API (Zero Firebase Required · Strictly role: "user") ---------- */
const SESSION_COOKIE = "aevlys_user_session";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || "").trim();
const IS_VERCEL = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const LOCAL_DATA_DIR = path.resolve(__dirname, "data");
const TMP_DATA_DIR = path.resolve(os.tmpdir(), "aevlys-data");
let activeDataDir = IS_VERCEL ? TMP_DATA_DIR : LOCAL_DATA_DIR;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 30;
const authAttempts = new Map();
const memUsersFallback = Object.create(null);

function getUsersFile(dir = activeDataDir) {
  return path.resolve(dir, "users.json");
}

function b64Url(buf) {
  return Buffer.from(buf).toString("base64url");
}

function readUsersStore() {
  try {
    const file = getUsersFile();
    if (!file.startsWith(activeDataDir + path.sep)) return { ...memUsersFallback };
    if (!fs.existsSync(file)) return { ...memUsersFallback };
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...memUsersFallback, ...parsed };
    }
    return { ...memUsersFallback };
  } catch {
    return { ...memUsersFallback };
  }
}

function writeUsersStore(store) {
  Object.assign(memUsersFallback, store);
  const dirsToTry = activeDataDir === TMP_DATA_DIR ? [TMP_DATA_DIR] : [LOCAL_DATA_DIR, TMP_DATA_DIR];
  for (const dir of dirsToTry) {
    try {
      const target = getUsersFile(dir);
      if (!target.startsWith(dir + path.sep)) continue;
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmpFile = path.resolve(dir, `users.${crypto.randomBytes(6).toString("hex")}.tmp`);
      if (!tmpFile.startsWith(dir + path.sep)) continue;
      fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), { mode: 0o600 });
      fs.renameSync(tmpFile, target);
      activeDataDir = dir;
      return;
    } catch (err) {
      if (err && (err.code === "EROFS" || err.code === "EACCES" || err.code === "EPERM")) {
        continue;
      }
      throw err;
    }
  }
}

function scryptHashAsync(password, saltHex) {
  return new Promise((resolve, reject) => {
    const salt = saltHex ? Buffer.from(saltHex, "hex") : crypto.randomBytes(16);
    crypto.scrypt(password, salt, 32, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) reject(err);
      else resolve({ salt: salt.toString("hex"), hash: derived.toString("hex") });
    });
  });
}

function signSessionToken(user) {
  const payload = {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    role: "user", // Strictly standard user; never grants Admin
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SEC,
  };
  const body = b64Url(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload || payload.role !== "user" || typeof payload.email !== "string") return null;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return {
      uid: String(payload.uid || ""),
      email: String(payload.email),
      displayName: String(payload.displayName || payload.email.split("@")[0]),
      role: "user",
      mode: "server",
    };
  } catch {
    return null;
  }
}

function parseCookies(header) {
  const out = {};
  if (!header || typeof header !== "string") return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

function extractSessionToken(req) {
  const auth = req.get("authorization") || "";
  if (auth.startsWith("Bearer ")) {
    const tok = auth.slice(7).trim();
    if (tok) return tok;
  }
  const cookies = parseCookies(req.get("cookie") || "");
  return cookies[SESSION_COOKIE] || "";
}

function isHttpsRequest(req) {
  const proto = (req.get("x-forwarded-proto") || "").split(",")[0].trim().toLowerCase();
  return req.secure || proto === "https";
}

function setSessionCookie(req, res, token) {
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
  ];
  if (isHttpsRequest(req)) {
    attrs.push("Secure", "SameSite=None", "Partitioned");
  } else {
    attrs.push("SameSite=Lax");
  }
  res.setHeader("Set-Cookie", attrs.join("; "));
}

function clearSessionCookie(req, res) {
  const attrs = [`${SESSION_COOKIE}=`, "Path=/", "HttpOnly", "Max-Age=0"];
  if (isHttpsRequest(req)) {
    attrs.push("Secure", "SameSite=None", "Partitioned");
  } else {
    attrs.push("SameSite=Lax");
  }
  res.setHeader("Set-Cookie", attrs.join("; "));
}

function verifyMutationOrigin(req, res, next) {
  if (req.get("x-requested-with") === "AevlysClient") return next();
  const origin = req.get("origin");
  if (!origin) return next();
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = ((req.get("x-forwarded-host") || req.get("host") || "").split(",")[0]).trim().toLowerCase();
    if (originHost && expectedHost && originHost === expectedHost) {
      return next();
    }
  } catch {
    // reject invalid origin below
  }
  return res.status(403).json({ error: "Invalid request origin." });
}

function checkRateLimit(req) {
  const ip = (req.ip || req.socket?.remoteAddress || "unknown").slice(0, 64);
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    authAttempts.set(ip, { start: now, count: 1 });
    return true;
  }
  entry.count += 1;
  if (authAttempts.size > 2000) {
    for (const [k, v] of authAttempts.entries()) {
      if (now - v.start > RATE_WINDOW_MS) authAttempts.delete(k);
    }
  }
  return entry.count <= RATE_MAX_ATTEMPTS;
}

app.get("/api/oxford", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  const wordParam = req.query.word;
  const word = typeof wordParam === "string" ? wordParam.trim() : "";
  if (!word) {
    return res.status(400).json({ error: "Missing word parameter." });
  }
  if (!OXFORD_APP_ID || !OXFORD_APP_KEY) {
    return res.status(503).json({
      error: "Oxford API credentials are not configured.",
      required: ["OXFORD_APP_ID", "OXFORD_APP_KEY"],
    });
  }

  const normalizedSlug = word
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
  if (!normalizedSlug) {
    return res.status(400).json({ error: "Invalid word parameter." });
  }

  const wordId = encodeURIComponent(normalizedSlug);
  const url = `${OXFORD_API_ROOT}/entries/${encodeURIComponent(OXFORD_LANGUAGE)}/${wordId}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        app_id: OXFORD_APP_ID,
        app_key: OXFORD_APP_KEY,
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return res
        .status(response.status)
        .json({ error: `Oxford API returned HTTP ${response.status}.` });
    }

    const payload = await response.json();
    return res.status(200).json({
      word,
      language: OXFORD_LANGUAGE,
      pronunciations: findPronunciations(payload),
    });
  } catch (error) {
    if (error && error.name === "AbortError") {
      return res.status(502).json({ error: "Could not reach the Oxford API." });
    }
    if (error instanceof SyntaxError) {
      return res
        .status(502)
        .json({ error: "Oxford API response could not be processed." });
    }
    return res.status(502).json({ error: "Could not reach the Oxford API." });
  } finally {
    clearTimeout(timeout);
  }
});

app.get("/api/auth/health", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({
    ok: true,
    host: req.hostname || "",
    vercel: IS_VERCEL,
    googleClientId: GOOGLE_CLIENT_ID || null,
    modes: GOOGLE_CLIENT_ID
      ? ["google_direct", "server_email", "email_portable", "guest"]
      : ["server_email", "google", "email_portable", "guest"],
    adminRestricted: true,
  });
});

app.get("/api/auth/me", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const user = verifySessionToken(extractSessionToken(req));
  return res.status(200).json({ user: user || null });
});

app.post("/api/auth/register", verifyMutationOrigin, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!checkRateLimit(req)) {
    return res.status(429).json({ error: "Too many attempts. Please wait a few minutes and try again." });
  }
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const rawName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";

  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return res.status(400).json({ code: "invalid_email", error: "Enter a valid email address." });
  }
  if (!password || password.length < 6 || password.length > 128) {
    return res.status(400).json({ code: "weak_password", error: "Password must be between 6 and 128 characters." });
  }
  const displayName = (rawName || email.split("@")[0] || "Speaker").slice(0, 80);

  try {
    const store = readUsersStore();
    if (store[email]) {
      return res.status(409).json({
        code: "already_exists",
        error: "An account with this email already exists. Switch to Sign In and enter your password.",
      });
    }
    const { salt, hash } = await scryptHashAsync(password, null);
    const record = {
      uid: `usr_${crypto.randomBytes(10).toString("hex")}`,
      email,
      displayName,
      salt,
      hash,
      role: "user", // Strictly locked to standard user
      createdAt: new Date().toISOString(),
    };
    store[email] = record;
    writeUsersStore(store);

    const user = {
      uid: record.uid,
      email: record.email,
      displayName: record.displayName,
      role: "user",
      mode: "server",
    };
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    return res.status(201).json({ user, token });
  } catch (err) {
    console.error("Register error:", err?.message || err);
    return res.status(500).json({ error: "Could not create account right now." });
  }
});

app.post("/api/auth/login", verifyMutationOrigin, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!checkRateLimit(req)) {
    return res.status(429).json({ error: "Too many attempts. Please wait a few minutes and try again." });
  }
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  if (!email || !EMAIL_RE.test(email)) {
    return res.status(400).json({ code: "invalid_email", error: "Enter a valid email address." });
  }
  if (!password || password.length < 6 || password.length > 128) {
    return res.status(400).json({ code: "weak_password", error: "Enter a valid password (at least 6 characters)." });
  }

  try {
    const store = readUsersStore();
    const existing = store[email];
    if (!existing) {
      // Seamless first-time access: create a new standard user account immediately with salted scrypt hash.
      // Existing accounts always require strict password verification below.
      const rawName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
      const displayName = (rawName || email.split("@")[0] || "Speaker").slice(0, 80);
      const { salt, hash } = await scryptHashAsync(password, null);
      const record = {
        uid: `usr_${crypto.randomBytes(10).toString("hex")}`,
        email,
        displayName,
        salt,
        hash,
        role: "user", // Strictly locked to standard user
        createdAt: new Date().toISOString(),
      };
      store[email] = record;
      writeUsersStore(store);

      const newUser = {
        uid: record.uid,
        email: record.email,
        displayName: record.displayName,
        role: "user",
        mode: "server",
      };
      const newToken = signSessionToken(newUser);
      setSessionCookie(req, res, newToken);
      return res.status(201).json({ user: newUser, token: newToken, created: true });
    }
    const { hash } = await scryptHashAsync(password, existing.salt);
    const a = Buffer.from(hash, "hex");
    const b = Buffer.from(existing.hash, "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({
        code: "wrong_password",
        error: "Incorrect password for this email. Double-check it and try again.",
      });
    }
    const user = {
      uid: existing.uid,
      email: existing.email,
      displayName: existing.displayName,
      role: "user", // Strictly locked to standard user
      mode: "server",
    };
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    return res.status(200).json({ user, token, created: false });
  } catch (err) {
    console.error("Login error:", err?.message || err);
    return res.status(500).json({ error: "Could not sign in right now." });
  }
});

app.post("/api/auth/google", verifyMutationOrigin, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!checkRateLimit(req)) {
    return res.status(429).json({ error: "Too many attempts. Please wait a few minutes and try again." });
  }
  if (!GOOGLE_CLIENT_ID) {
    return res.status(503).json({ code: "google_not_configured", error: "Direct Google Sign-In is not configured on this server." });
  }
  const credential = typeof req.body?.credential === "string" ? req.body.credential.trim() : "";
  if (!credential || credential.length > 4096 || credential.split(".").length !== 3) {
    return res.status(400).json({ code: "invalid_credential", error: "Invalid Google credential." });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const verifyRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
      { signal: controller.signal }
    );
    if (!verifyRes.ok) {
      return res.status(401).json({ code: "invalid_token", error: "Google token verification failed." });
    }
    const claims = await verifyRes.json();
    const validIss = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
    const audMatches = claims.aud === GOOGLE_CLIENT_ID;
    const expOk = Number(claims.exp) > Math.floor(Date.now() / 1000);
    const emailVerified = claims.email_verified === true || claims.email_verified === "true";
    const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";

    if (!validIss || !audMatches || !expOk || !emailVerified || !EMAIL_RE.test(email)) {
      return res.status(401).json({ code: "unverified_token", error: "Google account could not be verified." });
    }

    const displayName = (typeof claims.name === "string" && claims.name.trim()
      ? claims.name.trim()
      : email.split("@")[0] || "Speaker"
    ).slice(0, 80);

    const store = readUsersStore();
    let record = store[email];
    const created = !record;
    if (!record) {
      record = {
        uid: `goo_${crypto.createHash("sha256").update(String(claims.sub || email)).digest("hex").slice(0, 20)}`,
        email,
        displayName,
        salt: "",
        hash: "",
        role: "user", // Strictly locked to standard user; never grants Admin
        provider: "google",
        createdAt: new Date().toISOString(),
      };
      store[email] = record;
      writeUsersStore(store);
    }

    const user = {
      uid: record.uid,
      email: record.email,
      displayName: displayName || record.displayName,
      role: "user", // Strictly locked to standard user
      mode: "server_google",
    };
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    return res.status(created ? 201 : 200).json({ user, token, created });
  } catch (err) {
    console.error("Google auth verify error:", err?.message || err);
    return res.status(502).json({ error: "Could not verify Google sign-in right now." });
  } finally {
    clearTimeout(timeout);
  }
});

app.post("/api/auth/logout", verifyMutationOrigin, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  clearSessionCookie(req, res);
  return res.status(200).json({ ok: true });
});

const indexHtmlPath = path.join(__dirname, "index.html");
const securityModulePath = path.join(__dirname, "aevlys-security.js");
const scienceModulePath = path.join(__dirname, "aevlys-science.js");
const gestureModulePath = path.join(__dirname, "aevlys-gesture.js");
const firebaseConfigPath = path.join(__dirname, "firebase-applet-config.json");

app.get("/", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(indexHtmlPath);
});

app.get("/index.html", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(indexHtmlPath);
});

app.get("/aevlys-security.js", (_req, res) => {
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(securityModulePath);
});

app.get("/aevlys-science.js", (_req, res) => {
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(scienceModulePath);
});

app.get("/aevlys-gesture.js", (_req, res) => {
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(gestureModulePath);
});

app.get("/firebase-applet-config.json", (_req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(firebaseConfigPath);
});

export default app;

if (!process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`Aevlys AI is running at http://${HOST}:${PORT}/`);
  });
}
