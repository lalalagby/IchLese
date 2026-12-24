import assert from 'node:assert/strict';

// In automated Electron sessions a minimized BrowserWindow can still report
// document.visibilityState === "visible". Only restore our own test window.
export async function prepareReaderWindow(app) {
  const state=await app.evaluate(({BrowserWindow})=>{
    const [win]=BrowserWindow.getAllWindows();
    const restored=win.isMinimized();
    if(restored)win.restore();
    return {restored,visible:win.isVisible(),minimized:win.isMinimized()};
  });
  assert.ok(state.visible&&!state.minimized,'Reader window unavailable before timed input');
  return state.restored;
}

export async function checkReaderWindow(app) {
  const visible=await app.evaluate(({BrowserWindow})=>{
    const [win]=BrowserWindow.getAllWindows();
    return win.isVisible()&&!win.isMinimized();
  });
  assert.ok(visible,'Reader window unavailable after timed input');
}
