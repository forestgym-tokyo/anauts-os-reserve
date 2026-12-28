import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const phase=process.argv[2]||'preflight';
const deploymentId='AKfycbyvpQRxRpMRfpaQHtBar77dViCqPl-hdFW-2yMdozhN8RHtwcrFiNEM9cvEbny4x9q0';
const permitted=new Set(['91_TfgSettlementApproval.js','91_TfgSettlementApproval.gs','91_TfgSettlementApproval.gs.js']);
const revision=String(spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout||'').trim();
let scratch,authFile,project,oldVersion,newVersion,backupVersion,updated=false;
function notice(message){console.log('::notice title=TFG settlement GAS release::'+message);if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+'\n\n');}
function fail(message){throw new Error(message);}
function cliError(text){
 if(/invalid_grant|expired or revoked/i.test(text))return 'Google refresh token rejected';
 if(/invalid_client|unauthorized_client/i.test(text))return 'Google OAuth client rejected';
 if(/permission|PERMISSION_DENIED|access_denied/i.test(text))return 'Google account lacks the required operation permission';
 if(/SERVICE_DISABLED|has not enabled|has not been used/i.test(text))return 'Required Google API is disabled';
 if(/live source drift|ambiguous patch/i.test(text))return 'Live source differs from the reviewed patch';
 if(/quota|too many.*versions|(?:max|maximum|limit)[^\n]{0,100}versions|versions[^\n]{0,100}(?:limit|maximum)|RESOURCE_EXHAUSTED/i.test(text))return 'Google version or request quota exceeded';
 return 'operation failed; no credential details logged';
}
function clasp(args,projectFile=project){
 const result=spawnSync('npx',['--yes','@google/clasp@3.4.1','--json','--auth',authFile,'--project',projectFile,...args],{cwd:path.dirname(projectFile),encoding:'utf8',maxBuffer:32*1024*1024,timeout:180000});
 if(result.status!==0)fail(args[0]+': '+cliError(String(result.stdout||'')+'\n'+String(result.stderr||'')));
 return String(result.stdout||'').trim();
}
function json(text,label){try{return JSON.parse(text);}catch{fail('Invalid structured response for '+label);}}
function projectFile(folder,scriptId){fs.mkdirSync(path.join(folder,'gas'),{recursive:true,mode:0o700});const file=path.join(folder,'.clasp.json');fs.writeFileSync(file,JSON.stringify({scriptId,rootDir:'gas'}),{mode:0o600});return file;}
function hashes(folder){const output={};function visit(directory,prefix=''){for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const relative=path.posix.join(prefix,entry.name),file=path.join(directory,entry.name);if(entry.isDirectory())visit(file,relative);else if(entry.isFile())output[relative]=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');else fail('Unexpected non-regular source file');}}visit(folder);return output;}
function equal(a,b){return JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());}
function currentDeployment(){const entries=json(clasp(['list-deployments']),'deployments');if(!Array.isArray(entries))fail('Unexpected deployment list');const current=entries.find(item=>item.deploymentId===deploymentId);if(!current||!Number.isInteger(current.versionNumber)||current.versionNumber<1)fail('Expected existing versioned settlement deployment was not found');return current;}
async function verifyServices(){
 for(let attempt=0;attempt<4;attempt++){
  const url=new URL('https://script.google.com/macros/s/'+deploymentId+'/exec');url.searchParams.set('action','getServices');url.searchParams.set('_',String(Date.now()));
  try{const response=await fetch(url,{signal:AbortSignal.timeout(60000),redirect:'follow'});const body=await response.json();if(response.ok&&body.ok&&Array.isArray(body.data)&&body.data.length>0)return;}catch{}
  if(attempt<3)await new Promise(resolve=>setTimeout(resolve,3000));
 }
 fail('Published API service health check failed verification');
}
try{
 if(!['preflight','deploy'].includes(phase))fail('Phase must be preflight or deploy');
 let config;try{config=JSON.parse(process.env.CLASP_JSON||'');JSON.parse(process.env.CLASPRC_JSON||'');}catch{fail('Existing clasp credential configuration is missing or malformed');}
 if(typeof config.scriptId!=='string'||!config.scriptId)fail('Existing clasp project identifier is missing');
 scratch=fs.mkdtempSync(path.join(os.tmpdir(),'tfg-settlement-release-'));authFile=path.join(scratch,'.clasprc.json');fs.writeFileSync(authFile,process.env.CLASPRC_JSON,{mode:0o600});
 const baseline=path.join(scratch,'baseline'),stage=path.join(scratch,'stage');project=projectFile(baseline,config.scriptId);
 const current=currentDeployment();oldVersion=current.versionNumber;notice('phase='+phase+'; target_verified=true; previous_version='+oldVersion+'; revision='+revision);
 clasp(['pull']);const baselineSource=path.join(baseline,'gas'),before=hashes(baselineSource);
 project=projectFile(stage,config.scriptId);const stageSource=path.join(stage,'gas');fs.cpSync(baselineSource,stageSource,{recursive:true});
 const targets=fs.readdirSync(stageSource).filter(f=>permitted.has(f));
 if(targets.length!==1)fail("Settlement file mismatch");
 const target=path.join(stageSource,targets[0]);
 const live=fs.readFileSync(target,'utf8');
 const block=s=>s.slice(s.indexOf("function getTfgSettlement_(body)"),s.indexOf("function tfgSettlementMailEscHtml_"));
 const old=block("function getTfgSettlement_(body){\n  try{\n    const row=findTfgSettlementByToken_(body&&body.token);\n    if(!row)throw new Error(\"この承認URLは無効です。\");\n    if(row.status===\"SUPERSEDED\")throw new Error(\"この承認URLは再発行により無効になりました。最新の精算書をご確認ください。\");\n    if([\"APPROVED\",\"DEFERRED\"].indexOf(row.status)<0 && tfgSettlementParseJst_(row.expiresAt).getTime()<Date.now())throw new Error(\"精算条件が更新されたため、この承認URLは無効になりました。最新の精算書をご確認ください。\");\n    const campaignProgress=tfgSettlementCampaignProgress_(row.items,row.withdrawalDate);\n    return tfgSettlementJson_({ok:true,data:{settlementId:row.id,memberName:row.memberName,withdrawalDate:row.withdrawalDate,items:row.items,total:row.total,status:row.status,approvedAt:row.approvedAt,deferredAt:row.deferredAt,paymentMethod:row.paymentMethod,paymentNote:row.paymentNote,campaignProgress:campaignProgress,bank:row.paymentMethod===\"BANK_TRANSFER\"?{bankName:TFG_SETTLEMENT_CONFIG.BANK_NAME,branch:TFG_SETTLEMENT_CONFIG.BANK_BRANCH,accountType:TFG_SETTLEMENT_CONFIG.BANK_ACCOUNT_TYPE,accountNo:TFG_SETTLEMENT_CONFIG.BANK_ACCOUNT_NO,accountName:TFG_SETTLEMENT_CONFIG.BANK_ACCOUNT_NAME}:null}});\n  }catch(e){return tfgSettlementJson_({ok:false,code:\"GET_ERROR\",message:e.message||\"精算内容を取得できませんでした。\"});}\n}\n\nfunction tfgSettlementMailEscHtml_");
 const next=block(fs.readFileSync(path.join(root,"gas/91_TfgSettlementApproval.gs"),"utf8"));
 if(!next.includes("viewDisplayed")||live.split(old).length!==2)fail("Unexpected live settlement implementation");
 fs.writeFileSync(target,live.replace(old,()=>next));
 const after=hashes(stageSource),changes=Object.keys(after).filter(file=>before[file]!==after[file]);
 if(Object.keys(before).some(file=>!Object.hasOwn(after,file)))fail('Staging removed an existing GAS file');
 if(changes.some(file=>!permitted.has(file)))fail('Staging changed a file outside the settlement release scope');
 if(before['appsscript.json']!==after['appsscript.json'])fail('Staging changed the existing manifest');
 const scripts=fs.readdirSync(stageSource).filter(file=>/\.(js|gs)$/.test(file)).sort().map(file=>fs.readFileSync(path.join(stageSource,file),'utf8'));
 try{new vm.Script(scripts.join('\n;\n'));}catch{fail('Combined staged GAS source has a syntax or declaration conflict');}
 notice('preflight_passed=true; retained_files='+Object.keys(before).length+'; changed_files='+changes.join(','));

 const publishedProject=projectFile(path.join(scratch,'published-snapshot'),config.scriptId);
 clasp(['pull','--versionNumber',String(oldVersion)],publishedProject);
 const publishedMatchesLive=equal(before,hashes(path.join(scratch,'published-snapshot/gas')));
 notice('published_snapshot_matches_live='+publishedMatchesLive+'; published_version='+oldVersion);
 if(!publishedMatchesLive)fail('Unpublished edits found');
 if(phase==='deploy'){
  // Re-read before writing to avoid overwriting source changed since this run began.
  const recheck=projectFile(path.join(scratch,'recheck'),config.scriptId);clasp(['pull'],recheck);
  if(!equal(before,hashes(path.join(scratch,'recheck/gas'))))fail('Live source changed during preflight; nothing pushed');
  if(currentDeployment().versionNumber!==oldVersion)fail('Existing deployment changed during preflight; nothing pushed');
  if(publishedMatchesLive){
   backupVersion=oldVersion;
   notice('native_backup_reused=true; verified_identical_published_version='+oldVersion);
  }else{
   const backup=json(clasp(['create-version','Before TFG settlement release '+revision.slice(0,7)]),'backup version');backupVersion=backup.versionNumber;if(!Number.isInteger(backupVersion))fail('Native source backup could not be confirmed');
  }
  notice('native_backup_version='+backupVersion+'; rollback_version='+oldVersion);
  clasp(['push','--force']);notice('source_push_completed=true');
  const deployed=json(clasp(['update-deployment',deploymentId,'-d','TFG settlement: view notification '+revision.slice(0,7)]),'deployment');
  if(deployed.deploymentId!==deploymentId||!Number.isInteger(deployed.versionNumber))fail('Deployment update could not be confirmed');
  newVersion=deployed.versionNumber;updated=true;notice('deployment_updated=true; deployed_version='+newVersion+'; rollback_version='+oldVersion);
  await verifyServices();notice('published_service_check_passed=true; deployed_version='+newVersion);
 }
}catch(error){
 console.error('::error title=TFG settlement GAS release::'+String(error.message));
 if(updated&&project&&oldVersion){try{clasp(['update-deployment',deploymentId,'--versionNumber',String(oldVersion),'-d','Rollback after TFG settlement verification failure']);notice('rollback_completed=true; restored_version='+oldVersion);}catch{console.error('::error title=TFG settlement GAS rollback::Automatic rollback could not be confirmed');}}
 process.exitCode=1;
}finally{if(scratch)fs.rmSync(scratch,{recursive:true,force:true});}
