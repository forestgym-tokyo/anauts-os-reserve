import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import assert from 'node:assert/strict';
const dir=fs.mkdtempSync(os.tmpdir()+'/tour-');
const dep='AKfycbyvpQRxRpMRfpaQHtBar77dViCqPl-hdFW-2yMdozhN8RHtwcrFiNEM9cvEbny4x9q0';
fs.writeFileSync(dir+'/.clasprc.json',process.env.CLASPRC_JSON,{mode:0o600});
fs.writeFileSync(dir+'/.clasp.json',JSON.stringify({scriptId:JSON.parse(process.env.CLASP_JSON).scriptId}),{mode:0o600});
function clasp(...args){
 const r=spawnSync('npx',['--yes','@google/clasp@3.4.1','--json','--auth',dir+'/.clasprc.json',...args],{cwd:dir,encoding:'utf8'});
 if(r.status)throw Error(args[0]+': '+((r.stderr+r.stdout).match(/invalid_grant|invalid_client|expired or revoked|unauthorized_client|PERMISSION_DENIED|invalid_request/i)||['failed'])[0]);
 return r.stdout;
}
try{
 const v=JSON.parse(clasp('list-deployments')).find(x=>x.deploymentId===dep)?.versionNumber;
 assert(Number.isInteger(v));
 console.log('Published version',v);
}finally{fs.rmSync(dir,{recursive:true,force:true});}
