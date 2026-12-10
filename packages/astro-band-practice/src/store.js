import { randomUUID } from 'node:crypto';
import { readdir, lstat, realpath, stat } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseFile } from 'music-metadata';

export const audioTypes = new Map(Object.entries({
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
  '.webm': 'audio/webm',
}));

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function* recordings(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      yield* recordings(path, relative + '/');
    } else if (entry.isFile() && audioTypes.has(extname(entry.name).toLowerCase())) {
      const info = await lstat(path);
      if (info.isFile()) yield { path, relative, info };
    }
  }
}

class Catalog {
  constructor() {
    this.root = resolve(process.env.BAND_PRACTICE_MUSIC_DIR || './music');
    const data = resolve(process.env.BAND_PRACTICE_DATA_DIR || './data');
    mkdirSync(data, { recursive: true });
    this.db = new DatabaseSync(join(data, 'practice.sqlite'), { timeout: 5000 });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS tracks (
        id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
        artist TEXT NOT NULL, duration REAL, size INTEGER NOT NULL,
        mtime REAL NOT NULL, present INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS setlists (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, entries TEXT NOT NULL,
        version INTEGER NOT NULL
      );
    `);
    this.checkedAt = 0;
    this.available = false;
  }

  refresh() {
    this.scanning ??= this.scan().finally(() => {
      this.checkedAt = Date.now();
      this.scanning = null;
    });
    return this.scanning;
  }

  async scan() {
    const previous = new Map(this.db.prepare('SELECT * FROM tracks').all().map(track => [track.path, track]));
    const seen = new Set();
    const changed = [];
    try {
      const root = await realpath(this.root);
      const before = await stat(root);
      if (process.env.BAND_PRACTICE_MOUNT_MARKER) {
        await stat(join(root, process.env.BAND_PRACTICE_MOUNT_MARKER));
      }
      for await (const { path, relative, info } of recordings(root)) {
        seen.add(relative);
        const old = previous.get(relative);
        if (old?.size === info.size && old.mtime === info.mtimeMs) {
          if (!old.present) changed.push(old);
          continue;
        }
        let metadata;
        try {
          metadata = await parseFile(path, { duration: true, skipCovers: true });
        } catch (error) {
          if (['EIO', 'EACCES', 'ENOENT', 'ESTALE', 'EPERM'].includes(error.code)) throw error;
        }
        changed.push({
          id: old?.id ?? randomUUID(), path: relative,
          title: metadata?.common.title?.trim() || basename(relative),
          artist: metadata?.common.artist?.trim() || '',
          duration: Number.isFinite(metadata?.format.duration) ? metadata.format.duration : null,
          size: info.size, mtime: info.mtimeMs,
        });
      }
      const after = await stat(this.root);
      if (before.dev !== after.dev || before.ino !== after.ino) throw new Error('Music directory changed during scan');
    } catch (error) {
      if (this.available || !this.checkedAt) console.warn('[astro-band-practice] Music unavailable:', error.message);
      this.available = false;
      return;
    }

    const missing = [...previous.values()].filter(track => track.present && !seen.has(track.path));
    if (!changed.length && !missing.length) {
      this.available = true;
      return;
    }
    const upsert = this.db.prepare(`
      INSERT INTO tracks VALUES (?, ?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(path) DO UPDATE SET title=excluded.title, artist=excluded.artist,
        duration=excluded.duration, size=excluded.size, mtime=excluded.mtime, present=1
    `);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const markMissing = this.db.prepare('UPDATE tracks SET present = 0 WHERE id = ?');
      for (const track of missing) markMissing.run(track.id);
      for (const track of changed) {
        upsert.run(track.id, track.path, track.title, track.artist, track.duration, track.size, track.mtime);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    this.available = true;
  }

  async snapshot(force = false) {
    if (force || Date.now() - this.checkedAt >= 30_000) await this.refresh();
    return {
      available: this.available,
      tracks: this.db.prepare('SELECT id, path, title, artist, duration, present FROM tracks ORDER BY path COLLATE NOCASE').all(),
      setlists: this.db.prepare('SELECT * FROM setlists ORDER BY name COLLATE NOCASE, id').all()
        .map(row => ({ ...row, entries: JSON.parse(row.entries) })),
    };
  }

  save(input) {
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 100 || !Array.isArray(input.entries) || input.entries.length > 500) {
      throw new RequestError(400, 'Enter a name of up to 100 characters and use at most 500 slots.');
    }
    const lookup = this.db.prepare('SELECT id FROM tracks WHERE id = ?');
    const slots = new Set();
    const entries = input.entries.map(entry => {
      if (typeof entry?.id !== 'string' || !entry.id || entry.id.length > 36
        || slots.has(entry.id) || typeof entry.trackId !== 'string' || !lookup.get(entry.trackId)) {
        throw new RequestError(400, 'Invalid setlist slot.');
      }
      slots.add(entry.id);
      return { id: entry.id, trackId: entry.trackId };
    });
    const encoded = JSON.stringify(entries);
    if (input.id === undefined) {
      const id = randomUUID();
      this.db.prepare('INSERT INTO setlists VALUES (?, ?, ?, 1)').run(id, name, encoded);
      return { id, name, entries, version: 1 };
    }
    if (typeof input.id !== 'string' || !Number.isSafeInteger(input.version)) {
      throw new RequestError(400, 'Invalid setlist version.');
    }
    const result = this.db.prepare(`
      UPDATE setlists SET name=?, entries=?, version=version+1 WHERE id=? AND version=?
    `).run(name, encoded, input.id, input.version);
    if (!result.changes) throw new RequestError(409, 'This setlist changed on another device. Reloaded the latest version.');
    return { id: input.id, name, entries, version: input.version + 1 };
  }

  async audioPath(id) {
    const track = this.db.prepare('SELECT path FROM tracks WHERE id=? AND present=1').get(id);
    if (!track) return null;
    const root = await realpath(this.root);
    const path = await realpath(join(root, track.path));
    if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) return null;
    return { path, type: audioTypes.get(extname(track.path).toLowerCase()) };
  }
}

export function catalog() {
  const key = Symbol.for('astro-band-practice.catalog');
  return globalThis[key] ??= new Catalog();
}
