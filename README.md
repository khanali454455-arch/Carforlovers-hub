# CarForLovers Hub

A self-hosted backend + dashboard for your ESP32-C6 dual-CAN boards. It matches
the check-in shape your existing boards already speak (`/api/beacon`,
`/api/inbox/<mac>`), so boards can point here without new firmware, **if**
the board's own `hub_url` setting can be changed (see below).

## What's included

- `server.js` — Express server: device API + admin API
- `db.js` — SQLite setup (file-based, no external database needed)
- `public/` — login page + device dashboard (plain HTML/JS, no build step)
- `data/hub.db` — created automatically on first run
- `uploads/` — uploaded firmware `.bin` files are stored and served from here

## 1. Install and run

```bash
cd carforlovers-hub
npm install
ADMIN_USER=you ADMIN_PASSWORD=choose-a-strong-one node server.js
```

The server starts on port 3000 by default (set `PORT` to change it). On
first run it creates `data/hub.db` and a single admin account from the
`ADMIN_USER` / `ADMIN_PASSWORD` environment variables (defaults to
`admin` / `changeme123` if you don't set them — change this immediately).

Open `http://localhost:3000` (or your server's address) and sign in.

## 2. Put it on the internet — free option (Render)

This repo is already set up for a one-click deploy to Render's free tier,
which gives you a live HTTPS address like `carforlovers-hub.onrender.com`
with no domain purchase needed.

1. Create a free GitHub account (if you don't have one) and a new empty
   repository, then push this folder to it:
   ```bash
   git remote add origin https://github.com/<you>/carforlovers-hub.git
   git push -u origin main
   ```
2. Create a free account at render.com and choose **New → Web Service**,
   then connect that GitHub repo. Render will detect `render.yaml`
   automatically and fill in the build/start commands.
3. When prompted, set the `ADMIN_USER` and `ADMIN_PASSWORD` environment
   variables to your own values (don't leave the defaults).
4. Click **Deploy**. After the first build (a couple of minutes), your
   site is live at `https://carforlovers-hub.onrender.com` (or whatever
   name you gave the service).

**Limitation to know about:** on Render's free tier, the service "sleeps"
after 15 minutes with no traffic and takes 30-60 seconds to wake back up
on the next request. For a dashboard you check manually that's a minor
delay; for boards beaconing in the background it means a sleeping service
will miss that beacon and only catch the next one. If that matters for
your use case, Render's paid tier (or a small always-on VPS) removes this.

## 2b. Put it on the internet — paid option (always-on VPS)

For boards out in the field that need to reach it reliably at any moment,
a small VPS (DigitalOcean, Hetzner, etc., a few dollars/month) avoids the
sleep issue above:

1. Point your domain's DNS A record at the VPS.
2. Run this app with a process manager (`pm2 start server.js --name cfl-hub`).
3. Put Caddy or nginx in front of it for free HTTPS (Caddy auto-issues
   certificates with zero config — just point it at your domain and this
   app's port).

## 3. Pointing existing boards here

Each board has an on-device setup page (the Wi-Fi provisioning page you've
seen) and a `hub_url` setting. If that setting can be changed from the
board's own local page or its `/api/config` endpoint, connect to the board
on your local network and set its hub URL to your new domain
(e.g. `https://hub.carforlovers.com`) — no reflash needed.

If a given board can't have its `hub_url` changed that way, it will keep
calling its old address and needs new firmware to be reassigned here.

## 4. API reference (for the boards)

### `POST /api/beacon`
Called periodically by each board. Body is whatever the board already
sends (name, mac, model, fw, ip, vin, ssid, rssi, uptime, door, charge,
etc. — only `mac` is required). Response:

```json
{ "ota": { "url": "...", "version": "..." } | null, "command": "..." | null }
```

### `POST /api/inbox/:mac`
Called by the board to report the result of a queued OTA or command.
Body: `{ "ota_result": "...", "command_result": "..." }` (either or both).

## 5. Admin dashboard

- Sign in at `/index.html`
- `/dashboard.html` lists every board that has ever checked in, online/offline
  status, firmware version, VIN, IP and SSID
- "Upload firmware" stores a `.bin` and makes it available to push
- "Manage" on a board lets you queue an OTA (from an uploaded `.bin`) or a
  free-text command, delivered the next time that board beacons in

## Security notes before going live

- Change the default admin password immediately (`/api/change-password`,
  or just set `ADMIN_PASSWORD` before first run).
- Put this behind HTTPS before any real board talks to it — credentials and
  vehicle data should not travel in plaintext.
- Consider adding a per-board shared secret or token check on `/api/beacon`
  so a stranger can't register a fake board; this starter doesn't include
  that yet.
