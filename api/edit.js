// Edit gambar (image-to-image) via Pollinations model "kontext".
// Alur: gambar di-upload sementara (1 jam) ke litterbox agar punya URL publik,
// lalu URL itu dikirim ke Pollinations.
const BASE = 'https://gen.pollinations.ai/image';

async function uploadTemp(buf, mime) {
  const fd = new FormData();
  fd.append('reqtype', 'fileupload');
  fd.append('time', '1h');
  fd.append('fileToUpload', new Blob([buf], { type: mime }), 'input.jpg');
  const r = await fetch('https://litterbox.catbox.moe/resources/internals/api.php', {
    method: 'POST',
    body: fd,
  });
  const t = (await r.text()).trim();
  if (!r.ok || !t.startsWith('http')) throw new Error('Gagal upload gambar sementara');
  return t;
}

async function editOne(prompt, imageUrl, key) {
  const seed = Math.floor(Math.random() * 1e9);
  const url =
    `${BASE}/${encodeURIComponent(prompt)}` +
    `?model=kontext&image=${encodeURIComponent(imageUrl)}&seed=${seed}&nologo=true`;
  const headers = {};
  if (key) headers.Authorization = `Bearer ${key}`;

  const r = await fetch(url, { headers });
  const mime = r.headers.get('content-type') || '';
  if (!r.ok || !mime.startsWith('image/')) {
    let msg = `Gagal (${r.status})`;
    try {
      const j = JSON.parse(await r.text());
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

  const key = process.env.POLLINATIONS_API_KEY || '';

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

  try {
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 4 * 1024 * 1024) return res.status(400).json({ error: 'Gambar terlalu besar' });

    const imageUrl = await uploadTemp(buf, m[1]);
    const results = await Promise.allSettled(
      Array.from({ length: count }, () => editOne(prompt, imageUrl, key))
    );
    const images = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
    if (!images.length) throw results[0].reason;
    return res.status(200).json({ images });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Terjadi kesalahan' });
  }
}
