// Pecah gambar anime jadi layer (PSD) via Hugging Face Space See-through.
// Token disimpan di environment variable HF_TOKEN (tidak pernah ke browser).
const HOST = 'https://24yearsold-see-through-demo.hf.space';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const token = process.env.HF_TOKEN;
  if (!token) return res.status(500).json({ error: 'HF_TOKEN belum diset di environment' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const m = String(body?.image || '').match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!m) return res.status(400).json({ error: 'Gambar tidak valid' });
  const resolution = [768, 1024, 1280].includes(parseInt(body?.resolution)) ? parseInt(body.resolution) : 768;
  const lr = !!body?.lr;
  const auth = { Authorization: `Bearer ${token}` };

  try {
    // 1) upload gambar ke Space
    const buf = Buffer.from(m[2], 'base64');
    const fd = new FormData();
    fd.append('files', new Blob([buf], { type: m[1] }), 'input.' + (m[1].split('/')[1] || 'jpg'));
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
      throw new Error(errMsg && errMsg !== 'null' ? errMsg.replace(/^"|"$/g, '') : 'Proses gagal atau jatah GPU habis');
    }

    const file = result[0];
    const gallery = Array.isArray(result[1]) ? result[1] : [];
    const layers = gallery
      .map((it) => ({ url: (it.image || it).url, caption: it.caption || '' }))
      .filter((l) => l.url);

    return res.status(200).json({ psd: file?.url || null, layers });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Terjadi kesalahan' });
  }
}
