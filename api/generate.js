// Generate gambar via Cloudflare Workers AI (jatah gratis harian, tanpa kartu kredit)
const MODELS = {
  flux: { id: '@cf/black-forest-labs/flux-1-schnell', sizes: false },
  sdxl: { id: '@cf/stabilityai/stable-diffusion-xl-base-1.0', sizes: true },
};
const SIZES = {
  '1:1': [1024, 1024],
  '3:4': [768, 1024],
  '4:3': [1024, 768],
  '9:16': [576, 1024],
  '16:9': [1024, 576],
};

async function runOne(modelKey, prompt, ratio, acct, token) {
  const m = MODELS[modelKey];
  const input = { prompt };
  if (modelKey === 'flux') {
    input.steps = 4;
    input.seed = Math.floor(Math.random() * 1e9);
  } else {
    const [width, height] = SIZES[ratio];
    input.width = width;
    input.height = height;
  }

  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${m.id}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );

  const ct = r.headers.get('content-type') || '';
  if (r.ok && ct.startsWith('image/')) {
    const buf = Buffer.from(await r.arrayBuffer());
    return { mime: ct.split(';')[0], data: buf.toString('base64') };
  }

  let j = {};
  try { j = await r.json(); } catch {}
  if (r.ok && j?.result?.image) return { mime: 'image/jpeg', data: j.result.image };

  const msg = j?.errors?.[0]?.message || `Gagal (${r.status})`;
  throw new Error(msg);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const acct = process.env.CF_ACCOUNT_ID;
  const token = process.env.CF_API_TOKEN;
  if (!acct || !token) {
    return res.status(500).json({ error: 'CF_ACCOUNT_ID / CF_API_TOKEN belum diset di environment' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const prompt = String(body?.prompt || '').trim();
  const model = MODELS[body?.model] ? body.model : 'flux';
  const ratio = SIZES[body?.ratio] ? body.ratio : '1:1';
  const count = Math.min(Math.max(parseInt(body?.count) || 1, 1), 4);

  if (!prompt) return res.status(400).json({ error: 'Prompt kosong' });
  if (prompt.length > 2000) return res.status(400).json({ error: 'Prompt terlalu panjang (maks 2000 karakter)' });

  const results = await Promise.allSettled(
    Array.from({ length: count }, () => runOne(model, prompt, ratio, acct, token))
  );
  const images = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (!images.length) {
    return res.status(500).json({ error: results[0].reason?.message || 'Terjadi kesalahan' });
  }
  return res.status(200).json({ images });
}
