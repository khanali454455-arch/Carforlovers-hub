const Database = require("better-sqlite3");
const path = require("path");
const bcrypt = require("bcryptjs");

const db = new Database(path.join(__dirname, "data", "hub.db"));

db.exec(`
CREATE TABLE IF NOT EXISTS devices (
  mac TEXT PRIMARY KEY,
  name TEXT,
  model TEXT,
  fw TEXT,
  ip TEXT,
  flash_mb INTEGER,
  cpu_mhz INTEGER,
  vin TEXT,
  ssid TEXT,
  rssi INTEGER,
  uptime INTEGER,
  door TEXT,
  charge TEXT,
  charges INTEGER,
  peak INTEGER,
  last_dur INTEGER,
  can1_ok INTEGER,
  can2_ok INTEGER,
  last_seen INTEGER,
  pending_ota_url TEXT,
  pending_ota_version TEXT,
  pending_command TEXT,
  claimed_by TEXT
);

CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mac TEXT,
  ts INTEGER,
  direction TEXT,
  message TEXT
);

CREATE TABLE IF NOT EXISTS admins (
  username TEXT PRIMARY KEY,
  password_hash TEXT
);

CREATE TABLE IF NOT EXISTS firmware (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT,
  filename TEXT,
  uploaded_at INTEGER
);
`);

// Seed a default admin on first run if none exists.
const adminCount = db.prepare("SELECT COUNT(*) AS c FROM admins").get().c;
if (adminCount === 0) {
  const defaultUser = process.env.ADMIN_USER || "admin";
  const defaultPass = process.env.ADMIN_PASSWORD || "changeme123";
  const hash = bcrypt.hashSync(defaultPass, 10);
  db.prepare("INSERT INTO admins (username, password_hash) VALUES (?, ?)").run(defaultUser, hash);
  console.log(`[setup] Created default admin "${defaultUser}". Set ADMIN_USER / ADMIN_PASSWORD env vars to change it, or change the password after first login.`);
}

module.exports = db;
