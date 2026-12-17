const {chromium}=require('playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
const {contracts,charges,name,address,agreement,charge,fee,pt,example,exampleZip}=require('./tfg-panda-fixture.cjs');
(async()=>{
  const {buildTfgPreview}=await import('../scripts/tfg-console-preview.mjs');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||
    (fs.existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),args:['--lang=ja-JP']});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:860},locale:'ja-JP'});
    const err=[],external=[];
    page.on('pageerror',e=>err.push(e.message));
    page.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url())});
    await page.context().setOffline(true);
    page.setDefaultTimeout(5000);
    const html=buildTfgPreview({review:true});
    if(process.env.PANDA_HTML)assert.equal(html,fs.readFileSync(process.env.PANDA_HTML,'utf8'));
    await page.setContent(html);
    const click=q=>page.click(q),text=q=>page.innerText(q);
    const fill=(q,s)=>page.fill(q,s),choose=(q,s)=>page.selectOption(q,s);
    const nav=view=>click('#pNav button[data-list="'+view+'"]');
    const shot=async id=>{
      if(process.env.PANDA_SCREENSHOT)await page.screenshot({path:process.env.PANDA_SCREENSHOT+id+'.png'});
    };
    const select=(name,buffer)=>page.setInputFiles('#pInput',{name,buffer:Buffer.from(buffer),mimeType:name.endsWith('.zip')?'application/zip':'text/csv'});
    const ready=()=>page.waitForSelector('#pView',{timeout:15000});
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
      (!document.querySelector('#pDetail').open||document.querySelector('#pDetail').scrollWidth<=innerWidth)));
    const {c,h}=example();
    await shot('intro');await click('#pExample');await click('#pOpen');
    assert.ok(await page.isVisible('#pSelect'));assert.ok(!await page.isVisible('#demo'));
    await select('重複確認版.zip',exampleZip(c,h));await click('#pRun');await ready();
    await shot('members');
    assert.match(await text('#pCards'),/照合した登録メール数/);
    assert.match(await text('#pWarning'),/1 件/);
    await fill('#pSearch','中村　あおい');
    assert.equal(await page.locator('#pResults .p-hit').count(),2);
    await fill('#pSearch','studio+');
    await click('#pResults .p-hit');await shot('member');
    assert.equal(await text('#pMail'),address);
    assert.match(await text('#pAgreements'),/2025\/12\/26/);
    assert.match(await text('#pAgreements'),/2026\/06\/01/);
    assert.match(await text('#pStats'),/6 件.*8,500円.*失敗 1 件.*返金日あり 1 件/);
    await click('#pJump');
    assert.ok(await page.evaluate(()=>document.querySelector('#pDetail').scrollTop>0));
    await choose('#pType','単発');
    assert.match(await text('#pStats'),/3 件.*2,450円/);
    assert.match(await text('#pHistory'),/パーソナル60分/);
    assert.match(await text('#pHistory'),/2026\/01\/10/);
    await choose('#pType','休会費（単発）');assert.match(await text('#pStats'),/1 件.*1,650円/);
    await choose('#pType','');await choose('#pWhich','0001');
    assert.match(await text('#pStats'),/2 件.*4,950円/);
    await choose('#pState','失敗');assert.match(await text('#pStats'),/1 件.*成功額 0円/);
    await click('#pClose');await nav('contracts');await choose('#pMethod','口座振替');
    assert.match(await text('#pResults'),/佐竹 陸/);
    assert.doesNotMatch(await text('#pResults'),/中村/);
    await nav('payments');await shot('payments');
    await choose('#pResult','返金日あり');assert.match(await text('#pInfo'),/1 件.*成功額 0円/);
    await choose('#pMonth','2026-02');assert.match(await text('#pInfo'),/^0 件/);
    await click('#pReset');await choose('#pKind','パーソナル');
    assert.match(await text('#pInfo'),/^1 件/);
    await nav('issues');await choose('#pReason','契約CSVに該当番号なし');
    assert.match(await text('#pResults'),/0099/);
    assert.equal(await page.locator('#pResults .p-hit').count(),0);
    await click('#pChange');await select('全て.csv',c+agreement('0099',pt,{single:true,end:'2026-11-29'}));
    await click('#pRun');await ready();assert.match(await text('#pSummary'),/優先/);
    assert.equal(await page.isVisible('#pWarning'),false);
    await nav('payments');await choose('#pKind','パーソナル');
    assert.match(await text('#pInfo'),/^2 件/);
    for(const width of [320,390,800,1050,1230]){
      await page.setViewportSize({width,height:815});
      for(const v of ['contracts','payments','issues','members']){await nav(v);await fits()}
      await fill('#pSearch','studio+');await click('#pResults .p-hit');await fits();
      if(width===390)await shot('mobile');
      await click('#pClose');
    }
    await click('#pClear');assert.equal(await page.inputValue('#pSearch'),'');
    assert.doesNotMatch(await page.textContent('#panda'),/studio\+one|中村 あおい|重複確認版.zip/);
    assert.equal(await page.isVisible('#pRun'),false);
    await select('invalid.csv',contracts+'broken');await click('#pRun');
    await page.waitForSelector('#pProblem');assert.match(await text('#pProblem'),/列数/);
    await click('#pClear');
    await select('safe.csv',contracts+agreement('888',fee,{person:'<svg onload=alert(1)>'}));
    await click('#pRun');await ready();
    assert.equal(await page.locator('#pResults svg').count(),0);
    assert.match(await text('#pResults'),/<svg onload/);await click('#pClear');
    // Stress the actual in-browser ZIP flow, including a full 79-month-sized history.
    const count=3693,n=38346;
    const cs=contracts+Array.from({length:count},(_,i)=>agreement(String(i+1),fee,{mail:'test'+i+'@example.org'})).join('');
    const hs=charges+Array.from({length:n},(_,i)=>charge(String(i+1),String(i%count+1),fee)).join('');
    await select('scale.zip',exampleZip(cs,hs));const started=Date.now();await click('#pRun');await ready();
    assert.match(await text('#pCards'),/38,346/);assert.match(await text('#pCards'),/3,693/);
    assert.equal(await page.isVisible('#pWarning'),false);
    console.log('In-browser ZIP of '+count+' synthetic contracts and '+n+' charges loaded in '+(Date.now()-started)+' ms');
    await nav('payments');await click('#pFoot [aria-label="次のページ"]');
    assert.match(await text('#pFoot'),/13〜24/);
    await fill('#pSearch','test0@');assert.match(await text('#pInfo'),/^11 件/);
    await click('#pClear');await click('#pExample');
    assert.equal(await page.locator('#grid tr[data-line]').count(),12);
    assert.doesNotMatch(await page.textContent('body'),/test0@example.org|scale\.zip/);
    assert.deepEqual(err,[]);assert.deepEqual(external,[]);
    console.log('Local ZIP, full CSV override, identity grouping, filters, refunds, dates, review queue, responsive view, clearing and no requests OK');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
