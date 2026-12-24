// POST /api/share: the limit per client comes before the expensive unpacking of an untrusted payload.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/share/route';
import { encodeSharedMap } from '@/lib/cad/share';

let count = 0;
const commands: string[] = [];
beforeEach(() => {
  count = 0;
  commands.length = 0;
  vi.stubEnv('KV_REST_API_URL', 'https://redis.test');
  vi.stubEnv('KV_REST_API_TOKEN', 'x');
  vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
    const [cmd] = JSON.parse(String(init.body)) as string[];
    commands.push(cmd);
    return Response.json({ result: cmd === 'INCR' ? ++count : 'OK' });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const send = (payload: unknown) => POST(new Request('https://site.test/api/share', { method: 'POST', body: JSON.stringify({ payload }) }));

describe('POST /api/share', () => {
  it('stores a real map and refuses anything else, every try counted', async () => {
    const good = await encodeSharedMap({ title: 'Thử', features: [{ id: 'a', kind: 'point', name: 'A', points: [[105, 10]], style: { color: '#e11d48' } }] });
    const res = await send(good);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { url: string }).url).toMatch(/^https:\/\/site\.test\/s\/[A-Za-z0-9]{8}$/);
    commands.length = 0;
    expect((await send('AAAA')).status).toBe(400);
    expect(commands).toEqual(['INCR']); // counted, nothing stored
  });

  it('over the limit nothing is unpacked', async () => {
    count = 20;
    expect((await send('AAAA')).status).toBe(429); // 400 if it had been unpacked first
  });
});
