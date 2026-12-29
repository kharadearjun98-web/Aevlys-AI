import express from "express";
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

app.use((_req, res, next) => {
  res.setHeader("Permissions-Policy", "microphone=(self), camera=(self)");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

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
    modes: ["google", "email_cloud", "email_portable", "guest"],
    adminRestricted: true,
  });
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

app.listen(PORT, HOST, () => {
  console.log(`Aevlys AI is running at http://${HOST}:${PORT}/`);
});
