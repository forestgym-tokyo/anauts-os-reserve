import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {addTfgMemberNumberLibrary,prepareTfgNumberLockRelease} from './tfg-membership-lock-release.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const phase=process.argv[2]||'preflight';
const deploymentId='AKfycbyvpQRxRpMRfpaQHtBar77dViCqPl-hdFW-2yMdozhN8RHtwcrFiNEM9cvEbny4x9q0';
const permitted=new Set(['21_Service.gs.js','28_Availability.gs.js','29_Reservation.gs.js','40_ReservationMail.gs.js','46_TourQuestionnairePrint.js','46_1_TourQuestionnairePrintFast.js','60_StoreAwareAssignment.js','94_TfgTourBooking.js','95_TfgTourPerformance.js','96_TourEnrollmentCompletion.js','96_CampaignCalculationRules.js','99_Main.js']);
const revision=String(spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout||'').trim();
let scratch,authFile,project,oldVersion,newVersion,backupVersion,baselineProject,webRollout,stagedAdmin,wroteAdmin=false;
function notice(message){console.log('::notice title=TFG GAS release::'+message);if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,message+'\n\n');}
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
function inspectCampaignMail(folder, label) {
 const files = fs.readdirSync(folder).filter(name => /\.(js|gs)$/.test(name))
   .map(name => ({name, source: fs.readFileSync(path.join(folder, name), 'utf8')}));
 const functions = ['buildTourCompletionEmail_', 'createTourEnrollmentCalculationDraft', 'writeTourCompletionPdf_'];
 const locations = Object.fromEntries(functions.map(name => [name, files.filter(file =>
   new RegExp('^function\\s+' + name + '\\s*\\(', 'm').test(file.source)).map(file => file.name)]));
 const completion = files.find(file => file.name === '96_TourEnrollmentCompletion.js');
 const rules = files.find(file => file.name === '96_CampaignCalculationRules.js');
 const reference = fs.readFileSync(path.join(root, 'gas/96_TourEnrollmentCompletion.gs'), 'utf8');
 const declaration = text => text.split('\nfunction buildTourCompletionEmail_(')[1]?.split('\nfunction ')[0] || '';
 const mail = completion && declaration(completion.source);
 const plan = mail?.split('return `')[0] || '';
 const template = mail?.slice(plan.length) || '';
 const namedNovember = '秋の超得プラスキャンペーン';
 const namedDecember = '2026年末感謝プラスキャンペーン';
 notice(JSON.stringify({
  label, locations,
  mail_matches_repository: !!mail && mail.trim() === declaration(reference).trim(),
  pdf_passes_selection_title: completion?.source.includes('selection.fields, selection.title, selection.result'),
  mail_plan_reads_selection_title: plan.includes('selection.title'),
  mail_plan_has_november_literal: plan.includes(namedNovember),
  mail_template_has_november_literal: template.includes(namedNovember),
  mail_template_uses_plan_text: template.includes('${planText}'),
  candidate_november_definitions: files.filter(file => file.source.includes(namedNovember)).map(file => file.name)
 }));
 if (!completion || !rules || locations.buildTourCompletionEmail_.length !== 1) return;
 let evaluation;
 try {
  const context = vm.createContext({}, {codeGeneration: {strings: false, wasm: false}});
  evaluation = new vm.Script(rules.source + '\n;\n' + completion.source + '\n;\n' +
   `["2026-11", "2026-12"].map(key => {
     const title = globalThis.CampaignCalculationRules.campaignPeriod(key).title;
     const planInfo = {campaign: true, plan: "REGULAR"};
     const fields = {benefit: "パーソナル無料", start: key === "2026-12" ? key + "-31" : key + "-30"};
     const mail = buildTourCompletionEmail_("Test", "TEST", {title, planInfo, fields});
     const description = mail.match(/■ ご入会プラン\\r?\\n([^\\r\\n]+)/)?.[1];
     return {key, shared_title: title === ${JSON.stringify(namedNovember)} ? "November" :
       title === ${JSON.stringify(namedDecember)} ? "December" : "other",
       email_title: description?.startsWith(${JSON.stringify(namedNovember)}) ? "November" :
       description?.startsWith(${JSON.stringify(namedDecember)}) ? "December" : "other"};
   })`
  ).runInContext(context, {timeout: 1000});
 } catch (_) { evaluation = 'Unable to evaluate with synthetic data'; }
 notice(JSON.stringify({label, evaluation}));
}
function verifyPublishedDecemberEnrollment(publishedFolder) {
 const tree = path.join(scratch, 'published-enrollment');
 const files = fs.readdirSync(publishedFolder).filter(name => /\.js$/.test(name));
 const planModules = files.filter(name => /^70_/.test(name) &&
   fs.readFileSync(path.join(publishedFolder, name), 'utf8').includes('function getTourJoinPlanInfo_('));
 if (planModules.length !== 1) fail('Could not isolate the published enrollment plan module');
 for (const [name, file] of [
  ['96_CampaignCalculationRules.js', 'admin/campaign-calculation-rules.js'],
  ['46_TourQuestionnairePrint.js', 'gas/46_TourQuestionnairePrint.js'],
  [planModules[0], 'gas/70_TourSameDayEnrollment.gs'],
  ['96_TourEnrollmentCompletion.js', 'gas/96_TourEnrollmentCompletion.gs']
 ]) {
  const target = path.join(tree, file);
  fs.mkdirSync(path.dirname(target), {recursive: true, mode: 0o700});
  fs.copyFileSync(path.join(publishedFolder, name), target);
 }
 const tests = fs.readFileSync(path.join(root, 'tests/tour-calculation-draft.test.js'), 'utf8');
 const fixture = tests.slice(0, tests.indexOf('\ntest('));
 if (!fixture.includes('function fixture(')) fail('Enrollment test fixture is unavailable');
 const testPath = path.join(tree, 'tests/december.cjs');
 fs.mkdirSync(path.dirname(testPath), {recursive: true, mode: 0o700});
 fs.writeFileSync(testPath, fixture + `
test("published December 31 enrollment creates the same campaign name in its draft and PDF", () => {
 const {reservation, drafts, layout, request, create} = fixture("2026-12-03");
 const body = {...request({payment: "card", start: "2026-12-31", plan: "キャンペーンレギュラー"}),
  enrollment_type: "SELF", guest_index: 1,
  customer_name: reservation.customer_name, customer_email: reservation.customer_email,
  customer_phone: "00000000000"};
 assert.equal(body.first_month_fee, 159);
 assert.equal(create(body, true).status, "draft");
 const title = "2026年末感謝プラスキャンペーン";
 assert.ok(drafts[0].body.includes("■ ご入会プラン\\n" + title + "／REGULAR／初期費用0円"));
 assert.equal(layout["B1:G38"].setValues[0][7][0], title);
});
`);
 const result = spawnSync(process.execPath, ['--test', testPath], {
  cwd: tree, encoding: 'utf8', timeout: 10000, env: {PATH: process.env.PATH}
 });
 if (result.status !== 0) {
  const diagnostics = String(result.stdout || '').split('\n').find(line => /^#\s+(?:error:|name:)/.test(line));
  fail('Published December enrollment test failed' + (diagnostics && !/[\[\]@]/.test(diagnostics)
   ? ' at the synthetic fixture' : ''));
 }
 notice('published_dec31_enrollment_test=pass; verified_campaign_in=Gmail_draft,calculation_PDF');
}
function currentDeployment(){const entries=json(clasp(['list-deployments']),'deployments');if(!Array.isArray(entries))fail('Unexpected deployment list');const current=entries.find(item=>item.deploymentId===deploymentId);if(!current||!Number.isInteger(current.versionNumber)||current.versionNumber<1)fail('Expected existing versioned TOUR deployment was not found');return current;}
async function verifyServices(){
 for(let attempt=0;attempt<4;attempt++){
  const url=new URL('https://script.google.com/macros/s/'+deploymentId+'/exec');url.searchParams.set('action','getServices');url.searchParams.set('_',String(Date.now()));
  try{const response=await fetch(url,{signal:AbortSignal.timeout(60000),redirect:'follow'});const body=await response.json();const tour=Array.isArray(body.data)&&body.data.find(row=>row.service_code==='TOUR');if(response.ok&&body.ok&&tour&&Number(tour.booking_min_hours)===1&&Number(tour.duration)===60&&Number(tour.slot_interval_minutes)===30)return;}catch{}
  if(attempt<3)await new Promise(resolve=>setTimeout(resolve,3000));
 }
 fail('Published TOUR service configuration failed verification');
}
async function verifyDraftRoutes(){
 const base='https://script.google.com/macros/s/'+deploymentId+'/exec';
 const draftActions=['createTourEnrollmentCalculationDraft','createTourEnrollmentDraftFromForm'];
 const verifyDeadline=Date.now()+150000;
 do{
  const tests=[
   [base+'?action=getTourEnrollmentCalculation&_='+Date.now(),{}],
   ...draftActions.map(action=>[base+'?_='+Date.now(),{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action})}])
  ];
  try{
   const results=await Promise.all(tests.map(async ([url,init])=>{
    const response=await fetch(url,{...init,signal:AbortSignal.timeout(15000)});
    const data=await response.json();
    return response.ok&&data.ok===false&&data.message==='ログインが必要です。';
   }));
   if(results.every(Boolean))return;
  }catch{}
  if(Date.now()<verifyDeadline)await new Promise(resolve=>setTimeout(resolve,5000));
 }while(Date.now()<verifyDeadline);
 fail('Enrollment draft routes did not enforce existing staff authentication');
}
try{
 if(!['preflight','deploy'].includes(phase))fail('Phase must be preflight or deploy');
 let config;try{config=JSON.parse(process.env.CLASP_JSON||'');JSON.parse(process.env.CLASPRC_JSON||'');}catch{fail('Existing clasp credential configuration is missing or malformed');}
 if(typeof config.scriptId!=='string'||!config.scriptId)fail('Existing clasp project identifier is missing');
 scratch=fs.mkdtempSync(path.join(os.tmpdir(),'tfg-tour-release-'));authFile=path.join(scratch,'.clasprc.json');fs.writeFileSync(authFile,process.env.CLASPRC_JSON,{mode:0o600});
 const baseline=path.join(scratch,'baseline'),stage=path.join(scratch,'stage');project=baselineProject=projectFile(baseline,config.scriptId);
 const current=currentDeployment();oldVersion=current.versionNumber;notice('phase='+phase+'; target_verified=true; previous_version='+oldVersion+'; revision='+revision);
 clasp(['pull']);const baselineSource=path.join(baseline,'gas'),before=hashes(baselineSource);
 if (phase !== 'preflight') fail('Campaign audit is read-only');
 inspectCampaignMail(baselineSource, 'editor_head');
 const active = projectFile(path.join(scratch, 'active'), config.scriptId);
 clasp(['pull', '--versionNumber', String(oldVersion)], active);
 const activeSource = path.join(path.dirname(active), 'gas');
 inspectCampaignMail(activeSource, 'published_version_' + oldVersion);
 notice('head_matches_publication=' + equal(before, hashes(activeSource)));
 verifyPublishedDecemberEnrollment(activeSource);
 const inventory = json(clasp(['list-versions']), 'version inventory');
 const versions = Array.isArray(inventory) ? inventory : inventory.versions;
 if (!Array.isArray(versions)) fail('Unexpected version inventory');
 notice('version_count=' + versions.length);
 const deployments = json(clasp(['list-deployments']), 'protected deployments');
 const inUse = new Set(deployments.map(item => item.versionNumber));
 const available = new Set(versions.map(item => item.versionNumber));
 for (const [candidate, retained] of [[199, 198], [197, 196], [195, 194]]) {
  if (!available.has(candidate) || !available.has(retained) || inUse.has(candidate)) continue;
  const snapshots = [candidate, retained].map(number => {
   const file = projectFile(path.join(scratch, 'version-' + number), config.scriptId);
   clasp(['pull', '--versionNumber', String(number)], file);
   return hashes(path.join(path.dirname(file), 'gas'));
  });
  if (equal(...snapshots)) notice('unused_duplicate_version=' + candidate + '; retained_identical_version=' + retained);
 }
 notice('Campaign diagnosis complete. Production source and deployments were read only.');
} catch (error) {
 console.error('::error title=TFG campaign audit::' + error.message);
 process.exitCode = 1;
} finally {
 if (scratch) fs.rmSync(scratch, {recursive: true, force: true});
}
