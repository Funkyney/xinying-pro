// Isolated Chromium host, never the production main or the user's profile.
const path=require('node:path');
const {app,BrowserWindow,net}=require('electron');
const [temporary]=process.argv.slice(2);
if(!temporary||!path.isAbsolute(temporary)) throw Error('Explicit isolated profile required');
app.setPath('userData',path.join(temporary,'profile'));
app.setPath('sessionData',path.join(temporary,'profile'));
app.disableHardwareAcceleration();
const deny=()=>{throw Error('No network, credentials, services or child processes in filter fixture');};
globalThis.fetch=deny; net.fetch=deny; net.request=deny;
for(const name of ['node:http','node:https']){const module=require(name);module.request=module.get=deny;}
for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])require('node:child_process')[name]=deny;
app.whenReady().then(async()=>{
  const window=new BrowserWindow({show:false,width:1200,height:800,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}});
  await window.loadURL('about:blank');
}).catch(error=>{console.error(error);app.exit(1);});
app.on('window-all-closed',()=>app.quit());
