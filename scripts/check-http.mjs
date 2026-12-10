import assert from 'node:assert/strict';

const base = process.env.PRACTICE_URL || 'http://127.0.0.1:4389/practice';
const data = await fetch(base + '/api').then(response => response.json());
assert.equal(data.available, true);
const tagged = data.tracks.find(track => track.title === 'Paper Lanterns' && track.present);
const untagged = data.tracks.find(track => track.title === 'take-2.wav' && track.present);
assert.equal(tagged.artist, 'House Band');
assert.equal(untagged.path, 'Rehearsals/Week1/take-2.wav');
assert.equal(untagged.duration, 75);

const url = base + '/audio/' + untagged.id;
const head = await fetch(url, { method: 'HEAD' });
assert.equal(head.status, 200);
assert.equal(head.headers.get('accept-ranges'), 'bytes');
const size = Number(head.headers.get('content-length'));
assert.ok(size > 4_000_000);
for (const [range, start, end] of [
  ['bytes=4000000-4001023', 4_000_000, 4_001_023],
  ['bytes=-32', size - 32, size - 1],
  ['bytes=' + (size - 128) + '-', size - 128, size - 1],
]) {
  const response = await fetch(url, { headers: { range } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${size}`);
  assert.equal((await response.arrayBuffer()).byteLength, end - start + 1);
}
const invalid = await fetch(url, { headers: { range: `bytes=${size}-` } });
assert.equal(invalid.status, 416);
assert.equal(invalid.headers.get('content-range'), `bytes */${size}`);
assert.equal((await fetch(base + '/audio/unknown')).status, 404);
console.log('Embedded metadata, fallback title, deep ranges, suffix ranges, HEAD and 416 passed.');
