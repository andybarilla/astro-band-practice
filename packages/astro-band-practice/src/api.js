import { catalog, RequestError } from './store.js';

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function handle(action) {
  try {
    return json(await action());
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    console.error('[astro-band-practice]', error);
    return json({ error: 'The server could not complete the request.' }, 500);
  }
}

export const GET = () => handle(() => catalog().snapshot());

export const POST = ({ request }) => handle(async () => {
  const fetchSite = request.headers.get('sec-fetch-site');
  const origin = request.headers.get('origin');
  const host = request.headers.get('host') ?? new URL(request.url).host;
  if ((fetchSite && fetchSite !== 'same-origin') ||
    (!fetchSite && origin && !['http://', 'https://'].some(scheme => origin === scheme + host))) {
    throw new RequestError(403, 'Cross-origin requests are disabled.');
  }
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    throw new RequestError(415, 'Expected JSON.');
  }
  let body;
  try {
    body = await request.json();
  } catch {
    throw new RequestError(400, 'Invalid JSON.');
  }
  if (body?.action === 'refresh') return catalog().snapshot(true);
  if (body?.action === 'save') return catalog().save(body.setlist);
  throw new RequestError(400, 'Unknown action.');
});
