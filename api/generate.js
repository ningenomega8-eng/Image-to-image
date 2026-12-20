const BASE = 'https://gen.pollinations.ai/image';

const MODELS = ['flux', 'turbo'];
const SIZES = {
  '1:1': [1024, 1024],
  '3:4': [768, 1024],
  '4:3': [1024, 768],
  '9:16': [576, 1024],
  '16:9': [1024, 576],
};

async function generateOne(prompt, model, ratio, key) {
  const [width, height] = SIZES[ratio];
  const seed = Math.floor(Math.random() * 1e9);
  const url =
    `${BASE}/${encodeURIComponent(prompt)}` +
    `?model=${model}&width=${width}&height=${height}&seed=${seed}&nologo=true`;

  const headers = {};
  if (key) headers.Authorization = `Bearer ${key}`;

  const r = await fetch(url, { headers });
  const mime = r.headers.get('content-type') || '';
  if (!r.ok || !mime.startsWith('image/')) {
    let msg = `Gagal (${r.status})`;
    try {
      const t = await r.text();
      const j = JSON.parse(t);
      msg = j?.error?.message || j?.message || j?.error || msg;
    } catch {}
    if (r.status === 401 || r.status === 403) {
      msg = 'API key diperlukan/ditolak. Daftar gratis di enter.pollinations.ai lalu set POLLINATIONS_API_KEY.';
    }
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  const buf = Buffer.from(await r.arrayBuffer());
  return { mime: mime.split(';')[0], data: buf.toString('base64') };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Key opsional: tanpa key tetap dicoba, dengan key limit biasanya lebih longgar
  const key = process.env.POLLINATIONS_API_KEY || '';

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const prompt = String(body?.prompt || '').trim();
  const model = MODELS.includes(body?.model) ? body.model : 'flux';
  const ratio = SIZES[body?.ratio] ? body.ratio : '1:1';
  const count = Math.min(Math.max(parseInt(body?.count) || 1, 1), 4);

  if (!prompt) return res.status(400).json({ error: 'Prompt kosong' });
  if (prompt.length > 1500) return res.status(400).json({ error: 'Prompt terlalu panjang (maks 1500 karakter)' });

  const results = await Promise.allSettled(
    Array.from({ length: count }, () => generateOne(prompt, model, ratio, key))
  );
  const images = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (!images.length) {
    return res.status(500).json({ error: results[0].reason?.message || 'Terjadi kesalahan' });
  }
  return res.status(200).json({ images });
}
