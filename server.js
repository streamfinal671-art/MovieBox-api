const express = require('express');
const axios = require('axios');
const cors = require('cors');

const app = express();
app.use(cors({ origin: '*' }));
app.use(express.json());

// Current active MovieBox API mirrors
const MB_BASES = [
  'https://h5-api.aoneroom.com',
  'https://mzfi.me',
  'https://moviebox.ph',
];

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function buildHeaders(detailPath = '') {
  const referer = detailPath
    ? `https://officialmoviebox.com/movies/${detailPath}`
    : 'https://officialmoviebox.com/';
  return {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Origin': 'https://officialmoviebox.com',
    'Referer': referer,
    'x-request-lang': 'en',
    'x-client-build': '3.0.0',
  };
}

// 1. SEARCH (with detailPath extraction)
app.get('/api/moviebox/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.status(400).json({ success: false, error: 'q required' });

  try {
    for (const base of MB_BASES) {
      try {
        const r = await axios.post(
          `${base}/wefeed-mobile-bff/subject-api/search/v2`,
          { keyword: q, page: 1, perPage: 20 },
          { headers: buildHeaders(), timeout: 12000 }
        );

        const groups = r.data?.data?.results || [];
        const results = [];
        for (const g of groups) {
          (g.subjects || []).forEach((s) => {
            results.push({
              subjectId: String(s.subjectId || s.subject_id || s.id || ''),
              title: s.title || s.name || '',
              poster: s.cover?.url || s.poster || '',
              detailPath: s.detailPath || s.detail_path || '',
            });
          });
        }
        if (results.length) return res.json({ success: true, results });
      } catch (e) {}
    }
    res.status(404).json({ success: false, error: 'No search results' });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Search failed' });
  }
});

// 2. RESOLVE STREAM (multi-endpoint fallback)
app.get('/api/moviebox/stream/:subjectId', async (req, res) => {
  const { subjectId } = req.params;
  const se = Number(req.query.se ?? req.query.season ?? 0);
  const ep = Number(req.query.ep ?? req.query.episode ?? 0);
  const detailPath = req.query.detailPath || req.query.detail_path || '';

  const headers = buildHeaders(detailPath);
  let rawData = null;

  // Endpoint list in priority order
  const attempts = [
    // 1. Classic download endpoint (requires detailPath sometimes)
    async () => {
      const r = await axios.get(
        `${MB_BASES[0]}/wefeed-h5-bff/web/subject/download`,
        { params: { subjectId, se, ep, detail_path: detailPath }, headers, timeout: 15000 }
      );
      return r.data;
    },
    // 2. Play endpoint
    async () => {
      const r = await axios.get(
        `${MB_BASES[0]}/wefeed-h5-bff/web/subject/play`,
        { params: { subjectId, se, ep, detail_path: detailPath }, headers, timeout: 15000 }
      );
      return r.data;
    },
    // 3. Mobile subject-api/get
    async () => {
      const r = await axios.post(
        `${MB_BASES[0]}/wefeed-mobile-bff/subject-api/get`,
        { subjectId, se, ep, detailPath },
        { headers, timeout: 15000 }
      );
      return r.data;
    },
    // 4. resource-position/v2 failover
    async () => {
      const r = await axios.get(
        `${MB_BASES[0]}/resource-position/v2`,
        { params: { subjectId, se, ep }, headers, timeout: 15000 }
      );
      return r.data;
    },
  ];

  for (const fn of attempts) {
    try {
      const data = await fn();
      if (data && (data.data || data.downloads || data.streams)) {
        rawData = data;
        break;
      }
    } catch (e) {}
  }

  if (!rawData) {
    return res.status(502).json({
      success: false,
      error: 'MovieBox stream resolution failed on all endpoints',
    });
  }

  // Extract stream URL from whichever shape came back
  const d = rawData.data || rawData;
  const list =
    d.downloads ||
    d.streams ||
    d.playInfo?.streams ||
    d.sources ||
    [];

  if (!list.length) {
    return res.status(404).json({ success: false, error: 'No streams in response' });
  }

  // Pick best stream (prefer 1080p MP4)
  const pick =
    list.find((s) => Number(s.resolution) === 1080) ||
    list[0];

  const streamUrl =
    pick.url || pick.file || pick.playlist || pick.src;

  if (!streamUrl) {
    return res.status(404).json({ success: false, error: 'No URL in stream object' });
  }

  // Proxy so the browser never touches MovieBox CDN directly
  const proxied = `${req.protocol}://${req.get('host')}/api/proxy?url=${encodeURIComponent(
    streamUrl
  )}`;

  res.json({
    success: true,
    subjectId,
    season: se,
    episode: ep,
    resolution: pick.resolution || 1080,
    streamUrl: proxied,
    rawUrl: streamUrl,
  });
});

// 3. PROXY with Range support
app.get('/api/proxy', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.status(400).send('url required');

  try {
    const headers = {
      'User-Agent': UA,
      'Referer': 'https://officialmoviebox.com/',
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
      if (upstream.headers['content-range'])
        res.setHeader('Content-Range', upstream.headers['content-range']);
      if (upstream.headers['content-length'])
        res.setHeader('Content-Length', upstream.headers['content-length']);
    } else if (upstream.headers['content-length']) {
      res.setHeader('Content-Length', upstream.headers['content-length']);
    }

    upstream.data.pipe(res);
    req.on('close', () => upstream.data.destroy());
  } catch (err) {
    res.status(500).send('Proxy failed');
  }
});

app.listen(process.env.PORT || 3000, '0.0.0.0', () =>
  console.log('MovieBox backend running')
);
