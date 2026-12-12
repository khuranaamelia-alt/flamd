// Flamd parse-workout server. Holds the Anthropic key so phones never do.
// Deployed on Cloudflare Workers. Secret: ANTHROPIC_API_KEY (set with wrangler, never in code).

const FIREBASE_PROJECT_ID = 'fitness-app-63e3e';
const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const MAX_TEXT = 1500;

function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodePart(part) {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
}

// Checks the Firebase login token so only real, signed-in Flamd users can use this.
async function verifyFirebaseToken(token) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('bad token');
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  if (header.alg !== 'RS256') throw new Error('bad alg');

  const jwks = await (await fetch(JWKS_URL, { cf: { cacheTtl: 3600, cacheEverything: true } })).json();
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('unknown key');

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1]),
  );
  if (!ok) throw new Error('bad signature');

  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('bad aud');
  if (payload.iss !== 'https://securetoken.google.com/' + FIREBASE_PROJECT_ID) throw new Error('bad iss');
  if (!payload.exp || payload.exp < now) throw new Error('expired');
  if (!payload.sub) throw new Error('no sub');
  return payload.sub;
}

function buildPrompt(text) {
  return `You are an expert fitness AI that converts natural spoken workout descriptions into structured data. People speak casually and inconsistently - your job is to understand their intent no matter how they phrase it.

Input: "${text}"

Examples of what people might say and how to parse them:
- 'did bench today, 4 sets, started at 80 went up to 100, all 8 reps' -> bench press, 4 sets varying weights
- 'chest and tris, bench was 100 for like 5 sets of 8, then some tricep pushdowns 3 sets 12 reps 35 kilos' -> two exercises
- 'squat 5x5 at 120' -> squat, 5 sets of 5 reps at 120kg
- 'did legs, squats 4 sets then rdl 3 sets 80kg 10 reps, finished with leg press' -> 3 exercises
- 'bench press hundred kg eight reps four sets' -> bench press 4 sets 100kg 8 reps
- 'pullups 3 sets to failure' -> pullups 3 sets, reps empty
- 'morning workout - overhead press 60kg 4x8, lateral raises 15kg 3x12, face pulls 3x15' -> 3 exercises

Rules:
- NxM format means N sets of M reps (e.g. 4x8 = 4 sets 8 reps, 5x5 = 5 sets 5 reps)
- If someone says 'to failure' or doesn't mention reps, use empty string for reps
- If no weight mentioned, use empty string for kg
- Understand common exercise nicknames: OHP = overhead press, RDL = romanian deadlift, DB = dumbbell, BB = barbell
- If weight varies across sets (e.g. 'went up from 80 to 100') create sets with different weights
- Extract a workout name if mentioned (e.g. 'chest day', 'leg day', 'push day')
- If someone mentions just an exercise with no sets/reps, create 1 empty set for it
- All weights should be in kg - if someone says pounds convert to kg (divide by 2.2)
- Mark all sets as done: true
- Spoken input may contain speech-to-text errors. 'wraps' or 'raps' almost always means 'reps'. Word numbers like 'one hundred' or 'thirty' mean 100 and 30. 'kilos' means kg.

Return ONLY a raw JSON object, no markdown, no backticks, no explanation:
{
  "workoutName": "extracted name or empty string",
  "exercises": [
    {
      "name": "full exercise name",
      "sets": [
        { "kg": "weight as string", "reps": "reps as string", "done": true }
      ]
    }
  ]
}`;
}

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return json({ error: 'POST only' }, 405);

    const auth = request.headers.get('Authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    try {
      await verifyFirebaseToken(token);
    } catch (e) {
      return json({ error: 'unauthorized' }, 401);
    }

    let text = '';
    try {
      const body = await request.json();
      text = typeof body.text === 'string' ? body.text.trim() : '';
    } catch {
      return json({ error: 'bad request' }, 400);
    }
    if (!text || text.length > MAX_TEXT) return json({ error: 'bad text' }, 400);

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 1000,
        messages: [{ role: 'user', content: buildPrompt(text) }],
      }),
    });

    // Pass Anthropic's answer straight back to the app.
    return new Response(await res.text(), {
      status: res.status,
      headers: { 'Content-Type': 'application/json' },
    });
  },
};
