// Edit gambar via Cloudflare Workers AI - FLUX.2 [klein] 4B (mendukung gambar referensi)
const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';

async function editOne(prompt, buf, mime, acct, token) {
  const form = new FormData();
  form.append('prompt', prompt);
  form.append('seed', String(Math.floor(Math.random() * 1e9)));
  form.append('input_image_0', new Blob([buf], { type: mime }), 'input.jpg');

  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${MODEL}`,
    { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form }
  );

  const ct = r.headers.get('content-type') || '';
  if (r.ok && ct.startsWith('image/')) {
    return { mime: ct.split(';')[0], data: Buffer.from(await r.arrayBuffer()).toString('base64') };
  }

  let j = {};
  try { j = await r.json(); } catch {}
  const b64 = j?.result?.image;
  if (r.ok && b64) {
    return { mime: b64.startsWith('iVBOR') ? 'image/png' : 'image/jpeg', data: b64 };
  }
  throw new Error(j?.errors?.[0]?.message || `Gagal (${r.status})`);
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
  const image = String(body?.image || '');
  const count = Math.min(Math.max(parseInt(body?.count) || 1, 1), 4);

  if (!prompt) return res.status(400).json({ error: 'Instruksi edit kosong' });
  const m = image.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) return res.status(400).json({ error: 'Gambar tidak valid' });

  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'Gambar terlalu besar' });

  const results = await Promise.allSettled(
    Array.from({ length: count }, () => editOne(prompt, buf, m[1], acct, token))
  );
  const images = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (!images.length) {
    return res.status(500).json({ error: results[0].reason?.message || 'Terjadi kesalahan' });
  }
  return res.status(200).json({ images });
}
