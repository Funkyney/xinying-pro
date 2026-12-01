const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, session } = require('electron');
const temporary = process.env.XINYING_PACKAGED_UPLOAD_TEMP;
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-packaged-upload-/);
assert.equal(process.resourcesPath, path.join(temporary, 'host/resources'));
assert.equal(fs.existsSync(path.join(process.resourcesPath, 'app.asar')), false);
fs.mkdirSync(path.join(temporary, 'profile'));
app.setPath('userData', path.join(temporary, 'profile'));
app.setPath('sessionData', path.join(temporary, 'profile'));
app.disableHardwareAcceleration();
let denied = 0;
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const deny = /^https?:/.test(details.url) && new URL(details.url).origin !== 'https://blueaivideo.com';
    if (deny) denied++; callback({ cancel: deny });
  });
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  globalThis.uploadFixture = { unexpectedNetwork: () => denied, userData: () => app.getPath('userData') };
  await window.loadURL('about:blank');
});
app.on('window-all-closed', () => app.quit());
