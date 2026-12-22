// Proxy untuk mengambil gambar layer dari Space (menghindari masalah CORS saat dibuat ZIP)
const HOST = 'https://24yearsold-see-through-demo.hf.space/';

export default async function handler(req, res) {
  const u = String(req.query?.u || '');
  if (!u.startsWith(HOST)) return res.status(400).json({ error: 'URL tidak valid' });
  try {
    const r = await fetch(u);
    if (!r.ok) return res.status(502).json({ error: `Gagal mengambil layer (${r.status})` });
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', r.headers.get('content-type') || 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.status(200).send(buf);
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Terjadi kesalahan' });
  }
}
