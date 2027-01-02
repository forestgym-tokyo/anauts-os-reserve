import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const tmp=fs.mkdtempSync('/tmp/rules-');
const id='AKfycbyvpQRxRpMRfpaQHtBar77dViCqPl-hdFW-2yMdozhN8RHtwcrFiNEM9cvEbny4x9q0';
const old='https://www.theforestgym.com/_files/ugd/526cde_1a9b23631b2b4b07aa604a62da923dee.pdf',url='https://forestgym-tokyo.github.io/membership-form/rules.pdf';
const note=s=>console.log('::notice::'+s);
fs.writeFileSync(tmp+'/auth',process.env.CLASPRC_JSON,{mode:0o600});
const cfg=JSON.parse(process.env.CLASP_JSON);
delete process.env.CLASPRC_JSON;delete process.env.CLASP_JSON;
const legacyDeployment = 'AKfycbynTLgYkJCjz2cyE9wgNhRF5yyBlccfsGt-3lFm6sHgrrSiASeZeEzoZzSzkYA3u8mzoA';

async function connect(authFile) {
  const credentials = JSON.parse(fs.readFileSync(authFile, 'utf8')).tokens.default;
  const result = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token', client_id: credentials.client_id,
      client_secret: credentials.client_secret, refresh_token: credentials.refresh_token
    }),
    signal: AbortSignal.timeout(15000)
  });
  if (!result.ok) throw new Error('Google token refresh returned HTTP ' + result.status);
  const {access_token: token} = await result.json();
  if (!token) throw new Error('Google returned no access token');
  const appsScript = 'https://script.googleapis.com/v1/projects';
  const drive = 'https://www.googleapis.com/drive/v3/files';
  return async function request(base, path, label, method = 'GET', body, missingOk = false) {
    const response = await fetch((base === 'script' ? appsScript : drive) + path, {
      method, headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000)
    });
    if (missingOk && response.status === 404) return null;
    if (!response.ok) throw new Error(label + ' returned HTTP ' + response.status);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

const fingerprint = files => files.map(({name,type,source}) =>
  JSON.stringify([name,type,type === 'JSON' ? JSON.parse(source) : source])).sort().join('\n');
const request=await connect(tmp+'/auth'),script=(...a)=>request('script',...a),drive=(...a)=>request('drive',...a);
const adminProject=cfg.scriptId;
async function locate(){
  const candidates = [];
  let token;
  do {
    const params = new URLSearchParams({
      q: "trashed = false and mimeType = 'application/vnd.google-apps.script'",
      fields: 'nextPageToken,files(id,name)', pageSize: '100'
    });
    if (token) params.set('pageToken', token);
    const page = await drive('?' + params, 'list enrollment scripts');
    candidates.push(...(page?.files || []).filter(file => /入会|会員|申込|申請|member|enroll|tfg|forest|anauts/i.test(file.name)));
    token = page?.nextPageToken;
  } while (token);
  const targets=candidates.filter(f=>f.name==="入会連絡メール");
  assert.equal(targets.length,1);
  const base="/"+targets[0].id;
  const deps=(await script(base+"/deployments","get deployments")).deployments.filter(x=>x.deploymentConfig.versionNumber);
  assert.equal(deps.length,1);
  await review("web",targets[0].id,deps[0].deploymentId);
}
async function review(label,pid,did){
const base='/'+pid,dp=base+'/deployments/'+did,dep=(await script(dp,'read deployment')).deploymentConfig;
const read=async v=>(await script(base+'/content'+(v?'?versionNumber='+v:''),'read code')).files;
const head=await read(),live=await read(dep.versionNumber);
note(label+' v'+dep.versionNumber+' synced='+ (fingerprint(head)===fingerprint(live)));
for(const {name,source:s} of live)if(/1a9b236|会則について|buildRegisteredBody|buildTourCompletionEmail_|計算書のご送付/.test(s)){
 note([name,s.split(old).length-1,s.split(url).length-1,...s.split('\n').filter(l=>/rulesSection|会則について|buildRegisteredBody|buildTourCompletionEmail_|計算書のご送付/.test(l)).map(l=>l.slice(0,90))].join(' | '))
}
if(label==='store')return;
assert.equal(dep.versionNumber,68);
assert(fingerprint(head)===fingerprint(live));
const expected=live.map(({name,type,source})=>({name,type,source}));
const matches=expected.filter(f=>f.source.includes('function buildRegisteredBody('));
assert.equal(matches.length,1);
const file=matches[0];
const start=file.source.indexOf('function buildRegisteredBody(');
const end=file.source.indexOf('\n}',start);
assert(end>start);
const body=file.source.slice(start,end);
const marker='ご不明点がございましたら';
assert(body.includes('計算書のご送付')&&body.includes('RESERVATION_URL')&&!/会則|rules\.pdf/.test(body));
assert.equal(body.split(marker).length,2);
const section=['■ 会則について','The Forest Gymの会則は、以下のURLからご確認いただけます。',url,'','━━━━━━━━━━━━━━━━━━━','',''].join(body.includes('\r\n')?'\r\n':'\n');
file.source=file.source.slice(0,start)+body.replace(marker,section+marker)+file.source.slice(end);
assert.equal(file.source.split(url).length,2);
assert(!file.source.includes(old));
new Function(file.source);
const equal=(a,b)=>fingerprint(a)===fingerprint(b);
const verify=async(v,expected)=>assert(equal(await read(v),expected),'content mismatch');
const set=async versionNumber=>script(dp,'publish','PUT',{deploymentConfig:{...dep,versionNumber}});
const save=async files=>script(base+'/content','save','PUT',{files:files.map(({name,type,source})=>({name,type,source}))});
await verify(null,head);
assert.equal((await script(dp,'version')).deploymentConfig.versionNumber,dep.versionNumber);
await save(expected);
await verify(null,expected);
const {versionNumber:v}=await script(base+'/versions','create version','POST',{description:'Update enrollment email rules PDF'});
await verify(v,expected);
await set(v);
for(let i=0;i<8;i++){await new Promise(r=>setTimeout(r,2000));if((await script(dp,"check")).deploymentConfig.versionNumber===v)break;}
assert.equal((await script(dp,'version')).deploymentConfig.versionNumber,v);
await verify(v,expected);
note(label+' verified v'+v);
}
await review('store',adminProject,id);await locate();
