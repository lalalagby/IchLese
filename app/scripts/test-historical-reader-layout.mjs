import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';

const browser=await chromium.launch({channel:process.env.ICHLESE_TEST_BROWSER||'msedge'});
const page=await browser.newPage();
const demo=version=>pathToFileURL(path.resolve(import.meta.dirname,'../../prototype',version,'demo.html')).href;
try {
  await page.goto(demo('v1f'));
  for(const action of ['set-position','reflow','toggle-mode','restart']){
    await page.locator('[data-action="'+action+'"]').first().click();
    assert.equal(await page.locator('#sample mark').innerText(),'甲乙😀');
    assert.match(await page.locator('#state').innerText(),/甲乙😀｜丙/);
  }
  for(const width of [720,960,1024,1152,1280,1440]){
    await page.setViewportSize({width,height:900});
    await page.goto(demo('v4'));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.goto(demo('v2'));
    await page.keyboard.press('Tab');
    const contrast=await page.evaluate(()=>{
      const active=document.activeElement,focus=getComputedStyle(active);
      let node=active.parentElement;
      while(node.parentElement&&getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)')node=node.parentElement;
      const luminance=color=>{
        const rgb=(color.match(/\d+/g)||[]).slice(0,3).map(value=>Number(value)/255)
          .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
        return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
      };
      const a=luminance(focus.outlineColor),b=luminance(getComputedStyle(node).backgroundColor);
      return {width:parseFloat(focus.outlineWidth),ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)};
    });
    assert.ok(contrast.width>=2&&contrast.ratio>=3,JSON.stringify(contrast));
    const initialHeight=(await page.locator('#reader').boundingBox()).height;
    await page.locator('#mode-scrolling').click();
    assert.equal(await page.locator('#pager').isVisible(),false);
    await page.locator('#mode-paginated').click();
    assert.equal(await page.locator('#pager').isVisible(),true);
    assert.ok(Math.abs((await page.locator('#reader').boundingBox()).height-initialHeight)<=1);
    await page.locator('#select-across').click();
    const feedback=await page.locator('#event').innerText();
    assert.match(feedback,/7 个 Unicode/);
    await page.setViewportSize({width:width+17,height:880});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.equal(await page.locator('#event').innerText(),feedback);
  }
  for(const action of ['highlight','straight','wave','write']){
    await page.goto(demo('v3'));
    await page.locator('#selection-candidate').click();
    await page.locator('[data-selection-action="'+action+'"]').click();
    if(action==='write'){
      await page.locator('#thought-input').fill('稳定位置');
      await page.locator('#thought-save').click();
    }
    const location=page.locator('#right-content .current-title .location');
    assert.equal(await location.innerText(),'第一章 · 50%');
    assert.equal(await page.locator('#reading-position').innerText(),await location.innerText());
    await page.locator('#overview-tab').click();
    await page.locator('#selection-candidate').click();
    assert.equal(await location.innerText(),'第一章 · 50%');
    assert.equal(await page.locator('#selection-toolbar').isVisible(),false);
  }
  console.log('V2/V4 six viewport pairs and V3 four save actions passed');
} finally { await browser.close(); }
