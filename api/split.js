// Pecah gambar anime jadi layer (PSD) via Hugging Face Space See-through.
// Token: environment variable HF_TOKENS (pisahkan koma) atau HF_TOKEN.
// Memakai queue API Gradio supaya pesan error aslinya (misal jatah GPU habis) terlihat.
const HOST = 'https://24yearsold-see-through-demo.hf.space';
const MAX_MS = 280000;

let fnCache = null;

async function getFnIndex(auth) {
  if (fnCache !== null) return fnCache;
  const r = await fetch(`${HOST}/config`, { headers: auth });
  if (!r.ok) throw new Error(`Gagal membaca config Space (${r.status}). Space mungkin sedang tidur atau restart.`);
  const c = await r.json();
  const dep = (c.dependencies || []).find((d) => d.api_name === 'inference');
  if (!dep) throw new Error('Fungsi "inference" tidak ditemukan di Space (Space mungkin sudah berubah).');
  fnCache = dep.id;
  return fnCache;
}

function errText(m) {
  const o = m.output || {};
  const s = o.error || o.message || m.title || m.message;
  if (s) return String(s);
  try { return JSON.stringify(o).slice(0, 300); } catch { return 'tanpa pesan'; }
}

async function runWithToken(token, buf, mime, resolution, lr, trace) {
  const auth = { Authorization: `Bearer ${token}` };
  const t0 = Date.now();
  const sec = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';

  const fn = await getFnIndex(auth);
  trace.push(`config ok (fn ${fn}) ${sec()}`);

  // 1) upload
  const ext = mime.split('/')[1] || 'jpg';
  const fd = new FormData();
  fd.append('files', new Blob([buf], { type: mime }), 'input.' + ext);
  const up = await fetch(`${HOST}/gradio_api/upload`, { method: 'POST', headers: auth, body: fd });
  if (!up.ok) throw new Error(`Upload gagal (${up.status})`);
  const upj = await up.json();
  const path = Array.isArray(upj) ? upj[0] : null;
  if (!path) throw new Error('Upload gagal (tidak ada path)');
  trace.push(`upload ok ${sec()}`);

  // 2) join antrean
  const session = Math.random().toString(36).slice(2, 12);
  const join = await fetch(`${HOST}/gradio_api/queue/join`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      data: [
        {
          path,
          url: `${HOST}/gradio_api/file=${path}`,
          orig_name: 'input.' + ext,
          meta: { _type: 'gradio.FileData' },
        },
        resolution,
        Math.floor(Math.random() * 9999),
        lr,
      ],
      fn_index: fn,
      session_hash: session,
      event_data: null,
      trigger_id: null,
    }),
  });
  const jtext = await join.text();
  if (!join.ok) throw new Error(`Join antrean gagal (${join.status}): ${jtext.slice(0, 300)}`);
  trace.push(`join ok ${sec()}`);

  // 3) baca stream hasil
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), MAX_MS);
  try {
    const r = await fetch(`${HOST}/gradio_api/queue/data?session_hash=${session}`, {
      headers: auth,
      signal: ctrl.signal,
    });
    if (!r.ok || !r.body) throw new Error(`Stream gagal (${r.status})`);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let acc = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      acc += dec.decode(value, { stream: true });
      let i;
      while ((i = acc.indexOf('\n\n')) >= 0) {
        const chunk = acc.slice(0, i);
        acc = acc.slice(i + 2);
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data:')) continue;
          let m;
          try { m = JSON.parse(line.slice(5)); } catch { continue; }
          if (m.msg === 'estimation') trace.push(`antre #${m.rank} ${sec()}`);
          else if (m.msg === 'process_starts') trace.push(`mulai proses ${sec()}`);
          else if (m.msg === 'process_completed') {
            trace.push(`selesai ${m.success ? 'sukses' : 'GAGAL'} ${sec()}`);
            reader.cancel().catch(() => {});
            if (!m.success) throw new Error(errText(m));
            return m.output;
          } else if (m.msg === 'unexpected_error' || m.msg === 'error') {
            throw new Error(errText(m));
          }
        }
      }
    }
    throw new Error('Stream berakhir tanpa hasil');
  } finally {
    clearTimeout(timer);
  }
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

  const order = tokens.map((t, i) => ({ t, i, r: Math.random() })).sort((a, b) => a.r - b.r);
  const started = Date.now();
  const failures = [];

  for (const { t, i } of order) {
    const trace = [];
    try {
      const out = await runWithToken(t, buf, m[1], resolution, lr, trace);
      const data = out?.data || [];
      const file = data[0];
      const gallery = Array.isArray(data[1]) ? data[1] : [];
      const layers = gallery
        .map((it) => ({ url: (it.image || it).url, caption: it.caption || '' }))
        .filter((l) => l.url);
      return res.status(200).json({
        psd: file?.url || null,
        layers,
        account: i + 1,
        seconds: Math.round((Date.now() - started) / 1000),
        tried: failures.length + 1,
      });
    } catch (e) {
      failures.push(`Akun ${i + 1}: ${e.message}\n   langkah: ${trace.join(' > ') || '-'}`);
    }
  }
  return res.status(500).json({ error: failures.join('\n\n') });
}
