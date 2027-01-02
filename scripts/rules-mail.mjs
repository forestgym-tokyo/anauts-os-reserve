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
function cli(dir,...args){
 try{return execFileSync('npx',['--yes','@google/clasp@3.4.1','--json','--auth',tmp+'/auth','--project',dir+'/.clasp.json',...args],{cwd:dir,encoding:'utf8',stdio:'pipe',maxBuffer:30000000})}catch{throw Error(args[0]+' failed')}
}
function pull(name,v){
 const d=tmp+'/'+name;fs.mkdirSync(d+'/gas',{recursive:true});fs.writeFileSync(d+'/.clasp.json',JSON.stringify({scriptId:cfg.scriptId,rootDir:'gas'}));
 cli(d,'pull',...(v?['--versionNumber',String(v)]:[]));return d
}
function inspect(d){
 for(const f of fs.readdirSync(d+'/gas')){
 const s=fs.readFileSync(d+'/gas/'+f,'utf8');
 if(/1a9b236|会則について|buildRegisteredBody|buildTourCompletionEmail_|計算書のご送付/.test(s)){
 note([f,s.split(old).length-1,s.split(url).length-1,...s.split('\n').filter(l=>/1a9b236|会則について|buildRegisteredBody|buildTourCompletionEmail_|計算書のご送付/.test(l)).map(l=>l.slice(0,110))].join(' | '))
 }}}
const d=pull('head');
const current=()=>JSON.parse(cli(d,'list-deployments')).find(x=>x.deploymentId===id);
const dep=current();note('version '+JSON.stringify(Object.keys(dep))+' '+(dep.versionNumber||dep.deploymentConfig?.versionNumber));inspect(d);
