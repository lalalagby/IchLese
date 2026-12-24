import { expect, test, vi } from 'vitest';
import { checkRelease } from '../main/updates.js';

test('explicit check reads only the public release endpoint and returns both version labels', async () => {
 const request = vi.fn(async () => Response.json({tag_name:'v0.2.0'}));
 await expect(checkRelease('0.1.0', request)).resolves.toEqual({ok:true,value:{current:'0.1.0',latest:'v0.2.0'}});
 expect(request).toHaveBeenCalledExactlyOnceWith('https://api.github.com/repos/lalalagby/IchLese/releases/latest',
  expect.objectContaining({credentials:'omit',redirect:'error',headers:{Accept:'application/vnd.github+json','User-Agent':'IchLese'}}));
});

test.each([() => Response.json({}, {status:404}), () => Response.json({tag_name:null}), () => {throw Error('offline');}])(
 'unavailable release never reports the installed version as current', async response => {
  await expect(checkRelease('0.1.0', async () => response())).resolves.toEqual({ok:false,code:'release-unavailable'});
 });

const beta = '0.1.0-beta.1';
const candidate = {tag_name:'v0.2.0-beta.2', prerelease:true, draft:false, published_at:'2026-03-04T12:00:00Z'};
const stable = {...candidate, tag_name:'v0.1.0', prerelease:false, published_at:'2026-03-01T12:00:00Z'};

test.each([candidate, {...stable,published_at:'2026-04-01T00:00:00Z'}])(
 'beta finds the most recently published non-draft tag across channels: $tag_name', async newest => {
  const request = vi.fn(async () => Response.json([stable, newest, {...candidate,draft:true,published_at:'2026-05-01T00:00:00Z'},candidate]));
  await expect(checkRelease(beta,request)).resolves.toEqual({ok:true,value:{current:beta,latest:newest.tag_name}});
  expect(request).toHaveBeenCalledExactlyOnceWith('https://api.github.com/repos/lalalagby/IchLese/releases?per_page=100',
   expect.objectContaining({credentials:'omit',redirect:'error'}));
 });

test('beta never follows an arbitrary pagination target', async () => {
 const request = vi.fn().mockResolvedValueOnce(Response.json([stable], {headers:{link:'<https://example.org/>; rel="next"'}}))
  .mockResolvedValueOnce(Response.json([candidate]));
 await expect(checkRelease(beta,request)).resolves.toMatchObject({ok:true,value:{latest:candidate.tag_name}});
 expect(request.mock.calls.map(args=>args[0])).toEqual(['https://api.github.com/repos/lalalagby/IchLese/releases?per_page=100',
  'https://api.github.com/repos/lalalagby/IchLese/releases?per_page=100&page=2']);
});

test('empty or invalid public releases never imply an available update', async () => {
 for (const payload of [[],null,[{...candidate,draft:true}],[{...candidate,published_at:null}],[{...candidate,tag_name:' '}],stable]) {
  await expect(checkRelease(beta,async()=>Response.json(payload))).resolves.toEqual({ok:false,code:'release-unavailable'});
 }
});
