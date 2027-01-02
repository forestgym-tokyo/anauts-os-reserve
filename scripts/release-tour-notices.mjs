import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const id=JSON.parse(process.env.CLASP_JSON).scriptId;
const dep='AKfycbyvpQRxRpMRfpaQHtBar77dViCqPl-hdFW-2yMdozhN8RHtwcrFiNEM9cvEbny4x9q0';
const {client_id,client_secret,refresh_token}=JSON.parse(process.env.CLASPRC_JSON).tokens.default;
const auth=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id,client_secret,refresh_token,grant_type:'refresh_token'})});
assert(auth.ok,'OAuth HTTP '+auth.status);
const {access_token}=await auth.json();
async function api(path,method='GET',data){
 const r=await fetch('https://script.googleapis.com/v1/projects/'+id+'/'+path,{method,headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json'},body:JSON.stringify(data)});
 if(!r.ok)throw Error(method+' '+path.split('/')[0]+' HTTP '+r.status+' '+(await r.json()).error?.status);
 return r.json();
}
const deployment=()=>api('deployments/'+dep);
const {deploymentConfig:cfg}=await deployment();
const v=cfg.versionNumber;
assert(Number.isInteger(v));
console.log('Published version',v);
const normalize=({files})=>JSON.stringify(files.map(({name,type,source})=>({name,type,source})).sort((a,b)=>a.name.localeCompare(b.name)));
const original=normalize(await api('content?versionNumber='+v));
const current=async()=>normalize(await api('content'));
assert(original===await current(),'Unpublished edits');
const files=JSON.parse(original);
const main=files.find(f=>/^99_Main(\.gs)?$/.test(f.name));
assert(main);
console.log('Matches repo',main.source.trim()===fs.readFileSync('gas/99_Main.gs','utf8').trim(), 'join handler',main.source.includes('case "webJoinView":'));
