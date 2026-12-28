const vm=require("node:vm"),fs=require("node:fs"),assert=require("node:assert/strict");
let row={id:"TEST",status:"PENDING",expiresAt:"2099-01-01 00:00:00",total:36000,items:[],memberNo:"000001",memberName:"テスト"}, mails=[];
const ctx={Utilities:{formatDate:()=>"test"},GmailApp:{sendEmail:(...a)=>mails.push(a)}};
vm.runInNewContext(fs.readFileSync("gas/91_TfgSettlementApproval.gs","utf8"),ctx);
Object.assign(ctx,{findTfgSettlementByToken_:token=>token==="valid"?row:null,tfgSettlementJson_:o=>o,tfgSettlementCampaignProgress_:()=>({})});
const view={action:"getTfgSettlement",token:"valid",viewDisplayed:true};
assert(ctx.tfgSettlementDoPost_({...view,viewDisplayed:false}).ok);
assert(!ctx.tfgSettlementDoPost_({...view,token:"invalid"}).ok);
for(const status of ["SUPERSEDED","DRAFT","APPROVED","DEFERRED"]){row.status=status;ctx.tfgSettlementDoPost_(view)}
row.status="PENDING";row.expiresAt="2000-01-01 00:00:00";assert(!ctx.tfgSettlementDoPost_(view).ok);
assert.equal(mails.length,0);row.expiresAt="2099-01-01 00:00:00";
const js=fs.readFileSync("settlement-approval/index.html","utf8").split("<script>").pop().split("</script>")[0];
new vm.Script(js);
let renders=0,events=new Set();
const page={document:{visibilityState:"hidden",addEventListener:(_,fn)=>events.add(fn),removeEventListener:(_,fn)=>events.delete(fn)},demo:"",token:"valid",api:async p=>ctx.tfgSettlementDoPost_(p),renderSettlement(){renders++}};
vm.runInNewContext(js.slice(js.indexOf("async function load()"),js.indexOf("function showDone(")),page);
(async()=>{
await page.load();assert.equal(mails.length,0);
page.document.visibilityState="visible";events.forEach(f=>f());events.forEach(f=>f());
await page.load();assert.equal(mails.length,2);assert.equal(renders,2);
for(const [to,,body] of mails){assert.equal(to,"info@theforestgym.com");assert(body.includes("36,000円"));assert(!body.includes("valid"))}
ctx.GmailApp.sendEmail=()=>{throw Error("quota")};await page.load();assert.equal(renders,3);
console.log("OK");
})();