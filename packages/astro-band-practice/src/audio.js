import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { catalog } from './store.js';

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || !size) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start >= size || start > end) return null;
  return { start, end };
}

async function serve({ params, request }, head = false) {
  let handle;
  try {
    const file = await catalog().audioPath(params.id);
    if (!file) return new Response(null, { status: 404 });
    handle = await open(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await handle.stat();
    if (!info.isFile()) return new Response(null, { status: 404 });
    const headers = new Headers({
      'Accept-Ranges': 'bytes',
      'Content-Type': file.type,
      'Cache-Control': 'no-store',
    });
    const rangeHeader = request.headers.get('range');
    const range = rangeHeader ? byteRange(rangeHeader, info.size) : null;
    if (rangeHeader && !range) {
      headers.set('Content-Range', `bytes */${info.size}`);
      return new Response(null, { status: 416, headers });
    }
    if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${info.size}`);
    headers.set('Content-Length', String(range ? range.end - range.start + 1 : info.size));
    const status = range ? 206 : 200;
    if (head || !info.size) return new Response(null, { headers, status });
    const stream = handle.createReadStream(range ?? {});
    handle = null;
    return new Response(Readable.toWeb(stream), { headers, status });
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'ESTALE', 'EIO'].includes(error.code)) {
      return new Response(null, { status: 404 });
    }
    throw error;
  } finally {
    await handle?.close();
  }
}

export const GET = context => serve(context);
export const HEAD = context => serve(context, true);
