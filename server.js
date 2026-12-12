require("dotenv").config();
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;
const ONLINE_WINDOW_SEC = 90; // device considered online if beaconed within this window

app.use(express.json({ limit: "2mb" }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 12 },
  })
);
app.use(express.static(path.join(__dirname, "public")));
app.use("/firmware", express.static(path.join(__dirname, "uploads")));

const upload = multer({ dest: path.join(__dirname, "uploads") });

function now() {
  return Math.floor(Date.now() / 1000);
}

function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  return res.status(401).json({ error: "unauthenticated" });
}

function logEvent(mac, direction, message) {
  db.prepare("INSERT INTO logs (mac, ts, direction, message) VALUES (?, ?, ?, ?)").run(
    mac,
    now(),
    direction,
    typeof message === "string" ? message : JSON.stringify(message)
  );
}

/* ---------------- Device-facing API (called by the ESP32-C6 boards) ---------------- */

// Boards check in here periodically. Matches the beacon shape seen in the old firmware.
app.post("/api/beacon", (req, res) => {
  const b = req.body || {};
  if (!b.mac) return res.status(400).json({ error: "mac required" });

  const existing = db.prepare("SELECT * FROM devices WHERE mac = ?").get(b.mac);

  db.prepare(
    `INSERT INTO devices (mac, name, model, fw, ip, flash_mb, cpu_mhz, vin, ssid, rssi, uptime, door, charge, charges, peak, last_dur, last_seen)
     VALUES (@mac, @name, @model, @fw, @ip, @flash_mb, @cpu_mhz, @vin, @ssid, @rssi, @uptime, @door, @charge, @charges, @peak, @last_dur, @last_seen)
     ON CONFLICT(mac) DO UPDATE SET
       name=excluded.name, model=excluded.model, fw=excluded.fw, ip=excluded.ip,
       flash_mb=excluded.flash_mb, cpu_mhz=excluded.cpu_mhz, vin=excluded.vin, ssid=excluded.ssid,
       rssi=excluded.rssi, uptime=excluded.uptime, door=excluded.door, charge=excluded.charge,
       charges=excluded.charges, peak=excluded.peak, last_dur=excluded.last_dur, last_seen=excluded.last_seen`
  ).run({
    mac: b.mac,
    name: b.name || null,
    model: b.model || "ESP32-C6",
    fw: b.fw || null,
    ip: b.ip || null,
    flash_mb: b.flash_mb || null,
    cpu_mhz: b.cpu_mhz || null,
    vin: b.vin || null,
    ssid: b.ssid || null,
    rssi: b.rssi || null,
    uptime: b.uptime || null,
    door: b.door || null,
    charge: b.charge || null,
    charges: b.charges || null,
    peak: b.peak || null,
    last_dur: b.lastDur || null,
    last_seen: now(),
  });

  logEvent(b.mac, "in", b);

  const device = db.prepare("SELECT * FROM devices WHERE mac = ?").get(b.mac);

  const response = { ota: null, command: null };
  if (device.pending_ota_url) {
    response.ota = { url: device.pending_ota_url, version: device.pending_ota_version };
  }
  if (device.pending_command) {
    response.command = device.pending_command;
  }

  res.json(response);
});

// Boards report the result of a queued OTA or command here.
app.post("/api/inbox/:mac", (req, res) => {
  const mac = req.params.mac;
  const body = req.body || {};
  logEvent(mac, "in", body);

  // Clear the pending job once the device confirms it (success or failure both clear it,
  // so a bad firmware doesn't get retried forever without an explicit re-push).
  if (body.ota_result) {
    db.prepare("UPDATE devices SET pending_ota_url = NULL, pending_ota_version = NULL WHERE mac = ?").run(mac);
  }
  if (body.command_result) {
    db.prepare("UPDATE devices SET pending_command = NULL WHERE mac = ?").run(mac);
  }

  res.json({ ok: true });
});

/* ---------------- Admin auth ---------------- */

app.post("/api/login", (req, res) => {
  const { username, password } = req.body || {};
  const admin = db.prepare("SELECT * FROM admins WHERE username = ?").get(username);
  if (!admin || !bcrypt.compareSync(password || "", admin.password_hash)) {
    return res.status(401).json({ error: "invalid credentials" });
  }
  req.session.user = username;
  res.json({ ok: true });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get("/api/me", (req, res) => {
  res.json({ user: req.session.user || null });
});

app.post("/api/change-password", requireAuth, (req, res) => {
  const { newPassword } = req.body || {};
  if (!newPassword || newPassword.length < 8) {
    return res.status(400).json({ error: "password must be at least 8 characters" });
  }
  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare("UPDATE admins SET password_hash = ? WHERE username = ?").run(hash, req.session.user);
  res.json({ ok: true });
});

/* ---------------- Admin-facing dashboard API ---------------- */

app.get("/api/devices", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT * FROM devices ORDER BY last_seen DESC").all();
  const nowTs = now();
  const withStatus = rows.map((d) => ({
    ...d,
    online: nowTs - (d.last_seen || 0) < ONLINE_WINDOW_SEC,
  }));
  res.json(withStatus);
});

app.get("/api/devices/:mac/logs", requireAuth, (req, res) => {
  const rows = db
    .prepare("SELECT * FROM logs WHERE mac = ? ORDER BY ts DESC LIMIT 100")
    .all(req.params.mac);
  res.json(rows);
});

// Queue a command for a device; it's delivered the next time that device beacons in.
app.post("/api/devices/:mac/command", requireAuth, (req, res) => {
  const { command } = req.body || {};
  if (!command) return res.status(400).json({ error: "command required" });
  db.prepare("UPDATE devices SET pending_command = ? WHERE mac = ?").run(command, req.params.mac);
  res.json({ ok: true });
});

// Upload a firmware .bin and record it.
app.post("/api/firmware/upload", requireAuth, upload.single("firmware"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "firmware file required" });
  const version = req.body.version || "unknown";
  const finalName = `fw_${version}_${req.file.filename}.bin`;
  fs.renameSync(req.file.path, path.join(__dirname, "uploads", finalName));
  db.prepare("INSERT INTO firmware (version, filename, uploaded_at) VALUES (?, ?, ?)").run(
    version,
    finalName,
    now()
  );
  res.json({ ok: true, url: `/firmware/${finalName}`, version });
});

app.get("/api/firmware", requireAuth, (req, res) => {
  res.json(db.prepare("SELECT * FROM firmware ORDER BY uploaded_at DESC").all());
});

// Queue an OTA for one device (by mac) using a previously uploaded firmware.
app.post("/api/devices/:mac/ota", requireAuth, (req, res) => {
  const { url, version } = req.body || {};
  if (!url) return res.status(400).json({ error: "url required" });
  db.prepare("UPDATE devices SET pending_ota_url = ?, pending_ota_version = ? WHERE mac = ?").run(
    url,
    version || null,
    req.params.mac
  );
  res.json({ ok: true });
});

// Queue the same OTA for every known device (fleet-wide rollout).
app.post("/api/firmware/push-all", requireAuth, (req, res) => {
  const { url, version } = req.body || {};
  if (!url) return res.status(400).json({ error: "url required" });
  db.prepare("UPDATE devices SET pending_ota_url = ?, pending_ota_version = ?").run(url, version || null);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`CarForLovers Hub listening on port ${PORT}`);
});
