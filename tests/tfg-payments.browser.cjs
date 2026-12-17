// Local, offline dialog checks. Only synthetic records and an in-memory sheet.
const {chromium}=require('playwright');
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {draftBook,sheet}=require('./tfg-draft-sheets.cjs');
const ctx={};
for(const f of ['97_StripeRecurring','98_TfgRates','TfgBilling','TfgMigration','TfgCutover','TfgCoverage','TfgDrafts','TfgTransfers','TfgConsole'])vm.runInNewContext(fs.readFileSync('gas/'+f+'.gs','utf8'),ctx);
let rows=[['member','email','JPY','first_date','command','status','state','error','product']];
const p={getProperty:k=>({ANAUTS_STRIPE_MODE:'test',ANAUTS_STRIPE_TEST_EMAIL:'sample@example.org',ANAUTS_RETURN_URL:'https://example.org/'})[k]||''};
const master=[['memberNo','email','status','支払方法','name'],['000001','sample@example.org','ACT','カード','試験会員']];
ctx.tfgRateContext_=()=>({today:'2026-12-28',p,user:'test@example.org'});
ctx.Utilities={base64EncodeWebSafe:v=>v.toString('base64url'),DigestAlgorithm:{},computeDigest:(_,s)=>crypto.createHash('sha256').update(s).digest(),getUuid:()=>'test'};
ctx.LockService={getScriptLock:()=>({waitLock(){},releaseLock(){}})};
const book=data=>({getSheetByName:n=>n==='TFG_MigrationDrafts'?null:n==='withdrawal_requests'?{getLastRow:()=>1}:({getDataRange:()=>({getDisplayValues:()=>data,getValues:()=>data}),appendRow:r=>data.push(r),
  getRange:(row,col)=>({getValues:()=>[data[row-1]],setValue:v=>data[row-1][col-1]=v})})});
ctx.SpreadsheetApp={openById:()=>book(master),getActiveSpreadsheet:()=>book(rows),flush(){}};
(async()=>{
const b=await chromium.launch({executablePath:process.env.CHROME_BIN || (fs.existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),args:['--lang=ja-JP'],env:{...process.env,LANG:'ja_JP.UTF-8',LANGUAGE:'ja_JP:ja'}});
try{
const page=await b.newPage({viewport:{width:850,height:700},deviceScaleFactor:1.5,locale:'ja-JP'});
page.setDefaultTimeout(5000);
await page.context().setOffline(true);
const errors=[];
page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
await page.exposeFunction('callGas',(name,data)=>{
 if(name==='tfgPandaPreview'||name.startsWith('tfgMigration')||(data&&name.startsWith('tfgTransfer')))assert.doesNotMatch(JSON.stringify(data),/private|会員番号/);
 return ctx[name](data);
});
async function load(html){
 await page.goto('about:blank');
 await page.evaluate(()=>{
 window.google={script:{get run(){let ok,fail;return {
  withSuccessHandler(f){ok=f;return this},withFailureHandler(f){fail=f;return this},
  tfgSchedulePreview(data){callGas('tfgSchedulePreview',data).then(ok,fail)},
  tfgScheduleSave(data){callGas('tfgScheduleSave',data).then(ok,fail)},
  tfgMigrationDraftPreview(data){callGas('tfgMigrationDraftPreview',data).then(ok,fail)},
  tfgMigrationDraftSave(data){callGas('tfgMigrationDraftSave',data).then(ok,fail)},
  tfgMigrationDraftRenew(data){callGas('tfgMigrationDraftRenew',data).then(ok,fail)},
  tfgTransferList(){callGas('tfgTransferList').then(ok,fail)},
  tfgTransferPreview(data){callGas('tfgTransferPreview',data).then(ok,fail)},
  tfgTransferSave(data){callGas('tfgTransferSave',data).then(ok,fail)},
  tfgPandaPreview(data){callGas('tfgPandaPreview',data).then(ok,fail)},
  tfgMigrationPreview(data){callGas('tfgMigrationPreview',data).then(ok,fail)},
  tfgRatePreview(data){callGas('tfgRatePreview',data).then(ok,fail)},
  tfgRateRead(){callGas('tfgRateRead').then(ok,fail)}
 }}}};
 });
 await page.setContent(fs.readFileSync('gas/'+html+'.html','utf8'));
}
await load('TfgSchedule');
assert.equal(await page.inputValue('#action'),'simulate');
await page.fill('#created','2026-12-28');await page.fill('#start','2026-12-29');
await page.click('#add');await page.fill('#periods input','2027-03');await page.selectOption('#periods select','3');
await page.fill('#last','2028-01');await page.click('button[type=submit]');await page.waitForSelector('tbody tr');
assert.match(await page.innerText('#msg'),/40,944/);assert.match(await page.innerText('#msg'),/51,629/);
assert.equal(await page.isVisible('#save'),false);
console.log('anonymous simulation and settlement OK');
assert.equal(await page.isVisible('#email'),false);
assert.equal(await page.locator('#member').count(),0);
await page.selectOption('#action','enroll');
for(const [key,v] of Object.entries({email:'sample@example.org',created:'2026-12-28',start:'2026-12-29'}))await page.fill('#'+key,v);
await page.click('#add');await page.fill('#periods input','2027-03');await page.selectOption('#periods select','3');
await page.fill('#last','2028-01');await page.click('button[type=submit]');
await page.waitForSelector('tbody tr');
assert.match(await page.innerText('tbody'),/5,429/);
assert.match(await page.innerText('tbody'),/1,650/);
assert.match(await page.innerText('#msg'),/早期退会/);
await page.check('#confirm');await page.click('#save');await page.waitForFunction(()=>document.querySelector('#msg').textContent.includes('次回処理'));
assert.equal(rows.length,2);rows[1][5]='active';
await page.selectOption('#action','amend');await page.fill('#email','SAMPLE@example.org');await page.click('#load');
await page.waitForSelector('tbody tr');assert.equal(await page.inputValue('#last'),'2028-01');
assert.match(await page.innerText('#msg'),/sample@example.org/);
await page.fill('#email','another@example.org');
assert.equal(await page.isVisible('#edit'),false);
assert.equal(await page.isVisible('#result'),false);
assert.equal(await page.isVisible('#save'),false);
await page.fill('#email','sample@example.org');await page.click('#load');
await page.waitForSelector('#edit:visible');
await page.fill('#last','');await page.click('button[type=submit]');
await page.waitForSelector('footer:visible');assert.match(await page.innerText('tbody'),/5,940/);
await page.check('#confirm');await page.click('#save');
await page.waitForFunction(()=>document.querySelector('#msg').textContent.includes('更新しました'));
assert.equal(JSON.parse(rows[1][6]).schedule.lastMonth,'');
console.log('schedule enroll, read, revise, save OK');
await page.setViewportSize({width:940,height:720});await load('TfgMigration');
const upload=async (id,raw)=>page.setInputFiles('#'+id+' input[type=file]',{name:id+'.csv',mimeType:'text/csv',buffer:Buffer.from(raw)});
const item='レギュラー会員';
await upload('members','契約番号,商品,名前,開始日,終了日,次回決済日,メールアドレス,住所\n100,'+item+' - クレジット決済,試験会員,2026-09-01,,2026-12-27,sample@example.org,private\n101,プライベートロッカー - クレジット決済,試験会員,2026-09-01,,2026-12-27,sample@example.org,private');
await upload('previous','契約番号,商品,名前,開始日,終了日,次回決済日,メールアドレス,住所\n100,'+item+' - クレジット決済,試験会員,2026-09-01,,2027-01-27,sample@example.org,private\n101,プライベートロッカー - クレジット決済,試験会員,2026-09-01,,2026-12-27,sample@example.org,private');
await upload('history','請求番号,会員番号,会員,契約番号,商品,支払い方法,金額,決済予定日,決済実行日,結果,返金日\n12,1111,試験会員,100,'+item+',クレジットカード,4950,2026-11-27,2026-11-27,成功,\n13,1111,試験会員,101,プライベートロッカー,クレジットカード,1100,2026-11-27,2026-11-27,成功,');
await page.fill('#asof','2026-12-17');await page.click('button');await page.waitForSelector('tbody td');
await page.selectOption('#filter','');
assert.equal(await page.locator('tbody tr').count(),2);
assert.match(await page.innerText('#summary'),/移行候補 1 契約（1 名）/);
assert.match(await page.innerText('#summary'),/前回との差分 1 件/);
assert.match(await page.innerText('#summary'),/保留 1 契約/);
assert.match(await page.innerText('tbody'),/sample@example.org/);
await page.fill('#search','SAMPLE@EXAMPLE');assert.equal(await page.locator('tbody tr').count(),2);
await page.fill('#search','no-such-email@');assert.equal(await page.locator('tbody tr').count(),0);
await page.fill('#search','');
await page.selectOption('#view','diff');
assert.equal(await page.locator('tbody tr').count(),1);assert.match(await page.innerText('tbody'),/2027-01-27/);
assert.match(await page.innerText('tbody'),/2026-12-27/);
assert.doesNotMatch(await page.innerText('tbody'),/試験会員|sample@/);
await page.selectOption('#view','rows');
await page.fill('#search','ロッカー');assert.equal(await page.locator('tbody tr').count(),1);
await page.setInputFiles('#previous input[type=file]',[]);
await page.click('button');
await page.waitForSelector('tbody td');
assert.equal(await page.isVisible('#view'),false);
assert.doesNotMatch(await page.innerText('#summary'),/前回との差分/);
await page.selectOption('#format','legacy');assert.equal(await page.locator('input[type=text]').count(),7);
await upload('members','会員番号,メールアドレス,支払方法,住所\n100,SAMPLE@example.org,カード,private');
await upload('history','メールアドレス,決済ID,決済日,金額,決済結果\nsample@example.org,121,2026-11-27,4950,成功');
await page.click('button');await page.waitForSelector('tbody td');
assert.match(await page.innerText('tbody'),/sample@example.org/);
assert.match(await page.innerText('tbody'),/Stripe台帳に登録あり/);
console.log('native CSV upload, email filters, formatted CSV and data minimization OK');
await page.selectOption('#format','panda');
master[0].push('スタート日','初月日割り会費','クレカ登録状況','未払金');
master[1].push('','','','FALSE');
master.push(['','review@example.org','ACT','カード','照合会員','2026-09-03','3800','','FALSE'],
  ['','review@example.org','ACT','カード','照合会員','2026-09-04','3610','登録済','FALSE']);
const unchanged=JSON.stringify({master,rows});
await upload('members','契約番号,商品,名前,開始日,終了日,次回決済日,メールアドレス\n'+
 '300,レギュラー会員 - クレジット決済,照合会員,2026-09-04,,2026-12-27,review@example.org\n'+
 '301,初月日割会費 - クレジット決済（単発決済）,照合会員,2026-09-04,,,review@example.org\n'+
 '401,レギュラー会員 - 口座振替,口座会員,2025-08-03,,2026-10-27,bank@example.org\n'+
 '402,レギュラー会員 - 口座振替,口座会員,2026-11-04,,2026-12-27,bank@example.org');
await upload('history','請求番号,会員,契約番号,商品,支払い方法,金額,決済予定日,決済実行日,結果,返金日\n'+
 '90,照合会員,300,レギュラー会員,クレジットカード,4950,2026-11-27,2026-11-27,成功,\n'+
 '91,照合会員,301,初月日割会費,クレジットカード,3610,2026-09-05,2026-09-05,成功,\n'+
 '92,口座会員,401,レギュラー会員,口座振替,5940,2026-10-27,2026-10-27,失敗,');
await page.click('form button');await page.waitForSelector('#options input');
assert.match(await page.innerText('#options'),/4行目.*3,610円/);
assert.match(await page.innerText('#options'),/比較対象 3行目/);
assert.match(await page.innerText('#summary'),/保留 1 契約/);
assert.equal(await page.isChecked('#options input'),false);
assert.equal(await page.isDisabled('#apply'),true);
await page.selectOption('#filter','overlap');
assert.equal(await page.locator('tbody tr').count(),3);
assert.match(await page.innerText('tbody'),/失敗履歴 1件/);
await page.check('#options input');await page.click('#apply');
await page.waitForFunction(()=>document.querySelector('#summary').textContent.includes('移行照合に反映 1 件'));
assert.match(await page.innerText('#summary'),/移行候補 1 契約（1 名）/);
assert.match(await page.innerText('tbody'),/重複確認済/);
assert.equal(await page.isChecked('#options input'),true);
await page.uncheck('#options input');await page.click('#apply');
await page.waitForSelector('#options input');
assert.match(await page.innerText('#summary'),/保留 1 契約/);
assert.equal(JSON.stringify({master,rows}),unchanged);
await page.fill('#asof','2026-12-18');
assert.equal(await page.isVisible('#checks'),false);
console.log('duplicate review is reversible, preview-only, and separates bank contracts OK');
master.push(['','calm@example.org','ACT','カード','架空会員','2026-09-04','','登録済','FALSE'],
 ['','fee@example.org','ACT','カード','テスト会員','2026-12-18','1420','登録済','FALSE']);
await page.fill('#asof','2026-12-17');
await upload('members','契約番号,商品,名前,開始日,終了日,次回決済日,メールアドレス\n'+
 '701,レギュラー会員 - クレジット決済,架空会員,2026-06-01,,2026-12-27,calm@example.org\n'+
 '702,レギュラー会員 - クレジット決済,テスト会員,2026-12-08,,2026-12-27,fee@example.org\n'+
 '703,初月日割会費 - クレジット決済（単発決済）,テスト会員,2026-12-08,,,fee@example.org\n'+
 '704,プライベートロッカー - クレジット決済,架空会員,2026-11-01,,2026-12-27,calm@example.org\n'+
 '705,レギュラー会員 - クレジット決済,確認会員,2026-10-01,,2026-12-27,unmatched@example.org');
await upload('history','請求番号,会員,契約番号,商品,支払い方法,金額,決済予定日,決済実行日,結果,返金日\n'+
 ['09','10','11'].map((m,i)=>(i+1)+',架空会員,701,レギュラー会員,クレジットカード,4950,2026-'+m+'-27,2026-'+m+'-27,成功,\n').join('')+
 '4,テスト会員,703,初月日割会費,クレジットカード,2520,2026-12-09,2026-12-09,成功,\n'+
 '5,架空会員,704,プライベートロッカー,クレジットカード,1100,2026-11-27,2026-11-27,成功,');
await page.click('form button');await page.click('#openAudit');
assert.match(await page.innerText('#auditNote'),/4 契約.*休会届は未照合/);
assert.equal(await page.isDisabled('#draftOpen'),true);
assert.equal(await page.locator('#auditRows tr').count(),1);
assert.match(await page.innerText('#auditRows'),/初月金額差/);
await page.selectOption('#auditTier','');
assert.equal(await page.locator('#auditRows tr').count(),4);
await page.fill('#auditSearch','架空　会員');assert.equal(await page.locator('#auditRows tr').count(),2);
await page.fill('#auditSearch','CALM@');assert.equal(await page.locator('#auditRows tr').count(),2);
await page.selectOption('#auditTier','直近3回一致');
assert.equal(await page.locator('#auditRows tr').count(),1);
const [download]=await Promise.all([page.waitForEvent('download'),page.click('#auditExport')]);
const csv=fs.readFileSync(await download.path(),'utf8');
assert.equal(csv.charCodeAt(0),0xfeff);
assert.equal(csv.trim().split('\r\n').length,2);
assert.match(csv,/calm@example.org/);
assert.doesNotMatch(csv,/unmatched@|fee@|架空会員|START|TRANSFER/);
assert.match(await page.evaluate(()=>auditCsv([{...shown[0],email:'=formula'}],auditDate)),/"'=formula"/);
await page.fill('#auditSearch','missing@');
assert.equal(await page.isDisabled('#auditExport'),true);
await page.click('#backToList');assert.equal(await page.isVisible('#mainResults'),true);
await page.fill('#asof','2026-12-18');assert.equal(await page.isVisible('#openAudit'),false);
assert.equal(await page.locator('#auditRows tr').count(),0);
console.log('cutover review, grouped flags, filtered CSV, formula safety and reset OK');
const payment=draftBook(rows);
const oldApp=ctx.SpreadsheetApp,oldContext=ctx.tfgRateContext_;
const leaves=sheet([['氏名','メール','休会開始','休会月数','休会最終日','休会費']]);
const withdrawals=sheet([['メールアドレス','退会期日']]);
ctx.SpreadsheetApp={openById:id=>({getSheetByName:n=>id==='leave'?leaves:n==='master'?sheet(master):withdrawals}),
 getActiveSpreadsheet:()=>payment,flush(){}};
ctx.tfgRateContext_=()=>({today:'2026-12-18',user:'test@example.org',p:{getProperty:k=>({
 TFG_MEMBER_MASTER_ID:'master',TFG_SUSPENSION_BOOK_ID:'leave',ANAUTS_STRIPE_MODE:'test',ANAUTS_STRIPE_KEY:'sk_test_'+'offline',
 ANAUTS_STRIPE_TEST_EMAIL:'calm@example.org',ANAUTS_RETURN_URL:'https://example.org/'})[k]||''}});
const ledgerBefore=JSON.stringify(rows);
await page.click('form button');await page.click('#openAudit');
assert.equal(await page.isDisabled('#draftOpen'),true);
await page.click('#backToList');
master.push(['','rate@example.org','ACT','カード','更新会員','2025-12-12','','登録済','FALSE'],
 ['','next@example.org','ACT','カード','翌月会員','','','','FALSE'],
 ['','closed@example.org','ACT','カード','退会会員','','','','FALSE']);
const sourceContracts=await page.evaluate(()=>document.querySelector('#members input').files[0].text())+
 '\n707,レギュラー会員 - クレジット決済,更新会員,2025-12-12,,2026-12-27,rate@example.org'+
 '\n708,レギュラー会員 - 口座振替,翌月会員,2025-10-01,,2027-01-27,next@example.org';
const historyText=await page.evaluate(()=>document.querySelector('#history input').files[0].text());
await upload('members',sourceContracts);
await upload('history',historyText+['09','10','11'].map((m,i)=>'\n'+(61+i)+',更新会員,707,レギュラー会員,クレジットカード,4840,2026-'+m+'-27,2026-'+m+'-27,成功,').join(''));
const billHeader='請求番号,会員番号,会員,契約番号,商品,支払い方法,決済予定日,決済金額,状態,備考\n';
await upload('allContracts',sourceContracts+'\n706,レギュラー会員 - クレジット決済,退会会員,2026-01-01,2026-12-14,2026-12-27,closed@example.org');
await upload('currentBills',billHeader+
 '500,private,架空会員,701,レギュラー会員,クレジットカード,2026-12-27,4950,,private\n'+
 '501,private,テスト会員,702,レギュラー会員,クレジットカード,2026-12-27,4950,,private\n'+
 '502,private,架空会員,704,プライベートロッカー,クレジットカード,2026-12-27,1100,,private\n'+
 '503,private,退会会員,706,レギュラー会員,クレジットカード,2026-12-27,5940,,private\n'+
 '504,private,更新会員,707,レギュラー会員,クレジットカード,2026-12-27,5940,,private');
await upload('futureBills',billHeader+'505,private,翌月会員,708,レギュラー会員,口座振替,2027-01-27,5940,,private');
await page.click('form button');await page.click('#openCoverage');
assert.match(await page.innerText('#coverageSummary'),/カード 4 名.*口座振替 1 名.*追加確認のカード 1 名.*金額差 1 件/);
assert.match(await page.innerText('#coverageNote'),/全契約 8 件.*請求 6 明細/);
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
if(process.env.COVERAGE_SCREENSHOT)await page.screenshot({path:process.env.COVERAGE_SCREENSHOT});
await page.click('#coverageNumbers button[data-filter="カード追加"]');
assert.equal(await page.locator('#coverageRows tr').count(),1);
assert.match(await page.innerText('#coverageRows'),/closed@example.org/);
assert.match(await page.innerText('#coverageRows'),/5,940円/);
assert.match(await page.innerText('#coverageRows'),/終了日 2026-12-14/);
const [coverageFile]=await Promise.all([page.waitForEvent('download'),page.click('#coverageExport')]);
const exported=fs.readFileSync(await coverageFile.path(),'utf8');
assert.equal(exported.trim().split('\r\n').length,2);
assert.match(exported,/closed@example.org/);assert.doesNotMatch(exported,/private|会員番号|退会会員|calm@/);
await page.click('#coverageNumbers button[data-filter="下書き金額差"]');
assert.equal(await page.locator('#coverageRows tr').count(),1);
assert.match(await page.innerText('#coverageRows'),/4,840円[\s\S]*5,940円/);
await page.click('#coverageNumbers button[data-filter="請求予定あり"]');
assert.equal(await page.locator('#coverageRows tr').count(),6);
await page.selectOption('#coverageFilter','口座振替');
assert.match(await page.innerText('#coverageRows'),/2027-01-27/);
await page.selectOption('#coverageFilter','予定なし');
assert.match(await page.innerText('#coverageRows'),/705/);
await page.fill('#coverageSearch','absent@');assert.equal(await page.isDisabled('#coverageExport'),true);
await page.click('#coverageBack');await page.click('#openAudit');
console.log('full coverage, ended contracts, reverse check, filters and minimal CSV OK');
await page.click('#draftOpen');await page.waitForSelector('#draftSave');
assert.equal(await page.isDisabled('#draftSave'),true);
assert.match(await page.innerText('#draftMessage'),/追加予定 1 契約（1 名）/);
assert.match(await page.innerText('#draftRows'),/架空会員[\s\S]*calm@example.org/);
assert.doesNotMatch(await page.innerText('#draftRows'),/fee@|unmatched@|704|rate@|closed@|next@/);
assert.equal(payment.tabs.TFG_MigrationDrafts,undefined);
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
await page.fill('#draftSearch','nobody@');assert.equal(await page.locator('#draftRows tr').count(),0);
await page.fill('#draftSearch','');
await page.check('#draftConfirm');await page.click('#draftReload');await page.waitForSelector('#draftSave');
assert.equal(await page.isChecked('#draftConfirm'),false);
if(process.env.DRAFT_SCREENSHOT)await page.screenshot({path:process.env.DRAFT_SCREENSHOT});
await page.check('#draftConfirm');await page.click('#draftSave');
await page.waitForFunction(()=>document.querySelector('#draftMessage').textContent.includes('追加しました'));
const drafts=payment.tabs.TFG_MigrationDrafts.values;
assert.equal(drafts.length,2);assert.deepEqual(drafts[1].slice(0,3),['701','calm@example.org','会費']);
assert.ok(drafts[1].slice(10).every(v=>v===''));
await page.click('#draftBack');await page.click('#draftOpen');await page.waitForSelector('#draftReload');
assert.match(await page.innerText('#draftMessage'),/追加予定 0 契約.*確認待ち 1 件/);
assert.equal(await page.isVisible('#draftSave'),false);
drafts[1].splice(10,6,'2026-12','2026-12-18','2026-12-27','4950','確認済','確認済');
await page.click('#draftReload');await page.waitForFunction(()=>document.querySelector('#draftMessage').textContent.includes('入力点検済 1 件'));
assert.match(await page.innerText('#draftRows'),/課金は未承認/);
assert.match(await page.innerText('#draftRows'),/初回 2026-12-27（2027-01 分）/);
assert.equal(JSON.stringify(rows),ledgerBefore);
drafts[1][11]='';
await page.click('#draftReload');await page.click('#inviteOpen');
assert.equal(await page.isDisabled('#transferPreview'),true);
await page.check('#transferAll');
await page.fill('#transferSearch','wrong@');assert.equal(await page.isDisabled('#transferPreview'),true);
await page.fill('#transferSearch','架空');assert.match(await page.innerText('#transferRows'),/架空会員/);
await page.fill('#transferSearch','calm@');assert.equal(await page.isChecked('#transferAll'),false);
await page.check('#transferAll');
await page.click('#transferPreview');await page.waitForSelector('#transferNotice.error');
await page.selectOption('#transferRows select','campaign');
await page.fill('#transferRows input[type=date]','2026-05-28');
await page.fill('#transferRows input[type=month]','2027-07');
await page.click('#transferPreview');await page.waitForSelector('#transferDialog[open]');
assert.match(await page.innerText('#confirmRows'),/架空会員[\s\S]*2027-07/);
assert.equal(await page.isDisabled('#transferSave'),true);
await page.check('#transferConsent');await page.click('#transferEdit');await page.click('#transferPreview');
await page.waitForSelector('#transferDialog[open]');assert.equal(await page.isChecked('#transferConsent'),false);
await page.check('#transferConsent');await page.click('#transferSave');
await page.waitForFunction(()=>document.querySelector('#transferNotice').textContent.includes('案内を予約しました'));
assert.equal(rows.at(-1)[4],'MIGRATE');assert.equal(rows.at(-1)[5],'queued');
const registered=JSON.parse(rows.at(-1)[6]);
const fake=(path)=>path==='customers'?{id:'cus_demo'}:path==='checkout/sessions'?{id:'cs_demo',url:'https://example.org/demo'}:
 {customer:'cus_demo',status:'complete',consent:{terms_of_service:'accepted'},
  setup_intent:{customer:'cus_demo',status:'succeeded',usage:'off_session',payment_method:'pm_demo'}};
for(let n=0;n<3;n++)rows.at(-1)[5]=ctx.stripeStep_(registered,'2026-12-18',fake,()=>assert.fail('no mail'));
rows.at(-1)[6]=JSON.stringify(registered);
assert.equal(rows.at(-1)[5],'registered');
await page.click('#transferReload');await page.waitForFunction(()=>document.querySelector('#transferRows').textContent.includes('切替待ち'));
assert.match(await page.innerText('#transferRows'),/架空会員/);
await page.selectOption('#transferAction','activate');
await page.check('#transferAll');await page.click('#transferPreview');
await page.waitForSelector('#transferNotice.error');
drafts[1][11]='2026-12-18';
const proofUpload=async(id,raw)=>page.setInputFiles('#proof'+id,{name:id+'.csv',mimeType:'text/csv',buffer:Buffer.from(raw)});
await proofUpload('Contracts',sourceContracts.replace('2026-06-01,,2026-12-27,calm','2026-06-01,2026-12-18,,calm'));
await proofUpload('History',historyText);
await proofUpload('Current',billHeader+'500,private,架空会員,701,レギュラー会員,クレジットカード,2026-12-27,4950,,private');
await proofUpload('Future',billHeader);
await page.click('#transferPreview');await page.waitForFunction(()=>document.querySelector('#transferNotice').textContent.includes('旧請求または'));
assert.equal(rows.at(-1)[5],'registered');
await proofUpload('Current',billHeader);
await page.click('#transferPreview');await page.waitForSelector('#transferDialog[open]');
assert.match(await page.innerText('#confirmSummary'),/4,950円/);
await page.check('#transferConsent');await page.click('#transferSave');
await page.waitForFunction(()=>document.querySelector('#transferNotice').textContent.includes('切替を承認しました'));
assert.equal(rows.at(-1)[5],'active');
assert.doesNotMatch(await page.innerText('#transfers'),/pm_demo|cs_demo|cus_demo/);
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
if(process.env.TRANSFER_SCREENSHOT){
 const count=rows.length,originalMembers=master.length;
 for(const [i,status] of ['registered','waiting','expired','active','queued'].entries()){
  const sample=JSON.parse(rows[count-1][6]),m=sample.migration;
  sample.email=['spring','summer','autumn','winter','maple'][i]+'@example.org';
  master.push(['',sample.email,'ACT','カード',['青木 遥','山田 湊','松本 凪','伊藤 美緒','田中 陽向'][i]]);
  m.sourceId=String(780+i);m.sentOn='2026-12-16';
  if(status!=='active'){delete m.activatedAt;delete m.stop}
  if(!['registered','active'].includes(status)){delete m.registeredOn;delete sample.method;sample.sent=true}
  if(status==='queued'){delete m.sentOn;delete sample.sent}
  if(i===1||i===4){delete sample.plan;delete sample.schedule;sample.amount=m.price=1100;sample.product='LOCKER'}
  if(status==='active'){
   sample.receipts=[{date:'2026-11-27',amount:4950}];m.first='2026-11-27';m.sentOn='2026-11-16';m.registeredOn=m.stop='2026-11-18';
  }
  rows.push(['',sample.email,m.price,m.first,'MIGRATE',status,JSON.stringify(sample),'',sample.product]);
 }
 await page.setViewportSize({width:1060,height:735});await page.click('#transferReload');
 await page.waitForFunction(()=>document.querySelectorAll('#transferRows tr').length===6);
 await page.screenshot({path:process.env.TRANSFER_SCREENSHOT});
 rows.length=count;master.length=originalMembers;await page.setViewportSize({width:850,height:700});
}
rows.pop();
await page.click('#transferBack');
console.log('transfer selection, preview, queue, post-stop proof, duplicate prevention and approval OK');

await page.fill('#asof','2026-12-19');assert.equal(await page.isVisible('#draftOpen'),false);
ctx.SpreadsheetApp=oldApp;ctx.tfgRateContext_=oldContext;
console.log('draft preview, consent reset, separate save, repeat import and manual checks OK');
await load('TfgRates');await page.waitForSelector('tbody input');await page.selectOption('#scope','all');await page.fill('#date','2027-06-01');
await page.fill('#reason','テスト');await page.locator('tbody input').first().fill('5280');
await page.click('form button');await page.waitForSelector('dialog[open]');
assert.match(await page.innerText('#members'),/sample@example.org/);
console.log('rate preview by email OK');
assert.deepEqual(errors,[]);
}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
