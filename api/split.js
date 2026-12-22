// Pecah gambar anime jadi layer (PSD) via Hugging Face Space See-through.
// Token ada di environment variable: HF_TOKENS (pisahkan dengan koma) atau HF_TOKEN.
// Kalau satu token gagal (misal jatah GPU habis), otomatis dicoba token berikutnya.
const HOST = 'https://24yearsold-see-through-demo.hf.space';

async function runWithToken(token, buf, mime, resolution, lr) {
  const auth = { Authorization: `Bearer ${token}` };

  // 1) upload gambar ke Space
  const fd = new FormData();
  fd.append('files', new Blob([buf], { type: mime }), 'input.' + (mime.split('/')[1] || 'jpg'));
  const up = await fetch(`${HOST}/gradio_api/upload`, { method: 'POST', headers: auth, body: fd });
  if (!up.ok) throw new Error(`Upload ke Hugging Face gagal (${up.status})`);
  const upj = await up.json();
  const path = Array.isArray(upj) ? upj[0] : null;
  if (!path) throw new Error('Upload ke Hugging Face gagal');

  // 2) mulai proses
  const call = await fetch(`${HOST}/gradio_api/call/inference`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      data: [
        { path, meta: { _type: 'gradio.FileData' } },
        resolution,
        Math.floor(Math.random() * 9999),
        lr,
      ],
    }),
  });
  const cj = await call.json().catch(() => ({}));
  if (!call.ok || !cj.event_id) {
    throw new Error(cj?.error || cj?.detail || `Gagal memulai proses (${call.status})`);
  }

  // 3) tunggu hasil (stream SSE, bisa 2-3 menit)
  const stream = await fetch(`${HOST}/gradio_api/call/inference/${cj.event_id}`, { headers: auth });
  const text = await stream.text();
  if (!stream.ok) throw new Error(`Hugging Face membalas ${stream.status}: ${text.slice(0, 300)}`);

  let event = '';
  let result = null;
  let errMsg = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) {
      const d = line.slice(5).trim();
      if (event === 'complete') {
        try { result = JSON.parse(d); } catch {}
      } else if (event === 'error') {
        errMsg = d;
      }
    }
  }
  if (!result) {
    const raw = text.slice(0, 400).replace(/\s+/g, ' ');
    throw new Error(
      'Space tidak mengembalikan hasil. ' +
        (errMsg && errMsg !== 'null' ? 'Pesan: ' + errMsg.replace(/^"|"$/g, '') + '. ' : '') +
        'Balasan mentah: ' + raw
    );
  }

  const file = result[0];
  const gallery = Array.isArray(result[1]) ? result[1] : [];
  const layers = gallery
    .map((it) => ({ url: (it.image || it).url, caption: it.caption || '' }))
    .filter((l) => l.url);
  return { psd: file?.url || null, layers };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const tokens = (process.env.HF_TOKENS || process.env.HF_TOKEN || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.length) {
    return res.status(500).json({ error: 'HF_TOKENS (atau HF_TOKEN) belum diset di environment' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const m = String(body?.image || '').match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) return res.status(400).json({ error: 'Gambar tidak valid' });
  const resolution = [768, 1024, 1280].includes(parseInt(body?.resolution)) ? parseInt(body.resolution) : 768;
  const lr = !!body?.lr;
  const buf = Buffer.from(m[2], 'base64');

  // acak urutan supaya pemakaian token merata
  const order = tokens.map((t, i) => ({ t, i, r: Math.random() })).sort((a, b) => a.r - b.r);

  const errors = [];
  for (const { t, i } of order) {
    try {
      const out = await runWithToken(t, buf, m[1], resolution, lr);
      return res.status(200).json(out);
    } catch (e) {
      errors.push(`Token ${i + 1}: ${e.message}`);
    }
  }
  return res.status(500).json({ error: errors.join('\n\n') });
}
