import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Preserve all live-only modules and edits. Apply only our hunks, failing closed on drift.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const base='410406868548308d7e9745cd9f45689aa296f967';
const deployed='81993fb927b368bae8c496b7616364b27d2c27a4';
const calculationDraftRelease='f29aa07a4c5c869fabc9e1d3af8926f7a93b0424';
const enrollmentFormRelease='8ab107d12a49f4579fe32b76a531e35a85d080af';
const enrollmentPdfRelease='370fa03ebcf291d552f9988b73f9175470823739';
const live=path.resolve(process.argv[2]||'.gas-live');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tfg-tour-overlay-'));
const files=['21_Service.gs.js','28_Availability.gs.js','29_Reservation.gs.js','40_ReservationMail.gs.js','46_TourQuestionnairePrint.js','46_1_TourQuestionnairePrintFast.js','60_StoreAwareAssignment.js'];
function occurrence(text,part){let n=0,pos=0;while((pos=text.indexOf(part,pos))>=0){n++;pos+=Math.max(1,part.length);}return n;}
function applyHunks(source,patch,label){
 const hunks=patch.split(/^@@[^\n]*\n/m).slice(1);
 for(const hunk of hunks){let before='',after='';for(const line of hunk.split('\n')){if(line.startsWith(' ')||line.startsWith('-'))before+=line.slice(1)+'\n';if(line.startsWith(' ')||line.startsWith('+'))after+=line.slice(1)+'\n';}
  if(before===after)continue;
  const count=occurrence(source,before);
  if(count===1)source=source.replace(before,()=>after);
  else if(count===0&&occurrence(source,after)===1)continue;
  else throw Error('Live source drift or ambiguous patch: '+label+'; refusing to overwrite live code');
 }
 return source;
}
function patchBetween(original,desired,context=40){
 fs.writeFileSync(path.join(temp,'before'),original);fs.writeFileSync(path.join(temp,'after'),desired);
 const diff=spawnSync('git',['diff','--no-index','--no-color','--unified='+context,'--',path.join(temp,'before'),path.join(temp,'after')],{encoding:'utf8'});
 if(diff.status!==0&&diff.status!==1)throw Error(diff.stderr);
 return diff.stdout;
}

// Release diffs can leave a live-only edit in the plan line if the repository template did not change.
function syncEnrollmentMailCampaign(current, desired) {
 const builder = /^function buildTourCompletionEmail_\([^\n]*\) \{\n[\s\S]*?^\}$/m;
 const planPrefix = /(^  const planText = selection\.planInfo\.campaign\n    \? )([^\n]+)( \+ selection\.planInfo\.plan \+ "／初期費用0円"\n    : selection\.planInfo\.plan;$)/m;
 const planLine = /(^■ ご入会プラン\n)([^\n]+)$/m;
 const currentMail = current.match(builder)?.[0];
 const desiredMail = desired.match(builder)?.[0];
 const currentLine = currentMail?.match(planLine)?.[2];
 const desiredLine = desiredMail?.match(planLine)?.[2];
 const desiredPrefix = desiredMail?.match(planPrefix)?.[2];
 const inlinedPlan = /^[^${}\n]+／\$\{selection\.planInfo\.plan\}／初期費用0円$/;
 if (!currentMail?.match(planPrefix) || !desiredPrefix || !desiredLine ||
     (currentLine !== desiredLine && !inlinedPlan.test(currentLine ?? ''))) {
  throw Error('Live source drift or ambiguous patch: 96_TourEnrollmentCompletion.js (campaign mail plan)');
 }
 const repaired = currentMail
  .replace(planPrefix, (_match, before, _prefix, after) => before + desiredPrefix + after)
  .replace(planLine, (_match, heading) => heading + desiredLine);
 return current.replace(builder, () => repaired);
}

try{
 const pending=[];
 for(const file of files){const target=path.join(live,file);if(!fs.existsSync(target))throw Error('Required live file missing: '+file);
  const original=execFileSync('git',['show',base+':gas/'+file],{cwd:root,encoding:'utf8'});
  const prior=execFileSync('git',['show',deployed+':gas/'+file],{cwd:root,encoding:'utf8'});
  const desired=fs.readFileSync(path.join(root,'gas',file),'utf8');
  const source=fs.readFileSync(target,'utf8');
  const legacyPatch=patchBetween(original,prior),upgradePatch=patchBetween(prior,desired,8);
  let staged;
  try{staged=applyHunks(applyHunks(source,legacyPatch,file),upgradePatch,file);}
  catch(error){if(!upgradePatch)throw error;staged=applyHunks(source,upgradePatch,file);}
  pending.push([target,staged]);
 }
 const mainName='99_Main.js',mainPath=path.join(live,mainName);
 if(!fs.existsSync(mainPath))throw Error('Required live file missing: '+mainName);
 const currentMain=fs.readFileSync(mainPath,'utf8');
 const desiredMain=fs.readFileSync(path.join(root,'gas',mainName),'utf8');
 const patchMain=ref=>{
  const priorMain=execFileSync('git',['show',ref+':gas/'+mainName],{cwd:root,encoding:'utf8'});
  return applyHunks(currentMain,patchBetween(priorMain,desiredMain,5),mainName);
 };
 let stagedMain;
 try{stagedMain=patchMain(calculationDraftRelease);}
 catch{stagedMain=patchMain(deployed);}
 pending.push([mainPath,stagedMain]);
 const moduleName='94_TfgTourBooking.js',moduleSource=fs.readFileSync(path.join(root,'gas','94_TfgTourBooking.gs'),'utf8');
 const modulePath=path.join(live,moduleName);
 if(fs.existsSync(modulePath)&&fs.readFileSync(modulePath,'utf8')!==moduleSource)throw Error('94 module already exists with different content');
 const performanceName='95_TfgTourPerformance.js',performancePath=path.join(live,performanceName),performanceSource=fs.readFileSync(path.join(root,'gas','95_TfgTourPerformance.gs'),'utf8');
 let stagedPerformance=performanceSource;
 if(fs.existsSync(performancePath)){
  const currentPerformance=fs.readFileSync(performancePath,'utf8');
  if(currentPerformance!==performanceSource){
   const priorPerformance=execFileSync('git',['show','d78ccb6cb2495f5761186c0abe2d8513fac9ecf7:gas/95_TfgTourPerformance.gs'],{cwd:root,encoding:'utf8'});
   try{stagedPerformance=applyHunks(currentPerformance,patchBetween(priorPerformance,performanceSource,5),performanceName);}
   catch(_){throw Error('95 module already exists with different content');}
  }
 }
 // Prevent duplicate GAS global declarations from alternate source naming.
 for(const name of fs.readdirSync(live)){
  if(name!==moduleName&&/\.(js|gs)$/.test(name)&&fs.readFileSync(path.join(live,name),'utf8').includes('function validateTourGuests_('))throw Error('Duplicate TOUR module: '+name);
  if(name!=='60_StoreAwareAssignment.js'&&/\.(js|gs)$/.test(name)&&fs.readFileSync(path.join(live,name),'utf8').includes('function getTourFirstCandidateStart_('))throw Error('Duplicate assignment module: '+name);
  if(name!==performanceName&&/\.(js|gs)$/.test(name)&&fs.readFileSync(path.join(live,name),'utf8').includes('function beginTourBookingReadCache_('))throw Error('Duplicate TOUR performance module: '+name);
 }
 pending.push([modulePath,moduleSource]);
 pending.push([performancePath,stagedPerformance]);
 for(const [name,sourcePath] of [
  ['96_TourEnrollmentCompletion.js','gas/96_TourEnrollmentCompletion.gs'],
  ['96_CampaignCalculationRules.js','admin/campaign-calculation-rules.js']
 ]){
  const target=path.join(live,name),source=fs.readFileSync(path.join(root,sourcePath),'utf8');
  const current=fs.existsSync(target)?fs.readFileSync(target,'utf8'):null;
  if(current===null||current===source){pending.push([target,source]);continue;}
  if(name!=='96_TourEnrollmentCompletion.js')throw Error(name+' already exists with different content');
  const patchCompletion=ref=>{
   const prior=execFileSync('git',['show',ref+':'+sourcePath],{cwd:root,encoding:'utf8'});
   return applyHunks(current,patchBetween(prior,source,5),name);
  };
  let staged, drift;
  for(const ref of [enrollmentPdfRelease,enrollmentFormRelease,calculationDraftRelease]){
   try{staged=patchCompletion(ref);break;}
   catch(error){drift=error;}
  }
  if(staged===undefined)throw drift;
  pending.push([target,syncEnrollmentMailCampaign(staged,source)]);
 }
 for(const [target,source] of pending)fs.writeFileSync(target,source);
 console.log(JSON.stringify({status:'patched',files:pending.map(([file])=>path.basename(file))}));
}finally{fs.rmSync(temp,{recursive:true,force:true});}
