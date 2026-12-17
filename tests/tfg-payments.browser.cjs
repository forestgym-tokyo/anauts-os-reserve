// Local, offline dialog checks. Only synthetic records and an in-memory sheet.
const {chromium}=require('playwright');
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ctx={};
for(const f of ['97_StripeRecurring','98_TfgRates','TfgBilling','TfgMigration','TfgCutover'])vm.runInNewContext(fs.readFileSync('gas/'+f+'.gs','utf8'),ctx);
let rows=[['member','email','JPY','first_date','command','status','state','error','product']];
const p={getProperty:k=>({ANAUTS_STRIPE_MODE:'test',ANAUTS_STRIPE_TEST_EMAIL:'sample@example.org',ANAUTS_RETURN_URL:'https://example.org/'})[k]||''};
const master=[['memberNo','email','status','支払方法','name'],['000001','sample@example.org','ACT','カード','試験会員']];
ctx.tfgRateContext_=()=>({today:'2026-12-28',p,user:'test@example.org'});
ctx.Utilities={base64EncodeWebSafe:v=>v.toString('base64url'),DigestAlgorithm:{},computeDigest:(_,s)=>crypto.createHash('sha256').update(s).digest(),getUuid:()=>'test'};
ctx.LockService={getScriptLock:()=>({waitLock(){},releaseLock(){}})};
const book=data=>({getSheetByName:n=>n==='withdrawal_requests'?{getLastRow:()=>1}:({getDataRange:()=>({getDisplayValues:()=>data,getValues:()=>data}),appendRow:r=>data.push(r),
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
 if(name==='tfgPandaPreview'||name==='tfgMigrationPreview')assert.doesNotMatch(JSON.stringify(data),/private|会員番号/);
 return ctx[name](data);
});
async function load(html){
 await page.goto('about:blank');
 await page.evaluate(()=>{
 window.google={script:{get run(){let ok,fail;return {
  withSuccessHandler(f){ok=f;return this},withFailureHandler(f){fail=f;return this},
  tfgSchedulePreview(data){callGas('tfgSchedulePreview',data).then(ok,fail)},
  tfgScheduleSave(data){callGas('tfgScheduleSave',data).then(ok,fail)},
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
assert.equal(await page.locator('#auditRows tr').count(),1);
assert.match(await page.innerText('#auditRows'),/初月金額差/);
await page.selectOption('#auditTier','');
assert.equal(await page.locator('#auditRows tr').count(),4);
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
await load('TfgRates');await page.waitForSelector('tbody input');await page.selectOption('#scope','all');await page.fill('#date','2027-06-01');
await page.fill('#reason','テスト');await page.locator('tbody input').first().fill('5280');
await page.click('form button');await page.waitForSelector('dialog[open]');
assert.match(await page.innerText('#members'),/sample@example.org/);
console.log('rate preview by email OK');
assert.deepEqual(errors,[]);
}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
