// Both standalone builds ship without real contracts or payment data.
// --review adds a local-only reader for user-selected Panda files.
import {readFileSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {createPandaReader} from './tfg-panda-review.mjs';
import {mountPandaScreen} from './tfg-panda-screen.mjs';
const read=name=>readFileSync(new URL('../gas/'+name,import.meta.url),'utf8');

function sample(ctx){
  const today='2027-02-18',rates=ctx.tfgRateList_({getProperty:()=>null});
  const rows=[['member','email','JPY','first_date','command','status','state','error','product']];
  const charge=(date,amount,month='',kind='regular')=>({date,amount,kind,month});
  const add=(alias,status,fields={},locker=false)=>{
    const product=locker?'LOCKER':'MEMBERSHIP',email=alias+'@example.org';
    const s={id:'demo-'+rows.length,product,email,mode:'test',due:'2027-02-27',anchor:27,
      receipts:[],amount:locker?1100:4950,method:'synthetic',...fields};
    const command=s.migration?'MIGRATE':s.schedule?.initial?'ENROLL':s.rateReview?'TRANSFER':'START';
    rows.push(['',email,s.amount,s.due,command,status,JSON.stringify(s),'',product]);
  };
  const regular=(alias,created,start,benefit='PT60_FREE',pause=false)=>{
    const campaign=ctx.tfgCampaign_(created,start,benefit,rates[0].values);
    if(pause)ctx.tfgAmendSchedule_(campaign,[{from:'2027-03',months:3}],'',created);
    const receipts=[];
    for(let i=0;i<30&&campaign.due<today;i++){
      const item=ctx.tfgInstallment_(campaign);
      receipts.push(charge(campaign.due,item.amount,item.month,item.kind));campaign.due=item.next;
    }
    add(alias,'active',{...campaign,receipts});
  };
  regular('haru','2027-01-31','2027-02-01');
  regular('minato','2027-02-02','2027-02-04','SECOND_MONTH_FREE');
  regular('aoi','2027-02-04','2027-02-08');
  regular('sora','2027-02-12','2027-02-14');
  regular('akari','2026-12-28','2026-12-29','PT60_FREE',true);
  regular('hinata','2025-12-23','2025-12-28');
  regular('rei','2026-05-18','2026-05-21');
  regular('yuki','2026-11-15','2026-11-16');
  regular('kaede','2026-06-23','2026-06-24');
  add('akari','active',{receipts:[charge('2027-01-27',1100,'2027-02','locker')]},true);
  add('ren','active',{receipts:[charge('2027-01-27',1100,'2027-02','locker')]},true);
  add('nagi','retry',{amount:4840,due:'2027-02-15',anchor:15,retry:{date:'2027-02-22'}});
  add('sumire','authentication',{amount:4180,due:'2027-02-16',anchor:16});
  add('itsuki','processing',{amount:1100,anchor:18,due:today},true);
  add('kohaku','stopped',{receipts:[charge('2027-01-27',4950,'2027-02')]});
  for(const [alias,status,locker] of [['mio','registered',false],['riku','waiting',true],
    ['kaoru','expired',false],['chihiro','queued',false],['aoba','active',false]]){
    const migration={sourceId:String(rows.length),first:'2027-02-27',price:locker?1100:4950};
    if(status!=='queued')migration.sentOn='2027-02-16';
    if(['active','registered'].includes(status))migration.registeredOn='2027-02-17';
    const s={migration,method:['active','registered'].includes(status)?'synthetic':'',consentChecked:today};
    if(status==='active'){
      Object.assign(migration,{approvedBy:'staff@example.org',activatedAt:today,proof:'sample',stop:today});
      migration.approval=ctx.tfgTransferApproval_({...s,id:'demo-'+rows.length,email:alias+'@example.org',
        product:'MEMBERSHIP',mode:'test'});
    }
    add(alias,status,s,locker);
  }
  // Fictional people. Both products for akari must resolve to the same person.
  const members={
    haru:'青木 遥',minato:'山田 湊',aoi:'小林 葵',sora:'木村 空',akari:'佐藤 あかり',
    hinata:'田中 陽向',rei:'清水 怜',yuki:'石井 優希',kaede:'中村 楓',ren:'山本 蓮',
    nagi:'松本 凪',sumire:'高橋 すみれ',itsuki:'渡辺 樹',kohaku:'加藤 琥珀',
    mio:'伊藤 美緒',riku:'佐々木 陸',kaoru:'鈴木 薫',chihiro:'林 千尋',aoba:'原田 青葉'
  };
  const snapshot=ctx.tfgConsoleSnapshot_(rows,today,rates,'test');
  ctx.tfgJoinMemberNames_(snapshot.records,Object.keys(members).map(k=>[k+'@example.org']),
    Object.values(members).map(name=>[name]));
  return snapshot;
}

// Share the same CSV column parser and product/email/date rules as the private
// workbook, without embedding any of its RPCs, IDs, credentials or write paths.
export function pandaHelpers(){
  const ctx={};
  for(const name of ['97_StripeRecurring','TfgBilling','TfgMigration'])
    runInNewContext(read(name+'.gs'),ctx);
  const csv=read('TfgMigration.html').match(/function selectCsv\([\s\S]*?\n}/);
  if(!csv)throw Error('CSV parser not found');
  runInNewContext(csv[0],ctx);
  return Object.fromEntries(['selectCsv','stripeEmail_','tfgPandaProduct_','tfgValidDate_'].map(k=>[k,ctx[k]]));
}

function withPandaReview(html){
  const markup=readFileSync(new URL('./tfg-panda-review.html',import.meta.url),'utf8');
  const helpers=pandaHelpers();
  const engine=Object.values(helpers).map(fn=>fn.toString()).join('\n');
  const screen='<script>\n(()=>{\n'+engine+'\n'+createPandaReader.toString()+'\n'+mountPandaScreen.toString()+
    '\nmountPandaScreen(createPandaReader({'+Object.keys(helpers).join(',')+'}));\n})();\n</script>';
  return html.replace('<body>','<body><div id="pSample" hidden>')
    .replace('<div id="source"', '<button id="pOpen" class="primary">実データ検証へ</button><div id="source"')
    .replace('</body>',()=>'</div>'+markup+screen+'</body>');
}

export function buildTfgPreview({review=false}={}){
  const ctx={Utilities:{DigestAlgorithm:{},computeDigest:(_,text)=>createHash('sha256').update(text).digest(),
    base64EncodeWebSafe:value=>value.toString('base64url')}};
  for(const name of ['97_StripeRecurring','98_TfgRates','TfgBilling','TfgTransfers','TfgConsole'])
    runInNewContext(read(name+'.gs'),ctx);
  const data=JSON.stringify(sample(ctx)).replaceAll('<','\\u003c');
  const pure=['tfgMonth_','tfgValidDate_','tfgCampaign_','tfgFirstDebit_','tfgAfterMonths_','tfgLoyaltyMonth_',
    'tfgInstallment_','tfgAmendSchedule_','tfgProjection_','tfgSettlementEstimate_','tfgScheduleSummary_','tfgRateOn_'];
  const engine=pure.map(k=>ctx[k].toString()).join('\n');
  const payload='<script>\nwindow.TFG_DEMO='+data+';\nwindow.demoQuote=(input)=>{\n'+engine+
    '\nconst rates=tfgRateOn_(window.TFG_DEMO.rates,input.created).values;'+
    '\nconst s=tfgCampaign_(input.created,input.start,input.benefit,rates);'+
    '\ntfgAmendSchedule_(s,input.pauses,input.lastMonth,input.created);return tfgScheduleSummary_(s);\n};\n</script>';
  // The standalone page cannot send data or reach the private ledger.
  const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; img-src data:; form-action 'none'; base-uri 'none'";
  const html=read('TfgConsole.html').replace('<!--OFFLINE_DATA-->',()=>payload)
    .replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="'+policy+'">');
  return review?withPandaReview(html):html;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const review=process.argv[2]==='--review';
  const html=buildTfgPreview({review});
  if(process.argv[2]==='--serve'){
    const server=createServer((req,res)=>{
      const file=req.url==='/TFG-console.html';
      if(!['GET','HEAD'].includes(req.method)||!file&&req.url!=='/'){
        res.writeHead(404);res.end();return;
      }
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Referrer-Policy','no-referrer');
      if(file)res.setHeader('Content-Disposition','attachment; filename="TFG-console.html"');
      res.end(html);
    });
    server.listen(3000,'0.0.0.0',()=>console.log('TFG preview ready on port 3000'));
  }else{
    const target=process.argv[review?3:2];
    if(!target)throw Error('出力ファイル名または --serve を指定してください');
    writeFileSync(target,html,{flag:'wx',mode:0o600});
  }
}
