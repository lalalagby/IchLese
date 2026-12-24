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
