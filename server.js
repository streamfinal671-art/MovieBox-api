const express = require('express');
const axios = require('axios');
const cors = require('cors');

const app = express();
app.use(cors({ origin: '*' }));
app.use(express.json());

const MB_BASE = 'https://moviebox.ph';
const H5_BASE = 'https://h5-api.aoneroom.com';

const MB_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Origin': MB_BASE,
  'Referer': MB_BASE + '/',
};

// ============================================================
// 1. SEARCH MOVIEBOX
// ============================================================
app.get('/api/moviebox/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  const page = Number(req.query.page || 1);
  if (!q) return res.status(400).json({ success: false, error: 'q required' });

  try {
    // Primary: h5 API
    const r = await axios.post(
      `${H5_BASE}/wefeed-h5-bff/web/subject/search`,
      { keyword: q, page, perPage: 20 },
      { headers: { ...MB_HEADERS, 'Content-Type': 'application/json' }, timeout: 12000 }
    );

    const items =
      r.data?.data?.items ||
      r.data?.items ||
      r.data?.data?.list ||
      [];

    const results = items.map((item) => ({
      subjectId: String(item.subjectId ?? item.subject_id ?? item.id ?? ''),
      title: item.title || item.name || '',
      poster: item.cover?.url || item.poster || item.image || '',
      year: item.year || (item.releaseDate || '').slice(0, 4),
      rating: item.imdbRatingValue || item.rating || null,
      type: item.subjectType === 2 || item.type === 'tv' ? 'tv' : 'movie',
      detailPath: item.detailPath || '',
    })).filter(x => x.subjectId);

    res.json({ success: true, results });
  } catch (err) {
    console.log('MovieBox search error:', err.message);
    res.status(500).json({ success: false, error: 'Search failed' });
  }
});

// ============================================================
// 2. RESOLVE STREAM (direct MP4 URL from MovieBox)
// ============================================================
app.get('/api/moviebox/stream/:subjectId', async (req, res) => {
  const { subjectId } = req.params;
  const se = Number(req.query.se ?? req.query.season ?? 0);
  const ep = Number(req.query.ep ?? req.query.episode ?? 0);
  const wantRes = Number(req.query.res || 1080);

  try {
    const r = await axios.get(
      `${MB_BASE}/wefeed-h5-bff/web/subject/download`,
      {
        params: { subjectId, se, ep },
        headers: MB_HEADERS,
        timeout: 15000,
      }
    );

    const downloads =
      r.data?.data?.downloads ||
      r.data?.downloads ||
      [];

    if (!downloads.length) {
      return res.status(404).json({
        success: false,
        error: 'No stream found for this subjectId / season / episode',
      });
    }

    // Pick closest resolution to requested
    const sorted = [...downloads].sort(
      (a, b) => Math.abs((a.resolution || 0) - wantRes) - Math.abs((b.resolution || 0) - wantRes)
    );
    const pick = sorted[0];

    const proxiedUrl = `${req.protocol}://${req.get('host')}/api/proxy?url=${encodeURIComponent(pick.url)}`;

    res.json({
      success: true,
      subjectId,
      season: se,
      episode: ep,
      resolution: pick.resolution,
      sizeBytes: pick.size,
      ext: pick.ext || 'mp4',
      streamUrl: proxiedUrl,
      rawUrl: pick.url,
      all: downloads.map(d => ({ resolution: d.resolution, size: d.size, ext: d.ext })),
    });
  } catch (err) {
    console.log('MovieBox stream error:', err.message);
    res.status(500).json({ success: false, error: 'Stream resolution failed' });
  }
});

// ============================================================
// 3. UNIVERSAL PROXY (with Range support for MP4 seeking)
// ============================================================
app.get('/api/proxy', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).send('url required');

  try {
    const headers = {
      'User-Agent': MB_HEADERS['User-Agent'],
      'Referer': MB_BASE + '/',
      'Origin': MB_BASE,
      'Accept': '*/*',
    };

    if (req.headers.range) headers['Range'] = req.headers.range;

    const upstream = await axios({
      method: 'GET',
      url,
      responseType: 'stream',
      headers,
      timeout: 30000,
      validateStatus: (s) => s >= 200 && s < 400,
    });

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', upstream.headers['content-type'] || 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');

    if (upstream.status === 206) {
      res.status(206);
      if (upstream.headers['content-range']) res.setHeader('Content-Range', upstream.headers['content-range']);
      if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
    } else if (upstream.headers['content-length']) {
      res.setHeader('Content-Length', upstream.headers['content-length']);
    }

    upstream.data.pipe(res);

    req.on('close', () => upstream.data.destroy());
  } catch (err) {
    console.log('Proxy error:', err.message);
    if (!res.headersSent) res.status(500).send('Proxy failed');
  }
});

// ============================================================
// 4. HEALTH
// ============================================================
app.get('/', (req, res) => res.json({ success: true, service: 'Nova MovieBox Backend' }));
app.get('/api/health', (req, res) => res.json({ success: true, status: 'online', time: new Date() }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`🚀 MovieBox backend on ${PORT}`));
