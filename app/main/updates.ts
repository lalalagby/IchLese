import type { Result } from '../shared/bridge.js';

export const releasesPage = 'https://github.com/lalalagby/IchLese/releases';

/** Read only the public release tag. Redirects never become a second network destination. */
export async function checkRelease(current: string, request = fetch): Promise<Result<{current: string; latest: string}>> {
  try {
    const response = await request('https://api.github.com/repos/lalalagby/IchLese/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'IchLese' },
      redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, code: 'release-unavailable' };
    }
    const release: unknown = await response.json();
    if (typeof release !== 'object' || release === null || !('tag_name' in release)
      || typeof release.tag_name !== 'string' || !release.tag_name.trim()) {
      return { ok: false, code: 'release-unavailable' };
    }
    return { ok: true, value: { current, latest: release.tag_name } };
  } catch {
    return { ok: false, code: 'release-unavailable' };
  }
}
