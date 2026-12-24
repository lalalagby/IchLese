import type { Result } from '../shared/bridge.js';

export const releasesPage = 'https://github.com/lalalagby/IchLese/releases';
const api = 'https://api.github.com/repos/lalalagby/IchLese/releases';

function tag(release: unknown) {
  if (!release || typeof release !== 'object' || !('tag_name' in release)) return;
  if (typeof release.tag_name === 'string') return release.tag_name.trim() || undefined;
}

/** Compare publication times, not the order in which the underlying commits were made. */
async function betaTag(get: (suffix: string) => Promise<Response>) {
  let latest: string | undefined;
  let published = -Infinity;
  for (let page = 1; ; page++) {
    // Only use Link to detect another page. Keep every request on the fixed GitHub endpoint.
    const response = await get('?per_page=100' + (page === 1 ? '' : '&page=' + page));
    const releases: unknown = await response.json();
    if (!Array.isArray(releases)) return;
    for (const release of releases) {
      if (release?.draft !== false || typeof release.published_at !== 'string') continue;
      const time = Date.parse(release.published_at);
      const name = tag(release);
      if (name && time > published) {
        latest = name;
        published = time;
      }
    }
    if (!response.headers.get('link')?.includes('rel="next"')) return latest;
  }
}

export async function checkRelease(current: string, request = fetch): Promise<Result<{current: string; latest: string}>> {
  const signal = AbortSignal.timeout(8000);
  async function get(suffix: string) {
    const response = await request(api + suffix, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'IchLese' },
      redirect: 'error', credentials: 'omit', signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('release-unavailable');
    }
    return response;
  }
  try {
    const latest = /-beta\.\d+$/.test(current)
      ? await betaTag(get)
      : tag(await (await get('/latest')).json());
    if (latest) return { ok: true, value: { current, latest } };
  } catch {
    return { ok: false, code: 'release-unavailable' };
  }
  return { ok: false, code: 'release-unavailable' };
}
