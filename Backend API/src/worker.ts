import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { CinebyEngine, configureEngine } from './engine/CinebyScraperEngine';

interface Env {
  TMDB_API_KEY?: string;
  VIDNEST_BASE_URL?: string;
  VIDNEST_CIPHER_KEY?: string;
}

type AppContext = Context<{ Bindings: Env }>;

// Workers Cache (wrangler.toml [cache]) sits in front of the Worker and keys on the URL; we only set headers.
// Errors are no-store so a flaky upstream never gets pinned.
async function cached<T>(
  c: AppContext,
  ttlSeconds: number,
  load: () => Promise<T>,
  onError: (err: unknown) => unknown,
): Promise<Response> {
  try {
    const data = await load();
    return c.json(data, 200, { 'Cache-Control': `public, max-age=${ttlSeconds}` });
  } catch (err) {
    return c.json(onError(err), 502, { 'Cache-Control': 'no-store' });
  }
}

const app = new Hono<{ Bindings: Env }>();

app.use('*', cors({ origin: '*' }));

app.get('/health', (c) => {
  configureEngine({
    tmdbApiKey: c.env.TMDB_API_KEY,
    vidnestBaseUrl: c.env.VIDNEST_BASE_URL,
    vidnestCipherKey: c.env.VIDNEST_CIPHER_KEY,
  });
  return c.json({ status: 'ok', engine: CinebyEngine.getInstance().getSessionStatus() });
});

function withEnv(c: { env: Env }): void {
  configureEngine({
    tmdbApiKey: c.env.TMDB_API_KEY,
    vidnestBaseUrl: c.env.VIDNEST_BASE_URL,
    vidnestCipherKey: c.env.VIDNEST_CIPHER_KEY,
  });
}

app.get('/api/movies', (c) => {
  withEnv(c);
  const page = parseInt(c.req.query('page') || '1', 10) || 1;
  const sort = c.req.query('sort');
  const genre = c.req.query('genre');
  return cached(
    c,
    15 * 60,
    () => CinebyEngine.getInstance().listMovies(page, sort, genre),
    () => ({ error: 'Upstream catalog unavailable' }),
  );
});

app.get('/api/series', (c) => {
  withEnv(c);
  const page = parseInt(c.req.query('page') || '1', 10) || 1;
  const sort = c.req.query('sort');
  const genre = c.req.query('genre');
  return cached(
    c,
    15 * 60,
    () => CinebyEngine.getInstance().listSeries(page, sort, genre),
    () => ({ error: 'Upstream catalog unavailable' }),
  );
});

app.get('/api/movies/:slug', (c) => {
  withEnv(c);
  const slug = c.req.param('slug');
  return cached(
    c,
    30 * 60,
    () => CinebyEngine.getInstance().movieDetail(slug),
    () => ({ error: 'Upstream catalog unavailable' }),
  );
});

app.get('/api/series/:slug', (c) => {
  withEnv(c);
  const slug = c.req.param('slug');
  return cached(
    c,
    30 * 60,
    () => CinebyEngine.getInstance().seriesDetail(slug),
    () => ({ error: 'Upstream catalog unavailable' }),
  );
});

app.get('/api/series/:slug/season/:season/episode/:episode', (c) => {
  withEnv(c);
  const { slug, season, episode } = c.req.param();
  return cached(
    c,
    30 * 60,
    () => CinebyEngine.getInstance().episodeDetail(slug, parseInt(season, 10), parseInt(episode, 10)),
    () => ({ error: 'Upstream catalog unavailable' }),
  );
});

app.get('/api/search', (c) => {
  withEnv(c);
  const q = (c.req.query('q') || '').trim();
  if (!q) return c.json({ results: [], total: 0 });
  return cached(
    c,
    10 * 60,
    () => CinebyEngine.getInstance().search(q),
    () => ({ error: 'Upstream catalog unavailable' }),
  );
});

app.get('/api/playback/resolve', (c) => {
  withEnv(c);
  const contentType = c.req.query('contentType');
  const contentId = c.req.query('contentId');
  const contentTitle = c.req.query('contentTitle');
  if (!contentType || !contentId) {
    return c.json({ error: 'contentType and contentId are required' }, 400);
  }
  // ponytail: 5-min cache, streams rotate slowly. Repeat clicks = zero upstream.
  return cached(
    c,
    5 * 60,
    () => CinebyEngine.getInstance().resolvePlayback(contentType, contentId, contentTitle),
    (err) => ({ error: err instanceof Error ? err.message : 'Failed to resolve stream playback' }),
  );
});

export default app;
