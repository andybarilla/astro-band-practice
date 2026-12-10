# Astro Band Practice

Rehearse recordings in their existing folders, loop a passage, and share saved setlists from an Astro site. The app runs at `/practice` and is licensed under MIT.

## Run the example

From this directory, use Docker Compose and point `MUSIC_DIR` at an existing folder.

```sh
MUSIC_DIR=/absolute/path/to/recordings docker compose up --build -d
```

Open `http://localhost:4321/practice` on the host or `http://<host-LAN-IP>:4321/practice` on the band’s Wi-Fi. Set `PRACTICE_PORT` to change the host port. Use this example on a trusted network. Everyone who can reach it can play recordings and edit setlists.

Compose mounts your recordings read-only at `/music`. Add and organize files in the host folder. The named `practice-data` volume at `/data` holds `practice.sqlite` and survives container restarts and ordinary `docker compose down`. Keep the recordings and SQLite data outside Git.

The server scans before startup completes, checks for changes on library loads when its last scan is at least 30 seconds old, and scans immediately when you choose **Refresh library**. It reuses tags for files with unchanged size and modification time. When a recording moves, its old slot keeps the last-known title. Choose **Relink** in that slot and **Use this take** beside the replacement. Playback started from a setlist follows the saved order captured at the start, including duplicate slots, until the set ends or a missing recording is reached.

For mounts that expose an empty fallback directory when disconnected, create a sentinel such as `.mounted` in the real music folder and set `BAND_PRACTICE_MOUNT_MARKER=.mounted` in the startup environment. A failed scan, including a missing marker, preserves the previous catalog. Browser codec support varies. MP3, AAC in M4A, and PCM WAV are practical choices for iPad.

## Run alongside the Tinkers Damn site

Keep the public Astro site and its GitHub Actions deploy unchanged. On the site's VPS, run the practice app from a checkout outside `/var/www/tinkersdamnband.com`, using the existing Dropbox-backed `mp3s` folder as the read-only music source. The `setlists` folder of PDFs is not used; practice setlists live in SQLite in the `practice-data` volume.

```sh
MUSIC_DIR=/var/www/tinkersdamnband.com/mp3s \
PRACTICE_BIND_HOST=127.0.0.1 \
PRACTICE_PORT=44321 \
docker compose up --build -d
```

Verify that `mp3s` exists on the VPS and is readable by the container. If it is a symlink, use the resolved directory as `MUSIC_DIR` and confirm that's the copy Dropbox updates. If the source is a mount that can disappear, use the mount marker described above. Don't run `docker compose down -v` unless you intend to remove the saved practice setlists.

Add these two lines inside the existing `tinkersdamnband.com, www.tinkersdamnband.com` block in `/etc/caddy/Caddyfile`. Leave its `root` and `file_server` directives in place. The matcher covers the page, API, audio, and client assets without rewriting their paths.

```caddyfile
@practice path /practice /practice/*
reverse_proxy @practice 127.0.0.1:44321
```

An administrator should validate the Caddyfile (`caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile`) before reloading Caddy (`systemctl reload caddy`).

With no login, anyone can browse and stream the library and edit practice setlists. Leaving the route out of the navigation does not make it private. After enabling the proxy, verify that the home page still loads, `/practice/api` lists the expected library, and a byte-range request to a `/practice/audio/…` URL returns `206 Partial Content`. Then play and scrub a recording and save a test setlist from the public URL.

## Add it to an Astro site

Requires Node 24 or newer, Astro 7.5+, and the official Node adapter. Build the installable package from this checkout, then install the tarball and the adapter in your Astro site.

```sh
npm pack -w astro-band-practice
# From your Astro site
npm install /path/to/astro-band-practice-0.1.0.tgz @astrojs/node
```

Add the integration to `astro.config.mjs`.

```js
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import bandPractice from 'astro-band-practice';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  integrations: [bandPractice()],
});
```

Build your site and start it with the index preloader. With a reverse proxy, route the practice page and its endpoints to the same origin.

```sh
npx astro build
BAND_PRACTICE_MUSIC_DIR=/path/to/recordings \
BAND_PRACTICE_DATA_DIR=/path/to/writable-data \
HOST=0.0.0.0 PORT=4321 node --import astro-band-practice/start ./dist/server/entry.mjs
```

Paths default to `./music` and `./data` relative to the server’s working directory. For the repository example, use `npm ci`, `npm run build`, and the same environment variables with `npm start`. Use `npm run dev` for development.

## Reproduce the verification

These commands require FFmpeg, Docker Compose, and BetterWright with a Chromium browser. Use a fresh fixture directory and Compose project for each run.

```sh
npm ci
npm run build
npm pack --dry-run -w astro-band-practice

export MUSIC_DIR=/tmp/band-practice-final/music
export BAND_PRACTICE_MOUNT_MARKER=.mounted
export PRACTICE_PORT=4389
mkdir -p "$MUSIC_DIR/Demos" "$MUSIC_DIR/Rehearsals/Week1"
touch "$MUSIC_DIR/.mounted"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i sine=frequency=440:duration=70 \
  -metadata 'title=Paper Lanterns' -metadata 'artist=House Band' "$MUSIC_DIR/Demos/lantern.mp3"
ffmpeg -hide_banner -loglevel error -y -f lavfi -i sine=frequency=330:duration=75 \
  -map_metadata -1 "$MUSIC_DIR/Rehearsals/Week1/take-2.wav"

docker compose -p band-practice-final config
docker compose -p band-practice-final up --build -d --wait
curl -fsS --retry 10 --retry-all-errors http://127.0.0.1:4389/practice/api
ffmpeg -hide_banner -loglevel error -y -f lavfi -i sine=frequency=550:duration=10 \
  "$MUSIC_DIR/Demos/new-take.wav"
node scripts/check-http.mjs
betterwright run --session band-practice --no-auto-ui scripts/check-playback.js

docker compose -p band-practice-final restart practice
mv "$MUSIC_DIR/Demos/lantern.mp3" "$MUSIC_DIR/Rehearsals/lantern.mp3"
curl -fsS --retry 10 --retry-all-errors http://127.0.0.1:4389/practice/api
betterwright run --profile band-practice-restart --no-auto-ui scripts/check-relink.js
```

The mount-outage check used the same example and temporarily removed the fixture marker.

```sh
docker inspect band-practice-final-practice-1 --format '{{range .Mounts}}{{.Destination}} writable={{.RW}}{{println}}{{end}}'
refresh() { curl -fsS -H 'Content-Type: application/json' -d '{"action":"refresh"}' http://127.0.0.1:4389/practice/api; }
refresh > /tmp/band-practice-final/before.json
mv "$MUSIC_DIR/.mounted" /tmp/band-practice-final/mount-marker
refresh > /tmp/band-practice-final/unmounted.json
mv /tmp/band-practice-final/mount-marker "$MUSIC_DIR/.mounted"
refresh > /tmp/band-practice-final/restored.json
node --input-type=module -e '
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read = name => JSON.parse(readFileSync("/tmp/band-practice-final/" + name + ".json"));
const before = read("before");
assert.equal(before.available, true);
assert.deepEqual(read("unmounted"), {...before, available:false});
assert.deepEqual(read("restored"), before);
'
```

**Physical iPad Safari check pending.** Open the LAN URL in portrait and landscape. Start at slot 2, drag the scrubber well into the recording, tap **Set A** and **Set B** around a short passage, and listen for three wraps. Browse a folder while it loops. Tap **Clear A–B**, then let the track end and confirm the next slot starts without another tap. Confirm the last slot stops. Repeat with the band’s actual recording format.
