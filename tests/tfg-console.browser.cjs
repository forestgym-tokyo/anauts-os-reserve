const {chromium}=require('playwright');
const fs=require('node:fs');
const assert=require('node:assert/strict');
(async()=>{
  const {buildTfgPreview}=await import('../scripts/tfg-console-preview.mjs');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||
    (fs.existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined),args:['--lang=ja-JP']});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900},locale:'ja-JP'});
    page.setDefaultTimeout(3500);
    await page.context().setOffline(true);
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>{if(/^https?:/.test(req.url()))requests.push(req.url())});
    await page.setContent(buildTfgPreview());
    const nav=key=>page.click('button[data-view="'+key+'"]');
    const rows=()=>page.locator('#grid tbody tr').count();
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.equal(await rows(),12);
    assert.match(await page.innerText('#metrics'),/15,732[\s\S]*44,440/);
    assert.equal(await page.locator('#grid .address b').first().innerText(),'青木 遥');
    assert.equal(await page.locator('#grid .address small').first().innerText(),'haru@example.org');
    if(process.env.CONSOLE_SCREENSHOT)await page.screenshot({path:process.env.CONSOLE_SCREENSHOT});
    await page.click('#after');assert.equal(await rows(),10);await page.click('#before');
    await page.click('[data-filter="paid"]');assert.equal(await rows(),4);
    await page.click('[data-filter="due"]');assert.equal(await rows(),11);
    for(const name of ['佐藤あかり','佐藤　あかり','佐藤 あかり']){
      await page.fill('#query',name);assert.equal(await rows(),2);
      assert.deepEqual(await page.locator('#grid .address small').allTextContents(),['akari@example.org','akari@example.org']);
    }
    await page.fill('#query','Akari@');assert.equal(await rows(),2);
    await page.selectOption('#product','会費');assert.equal(await rows(),1);
    assert.match(await page.innerText('#grid'),/1,650円/);
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
    const csv=fs.readFileSync(await download.path(),'utf8');
    assert.equal(csv.trim().split('\n').length,2);assert.match(csv,/"氏名","登録メール"/);
    assert.match(csv,/"佐藤 あかり","akari@example.org"/);
    assert.doesNotMatch(csv,/ロッカー|haru@|synthetic/);
    await page.locator('#grid .address').click();
    assert.equal(await page.innerText('#detailBody h2'),'佐藤 あかり');
    assert.equal(await page.innerText('#detailBody .mail'),'akari@example.org');
    assert.match(await page.innerText('#detailBody'),/休会費に含む/);
    await page.click('[data-other]');assert.match(await page.innerText('#detailBody'),/プライベートロッカー/);
    await page.keyboard.press('Escape');
    for(const amount of ['0円','0円','4,950円']){
      await page.click('#next');assert.equal(await rows(),1);
      assert.equal(await page.innerText('#grid td.money'),amount);
    }
    await page.click('#monthText');await page.fill('#targetMonth','2027-02');
    await page.click('#monthPicker [value="select"]');
    await page.waitForFunction(()=>document.querySelector('#monthText').textContent==='2027年2月');
    await nav('alerts');assert.equal(await rows(),3);
    await page.fill('#query','松本');assert.equal(await rows(),1);
    await page.fill('#query','');
    await page.click('[data-filter="retry"]');assert.equal(await rows(),1);
    await nav('transfers');assert.equal(await rows(),5);
    await page.fill('#query','伊藤');assert.equal(await rows(),1);
    await page.fill('#query','');
    await page.selectOption('#status','切替承認待ち');assert.equal(await rows(),1);
    await page.locator('#grid tr[data-line]').first().click();
    assert.match(await page.innerText('#detailBody'),/カード登録[\s\S]*2027\/02\/17/);
    await page.click('#close');
    await nav('contracts');await page.fill('#query','佐藤あかり');assert.equal(await rows(),2);
    await page.fill('#query','no-match');assert.equal(await rows(),0);
    await page.click('#clearFilters');assert.equal(await rows(),12);
    await page.click('#empty');assert.equal(await rows(),0);assert.ok(await page.isDisabled('#export'));
    assert.ok(!await page.isVisible('#initialize'));
    await nav('month');assert.match(await page.innerText('#blank'),/台帳に契約はありません/);
    await nav('quote');
    assert.match(await page.innerText('#quoteResult'),/51,629円[\s\S]*40,944円/);
    await page.selectOption('#benefit','SECOND_MONTH_FREE');await page.click('#calc button[type=submit]');
    assert.match(await page.innerText('#quoteResult'),/2か月目無料/);
    await page.fill('#start','2026-11-01');await page.click('#calc button[type=submit]');
    assert.match(await page.innerText('#quoteResult'),/確認/);
    await page.click('#example');await page.click('#demo');
    for(const width of [320,390,768,1050,1220]){
      await page.setViewportSize({width,height:820});
      for(const v of ['quote','rates','contracts','transfers','alerts','month']){
        await nav(v);await fits();assert.equal(await page.isVisible('#launch'),false);
        if(v==='month'&&width===390&&process.env.MOBILE_SCREENSHOT)await page.screenshot({path:process.env.MOBILE_SCREENSHOT});
      }
    }
    // A shared name never creates a related contract under another email.
    await page.evaluate(()=>{
      for(const r of window.TFG_DEMO.records){
        if(r.email==='haru@example.org')r.name='佐藤 あかり';
        if(r.email==='aoi@example.org'){r.name='';r.nameStatus='duplicate'}
        if(r.email==='sora@example.org')r.name='=1+1<img>';
      }
    });
    await page.click('#demo');await nav('contracts');await page.fill('#query','佐藤あかり');
    assert.equal(await rows(),3);
    await page.locator('#grid .address').filter({hasText:'haru@'}).click();
    assert.equal(await page.locator('[data-other]').count(),0);await page.click('#close');
    await page.fill('#query','aoi@');
    assert.match(await page.innerText('#grid .address'),/氏名要確認（メール重複）/);
    await page.fill('#query','sora@');assert.equal(await page.locator('#grid img').count(),0);
    const [escaped]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
    assert.ok(fs.readFileSync(await escaped.path(),'utf8').includes("'=1+1<img>"));
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    console.log('TFG console offline, month totals, filters, CSV, contract details, simulator and responsive layouts OK');
    // Same template in the private spreadsheet. Only allow local mocked handlers.
    await page.goto('about:blank');
    await page.evaluate(()=>{
      window.log=[];
      window.google={script:{get run(){
        let ok;
        return {withSuccessHandler(f){ok=f;return this},withFailureHandler(){return this},
          tfgConsoleRead(){ok({initialized:log.includes('create'),today:'2027-02-18',environment:'unset',
            records:[],rates:[{date:'0001-01-01',scope:'初期料金',values:[4950,5940,7480,550]}]})},
          tfgConsoleCreateLedger(){log.push('create');ok(true)},
          showTfgRates(){log.push('rates')},showTfgSchedule(){log.push('schedule')},
          showTfgTransfers(){log.push('transfers')},showTfgMigration(){log.push('migration')}};
      }}};
    });
    await page.setContent(fs.readFileSync('gas/TfgConsole.html','utf8'));
    await page.click('#initialize');
    assert.ok(!await page.isVisible('#source'));assert.ok(!await page.isVisible('#initialize'));
    await nav('rates');await page.click('#launch');
    await nav('contracts');await page.click('#launch');
    await nav('transfers');await page.click('#launch');await page.click('#launchSecond');
    assert.deepEqual(await page.evaluate(()=>log),['create','rates','schedule','transfers','migration']);
    assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
    console.log('TFG private console empty-ledger setup and authorized menu wiring OK');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
