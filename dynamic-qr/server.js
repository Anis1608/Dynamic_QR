const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const QRCode = require("qrcode");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const DATA_FILE = path.join(__dirname, "links.json");
const DASHBOARD_FILE = path.join(__dirname, "public", "index.html");
const ADMIN_KEY = process.env.ADMIN_KEY || "";

const SLUG_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,40}$/;
const MAX_BODY_BYTES = 128 * 1024;
const ALLOWED_MODES = new Set(["single", "rotate", "random"]);

function createDefaultStore() {
  return {
    publicBaseUrl: "",
    links: {
      main: {
        label: "Main Printed QR",
        mode: "single",
        target: "https://www.google.com",
        targets: [
          "https://www.google.com",
          "https://www.youtube.com",
          "https://github.com"
        ],
        nextIndex: 0,
        scans: 0,
        lastScanAt: null,
        lastTarget: null
      }
    }
  };
}

function loadStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      const initial = createDefaultStore();
      saveStore(initial);
      return initial;
    }
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.links !== "object") {
      throw new Error("Invalid links.json structure");
    }
    if (!parsed.links.main) {
      parsed.links.main = createDefaultStore().links.main;
    }
    if (typeof parsed.publicBaseUrl !== "string") {
      parsed.publicBaseUrl = "";
    }
    return parsed;
  } catch (err) {
    console.error("Failed to load links.json, using default:", err.message);
    return createDefaultStore();
  }
}

function saveStore(data) {
  const payload = JSON.stringify(data, null, 2);
  const tmpFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, payload, "utf8");
  try {
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    // Fallback on Windows if target is momentarily locked
    fs.writeFileSync(DATA_FILE, payload, "utf8");
    try {
      fs.unlinkSync(tmpFile);
    } catch (_) {
      // Ignore cleanup error
    }
  }
}

let store = loadStore();

function isValidHttpUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_) {
    return false;
  }
}

function normalizeBaseUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return isValidHttpUrl(trimmed) ? trimmed : null;
}

function hashSecret(val) {
  return crypto.createHash("sha256").update(String(val)).digest();
}

function isAuthorized(req) {
  if (!ADMIN_KEY) return true;
  const provided = req.headers["x-admin-key"];
  if (typeof provided !== "string" || !provided) return false;
  return crypto.timingSafeEqual(hashSecret(provided), hashSecret(ADMIN_KEY));
}

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(payload);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(text);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (_) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function getRequestBaseUrl(req) {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const proto =
    typeof forwardedProto === "string"
      ? forwardedProto.split(",")[0].trim()
      : "http";
  const host = req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function pickDestination(entry) {
  const validTargets = Array.isArray(entry.targets)
    ? entry.targets.filter(isValidHttpUrl)
    : [];

  if (entry.mode === "rotate" && validTargets.length > 0) {
    const idx = Number.isInteger(entry.nextIndex)
      ? Math.abs(entry.nextIndex) % validTargets.length
      : 0;
    entry.nextIndex = (idx + 1) % validTargets.length;
    return validTargets[idx];
  }

  if (entry.mode === "random" && validTargets.length > 0) {
    const idx = crypto.randomInt(0, validTargets.length);
    return validTargets[idx];
  }

  if (isValidHttpUrl(entry.target)) {
    return entry.target.trim();
  }

  if (validTargets.length > 0) {
    return validTargets[0];
  }

  return null;
}

function handleRedirect(res, slug) {
  const entry = store.links[slug];
  if (!entry) {
    sendText(res, 404, `QR link "${slug}" not found.`);
    return;
  }

  const destination = pickDestination(entry);
  if (!destination) {
    sendText(res, 500, `No valid destination URL configured for "${slug}".`);
    return;
  }

  entry.scans = (Number(entry.scans) || 0) + 1;
  entry.lastScanAt = new Date().toISOString();
  entry.lastTarget = destination;

  try {
    saveStore(store);
  } catch (err) {
    console.error("Failed to save scan stats:", err.message);
  }

  // Always use 302 + no-store so phones never cache an old destination URL
  res.writeHead(302, {
    Location: destination,
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    Pragma: "no-cache",
    Expires: "0",
    "Surrogate-Control": "no-store",
    "Referrer-Policy": "no-referrer"
  });
  res.end(`Redirecting to ${destination}`);
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url || "/", `http://localhost:${PORT}`);
    const pathname = urlObj.pathname;
    const method = req.method || "GET";

    // Health check endpoint for hosting providers
    if (method === "GET" && pathname === "/health") {
      sendJson(res, 200, { ok: true, links: Object.keys(store.links).length });
      return;
    }

    // Dynamic redirect routes (the URL encoded inside the printed QR code)
    if (method === "GET" && (pathname === "/go" || pathname === "/go/")) {
      handleRedirect(res, "main");
      return;
    }

    if (method === "GET" && pathname.startsWith("/go/")) {
      const slug = decodeURIComponent(pathname.slice(4)).replace(/\/+$/, "");
      if (!SLUG_REGEX.test(slug)) {
        sendText(res, 400, "Invalid QR slug.");
        return;
      }
      handleRedirect(res, slug);
      return;
    }

    // Admin Dashboard HTML
    if (method === "GET" && pathname === "/") {
      const html = fs.readFileSync(DASHBOARD_FILE, "utf8");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      res.end(html);
      return;
    }

    // Public QR image generator endpoint
    if (method === "GET" && pathname === "/api/qr") {
      const targetUrl = urlObj.searchParams.get("url") || "";
      const format = (urlObj.searchParams.get("format") || "svg").toLowerCase();
      const shouldDownload = urlObj.searchParams.get("download") === "1";
      const fileBase = (urlObj.searchParams.get("name") || "dynamic-qr").replace(
        /[^a-zA-Z0-9_-]/g,
        ""
      ) || "dynamic-qr";

      if (!isValidHttpUrl(targetUrl)) {
        sendJson(res, 400, { error: "Provide a valid http:// or https:// URL." });
        return;
      }

      const qrOptions = {
        errorCorrectionLevel: "H",
        margin: 4,
        width: 1200,
        color: {
          dark: "#000000",
          light: "#FFFFFF"
        }
      };

      if (format === "png") {
        const pngBuffer = await QRCode.toBuffer(targetUrl, {
          ...qrOptions,
          type: "png"
        });
        const headers = {
          "Content-Type": "image/png",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        };
        if (shouldDownload) {
          headers["Content-Disposition"] = `attachment; filename="${fileBase}.png"`;
        }
        res.writeHead(200, headers);
        res.end(pngBuffer);
        return;
      }

      const svgText = await QRCode.toString(targetUrl, {
        ...qrOptions,
        type: "svg"
      });
      const headers = {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      };
      if (shouldDownload) {
        headers["Content-Disposition"] = `attachment; filename="${fileBase}.svg"`;
      }
      res.writeHead(200, headers);
      res.end(svgText);
      return;
    }

    // Auth status endpoint (unauthenticated)
    if (method === "GET" && pathname === "/api/auth-status") {
      sendJson(res, 200, {
        authRequired: Boolean(ADMIN_KEY),
        authorized: isAuthorized(req)
      });
      return;
    }

    // Protected API routes below
    if (pathname.startsWith("/api/")) {
      if (!isAuthorized(req)) {
        sendJson(res, 401, {
          error: "Unauthorized. Enter the correct ADMIN_KEY."
        });
        return;
      }

      if (method === "GET" && pathname === "/api/config") {
        sendJson(res, 200, {
          authRequired: Boolean(ADMIN_KEY),
          publicBaseUrl: store.publicBaseUrl,
          detectedBaseUrl: getRequestBaseUrl(req),
          links: store.links
        });
        return;
      }

      if (method === "POST" && pathname === "/api/settings") {
        const body = await readJsonBody(req);
        const normalized = normalizeBaseUrl(body.publicBaseUrl || "");
        if (normalized === null) {
          sendJson(res, 400, {
            error: "Public Base URL must be empty or a valid http:// / https:// URL."
          });
          return;
        }
        store.publicBaseUrl = normalized;
        saveStore(store);
        sendJson(res, 200, { ok: true, publicBaseUrl: store.publicBaseUrl });
        return;
      }

      if (pathname.startsWith("/api/links/")) {
        const remainder = decodeURIComponent(pathname.slice("/api/links/".length));
        const parts = remainder.split("/").filter(Boolean);
        const slug = parts[0] || "";
        const action = parts[1] || "";

        if (!SLUG_REGEX.test(slug)) {
          sendJson(res, 400, {
            error: "Slug must start with a letter/number and only use letters, numbers, - or _."
          });
          return;
        }

        if (method === "POST" && action === "reset") {
          const entry = store.links[slug];
          if (!entry) {
            sendJson(res, 404, { error: "QR link not found." });
            return;
          }
          entry.scans = 0;
          entry.nextIndex = 0;
          entry.lastScanAt = null;
          entry.lastTarget = null;
          saveStore(store);
          sendJson(res, 200, { ok: true, entry });
          return;
        }

        if (method === "POST" && !action) {
          const body = await readJsonBody(req);
          const existing = store.links[slug];
          const label =
            typeof body.label === "string" && body.label.trim()
              ? body.label.trim().slice(0, 60)
              : existing?.label || slug;
          const mode = ALLOWED_MODES.has(body.mode)
            ? body.mode
            : existing?.mode || "single";

          const target =
            typeof body.target === "string"
              ? body.target.trim()
              : existing?.target || "";

          const rawTargets = Array.isArray(body.targets)
            ? body.targets
            : typeof body.targets === "string"
              ? body.targets.split(/\r?\n/)
              : existing?.targets || [];
          const targets = rawTargets
            .map((t) => String(t).trim())
            .filter(Boolean);

          if (mode === "single" && !isValidHttpUrl(target)) {
            sendJson(res, 400, {
              error: "Target URL must start with http:// or https://."
            });
            return;
          }

          if ((mode === "rotate" || mode === "random")) {
            if (targets.length === 0) {
              sendJson(res, 400, {
                error: "Add at least one URL in the rotation/random list."
              });
              return;
            }
            const badUrl = targets.find((t) => !isValidHttpUrl(t));
            if (badUrl) {
              sendJson(res, 400, {
                error: `Invalid URL in list: ${badUrl} (must start with http:// or https://)`
              });
              return;
            }
          }

          if (target && !isValidHttpUrl(target)) {
            sendJson(res, 400, {
              error: "Target URL must start with http:// or https://."
            });
            return;
          }

          store.links[slug] = {
            label,
            mode,
            target: target || targets[0],
            targets: targets.length > 0 ? targets : [target],
            nextIndex: existing ? existing.nextIndex || 0 : 0,
            scans: existing ? existing.scans || 0 : 0,
            lastScanAt: existing ? existing.lastScanAt || null : null,
            lastTarget: existing ? existing.lastTarget || null : null
          };

          if (store.links[slug].nextIndex >= store.links[slug].targets.length) {
            store.links[slug].nextIndex = 0;
          }

          saveStore(store);
          sendJson(res, 200, { ok: true, slug, entry: store.links[slug] });
          return;
        }

        if (method === "DELETE" && !action) {
          if (slug === "main") {
            sendJson(res, 400, { error: 'Cannot delete the default "main" QR link.' });
            return;
          }
          if (!store.links[slug]) {
            sendJson(res, 404, { error: "QR link not found." });
            return;
          }
          delete store.links[slug];
          saveStore(store);
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      sendJson(res, 404, { error: "API route not found." });
      return;
    }

    sendText(res, 404, "Not found.");
  } catch (err) {
    console.error("Request error:", err);
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log("========================================");
  console.log("  Dynamic QR Redirect Server is LIVE!");
  console.log("========================================");
  console.log(`  Admin Panel : http://localhost:${PORT}/`);
  console.log(`  Fixed QR URL: http://localhost:${PORT}/go`);
  console.log(`  Config File : ${DATA_FILE}`);
  console.log(`  Admin Lock  : ${ADMIN_KEY ? "ENABLED (ADMIN_KEY set)" : "OFF (set ADMIN_KEY env to lock)"}`);
  console.log("========================================");
});
