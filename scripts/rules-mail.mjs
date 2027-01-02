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
  for(const file of candidates.filter(f=>f.name==="入会連絡メール")){
   const base="/"+file.id;
   const deps=(await script(base+"/deployments","get deployments")).deployments.filter(x=>x.deploymentConfig.versionNumber);
   const head=(await script(base+"/content","head")).files;
   for(const x of deps){const v=x.deploymentConfig.versionNumber;const files=(await script(base+"/content?versionNumber="+v,"live")).files;note("web "+v+" synced="+(fingerprint(head)===fingerprint(files))+" "+files.map(f=>f.source.split(old).length-1))}
   for(const f of head){const s=f.source;if(s.includes("function buildRegisteredBody"))note(s.split("function buildRegisteredBody")[1].split("function ")[0].split("\n").filter(l=>/予約|RESERVATION|会則|ご不明点|URL|rules/i.test(l)).join(" | "));}
  }
  const legacyMatch = (await Promise.all(candidates.map(async file => {
    const deployment = await script('/' + file.id + '/deployments/' + legacyDeployment, 'verify WEB deployment', 'GET', undefined, true);
    return deployment?.deploymentId === legacyDeployment ? {id: file.id, deployment} : null;
  }))).filter(Boolean);
  if (legacyMatch.length !== 1 || legacyMatch[0].id === adminProject) throw new Error('Expected existing separate WEB signup deployment was not found');
  const {id, deployment} = legacyMatch[0];
return id}
async function review(label,pid,did){
const base='/'+pid,dp=base+'/deployments/'+did,dep=(await script(dp,'read deployment')).deploymentConfig;
const read=async v=>(await script(base+'/content'+(v?'?versionNumber='+v:''),'read code')).files;
const head=await read(),live=await read(dep.versionNumber);
note(label+' v'+dep.versionNumber+' synced='+ (fingerprint(head)===fingerprint(live)));
for(const {name,source:s} of live)if(/1a9b236|会則について|buildRegisteredBody|buildTourCompletionEmail_|計算書のご送付/.test(s)){
 note([name,s.split(old).length-1,s.split(url).length-1,...s.split('\n').filter(l=>/rulesSection|会則について|buildRegisteredBody|buildTourCompletionEmail_|計算書のご送付/.test(l)).map(l=>l.slice(0,90))].join(' | '))
}
}
await review('store',adminProject,id);await locate();
