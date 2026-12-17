/** Private time trigger only. Dedicated restricted spreadsheet, no public API. */
function stripeRequest_(path, fields, key, expectedMode) {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty('ANAUTS_STRIPE_KEY') || '';
  const mode=props.getProperty('ANAUTS_STRIPE_MODE');
  if (!['test','live'].includes(expectedMode) || mode!==expectedMode) throw Error('Stripe mode/key mismatch');
  const live=mode==='live';
  if (!secret.startsWith(live ? 'sk_live_' : 'sk_test_')) throw Error('Stripe mode/key mismatch');
  const headers = {Authorization: 'Bearer ' + secret, 'Stripe-Version': '2024-06-20'};
  const options = {headers, muteHttpExceptions: true, followRedirects: false};
  if (fields) {
    headers['Idempotency-Key'] = key;
    options.method = 'post';
    options.payload = fields;
  }
  const result = UrlFetchApp.fetch('https://api.stripe.com/v1/' + path, options);
  const code = result.getResponseCode();
  if (code === 402 && /\/confirm$/.test(path)) return; // Retrieve authoritative status next run
  if (code !== 200) throw Error('Stripe HTTP ' + code);
  return JSON.parse(result.getContentText());
}

// Test data must never create a customer, invitation or payment using a
// member address from a production master copied into a rehearsal project.
function stripeRecipientAllowed_(mode,email,testEmail) {
  if (mode==='live') return !!stripeEmail_(email);
  const allowed=stripeEmail_(testEmail);
  return mode==='test' && !!allowed && stripeEmail_(email)===allowed;
}

// Only return a status to the operator. Do not log the response, amounts or key.
function stripeTestConnection_(p) {
  if (p.getProperty('ANAUTS_STRIPE_MODE')!=='test') return 'テストモード専用です。Stripeへの通信は行っていません。';
  if (!(p.getProperty('ANAUTS_STRIPE_KEY')||'').startsWith('sk_test_'))
    return 'テスト用の秘密鍵をスクリプトプロパティで確認してください。';
  try {
    const response=stripeRequest_('balance',null,null,'test');
    if (response?.object!=='balance' || response.livemode!==false) return 'テスト環境の応答を確認できませんでした。';
  } catch (e) {
    return '接続に失敗しました。テスト用の鍵とアクセス権限を確認してください。'+
      (/^Stripe HTTP \d+$/.test(e.message)?'（'+e.message+'）':'');
  }
  const email=p.getProperty('ANAUTS_STRIPE_TEST_EMAIL');
  return 'Stripeテスト環境への接続を確認しました。顧客作成・課金・メール送信は行っていません。\n'+
    (stripeRecipientAllowed_('test',email,email)?'テスト宛先は設定済みです。':'テスト宛先が未設定または不正です。登録案内は保留されます。');
}

function showTfgStripeTest() {
  const {p}=tfgRateContext_();
  SpreadsheetApp.getUi().alert(stripeTestConnection_(p));
}

function stripeNextMonth_(date, anchor) {
  const [year, month] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(anchor, last))).toISOString().slice(0, 10);
}

// One address per person. Keep dots and +tags: they can identify distinct
// mailboxes. Only trim outside whitespace and normalize case.
function stripeEmail_(value) {
  const email=String(value??'').trim().toLowerCase();
  if (email.length>254 || email.includes('..') ||
      !/^[a-z0-9_][a-z0-9._+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)) return '';
  const [local,domain]=email.split('@');
  return local.length<=64 && !local.endsWith('.') &&
    domain.split('.').every(part=>part.length<=63 && !part.startsWith('-') && !part.endsWith('-')) ? email : '';
}

// The tour workflow stores the payment type in note even if the master
// predates the optional 支払方法 column.
function stripeBankDebit_(method,note) {
  return /口座振替|口振/.test(String(method||'')) ||
    /支払い?方法\s*[=＝:：]\s*(?:口座振替|口振)/.test(String(note||''));
}

function stripeMasterIndex_(p) {
  const book=SpreadsheetApp.openById(p.getProperty('TFG_MEMBER_MASTER_ID'));
  const sheet=book.getSheetByName('master');
  const [headers,...rows]=sheet.getDataRange().getDisplayValues();
  const labels=headers.map(h=>h.trim());
  const records=new Map();
  for (const label of ['email','status','支払方法','note']) {
    if (labels.indexOf(label)!==labels.lastIndexOf(label)) return records;
  }
  const [email,status,method,note]=['email','status','支払方法','note'].map(k=>labels.indexOf(k));
  if ([email,status].includes(-1)) return records;
  // Column A in StripeContracts is an optional reference, never an identifier.
  const reference=labels.indexOf('memberNo');
  for (const row of rows) {
    const key=stripeEmail_(row[email]);
    if (!key) continue;
    if (records.has(key) || row[status].trim()!=='ACT' || stripeBankDebit_(row[method],row[note])) {
      records.set(key,null);
      continue;
    }
    const raw=String(row[reference]||'').trim();
    const ref=/^\d{1,6}$/.test(raw)?raw.padStart(6,'0'):'';
    const text=String(row[note]||'');
    records.set(key,{reference:ref,note:text,panda:/^TOUR_CALC_COMPLETION=/m.test(text)});
  }
  return records;
}

// Re-read before confirmations. No fallback to a member number or name.
function stripeTfgActive_(s,p,index) {
  const email=stripeEmail_(s.email);
  if (!email) return false;
  const record=(index||stripeMasterIndex_(p)).get(email);
  return !!record && !(record.panda && s.schedule?.initial);
}

function stripeFailure_(s, pi, today, api, notify, key) {
  const error = pi.last_payment_error || {};
  const auth = pi.status === 'requires_action' || error.code === 'authentication_required' ||
    error.decline_code === 'authentication_required';
  const retryable = !auth && s.retryDays && pi.status === 'requires_payment_method' &&
    error.type === 'card_error' && error.code === 'card_declined' &&
    error.decline_code === 'insufficient_funds' && error.advice_code !== 'do_not_try_again' &&
    pi.latest_charge && error.charge === pi.latest_charge;
  if (!retryable) {
    if (notify && (auth || error.type === 'card_error') && !s.finalNotice) {
      notify(s.email, 'お支払いの確認のお願い', s.due + '分の決済が完了していません。' +
        (auth ? '本人認証が必要です。' : '') + '店舗へお問い合わせください。');
      s.finalNotice = true;
    }
    delete s.retry;
    return auth ? 'authentication' : 'review';
  }

  // Advance only on a distinct failed charge. An ambiguous response reuses the same key.
  if (s.retry?.charge !== pi.latest_charge) {
    const index = s.retry ? s.retry.index + 1 : 0;
    const days = s.retryDays[index];
    const date = days && new Date(Date.parse(s.due) + days * 86400000).toISOString().slice(0,10);
    if (!date || date <= today) {
      notify(s.email,'お支払いの確認のお願い',s.due + '分の決済が完了していません。店舗へお問い合わせください。');
      delete s.retry;
      return 'review';
    }
    notify(s.email,'再決済のお知らせ',s.due + '分の決済が完了しなかったため、' + date +
      'に' + (s.installment?.amount ?? s.amount) + '円の再決済を予定しています。');
    s.retry = {index, date, charge:pi.latest_charge};
    return 'retry';
  }
  if (today < s.retry.date) return 'retry';
  if (today > s.retry.date) return 'review';
  api('payment_intents/' + s.intent + '/confirm',
    {payment_method:s.method,off_session:'true'}, key + '-retry-' + s.retry.index);
  return 'processing';
}

function stripeTourOffer_(address,p,index) {
  const email=stripeEmail_(address);
  if (!email) throw Error('Invalid email');
  const record=(index||stripeMasterIndex_(p)).get(email);
  if (!record) throw Error('Check TFG membership');
  const prefix='TOUR_CALC_COMPLETION=';
  const lines=record.note.split('\n').filter(line=>line.startsWith(prefix));
  if (lines.length!==1) throw Error('Invalid enrollment');
  const offer = JSON.parse(decodeURIComponent(lines[0].slice(prefix.length))).recurring;
  if (!offer || !Number.isInteger(offer.amount) || offer.amount<50 ||
      !/^\d{4}-\d\d-27$/.test(offer.due) || !/^\d{4}-\d\d-27$/.test(offer.review) ||
      offer.review<=offer.due) throw Error('Invalid offer');
  if (offer.plan === "キャンペーンレギュラー" && p.getProperty("TFG_RATE_HISTORY")) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(offer.contractDate) ||
        tfgRateOn_(tfgRateList_(p),offer.contractDate).values[0] !== offer.amount)
      throw Error("TFG rate mismatch");
  }
  return {plan:offer.plan,contractDate:offer.contractDate,email,amount:offer.amount,due:offer.due,review:offer.review};
}

function stripeStep_(s, today, api, notify) {
  const key = 'anauts-' + s.id + '-' + s.due;
  if (s.stop && !s.intent) return 'stopped';
  if (s.migration && !s.stop) {
    if (s.migration.activatedAt) {
      if (!tfgTransferApproved_(s)) return 'review';
    } else {
      if (s.intent || s.due<=today) return 'review';
      if (s.method) return s.consentChecked?'registered':'review';
    }
  }
  if (!s.customer) {
    s.customer = api('customers', {email:s.email}, key + '-customer').id;
    return 'setup';
  }
  if (!s.session) {
    s.retryDays = [3,7,14];
    const consent = s.schedule ? tfgScheduleTerms_(s) :
      (s.product==='LOCKER'?'TFG プライベートロッカー。':'')+'毎月' + s.anchor + '日（該当日がない月は月末）に' + s.amount +
      '円を登録カードから自動決済します。初回は' + s.due + 'です。';
    s.terms = consent+'残高不足の場合は初回決済失敗から3・7・14日後に再決済する場合があります。解約条件は利用規約をご確認ください。';
    const session = api('checkout/sessions', {
      mode:'setup', customer:s.customer, currency:'jpy', 'payment_method_types[0]':'card',
      success_url:s.returnUrl, cancel_url:s.returnUrl,
      'consent_collection[terms_of_service]':'required',
      'custom_text[terms_of_service_acceptance][message]':s.terms
    }, key + '-setup' + (s.migration?'-'+s.migration.attempt:''));
    s.session = session.id;
    s.url = session.url;
    return 'invite';
  }
  if (!s.method) {
    const session = api('checkout/sessions/' + s.session + '?expand[]=setup_intent');
    if (session.status === 'expired' || today > s.due) {
      if (s.migration && session.status==='expired' && session.customer===s.customer) {
        s.migration.expiredSession=s.session;
        delete s.url;
      }
      return 'expired';
    }
    if (s.migration && (session.customer!==s.customer || !['open','complete'].includes(session.status)))
      return 'review';
    if (session.status !== 'complete') {
      if (!s.sent) {
        const label=s.product==='LOCKER'?'プライベートロッカー':'会費';
        const subject=s.migration?'TFG '+label+'｜カード再登録のお願い':'継続課金のカード登録';
        const intro=s.migration?'決済サービスの切替に伴い、'+label+'のカード登録をお願いします。登録時の決済はありません。旧請求の停止確認後に切り替えます。\n':'';
        notify(s.email,subject,intro+s.terms+'\n'+s.url);
        s.sent = true;
        if (s.migration) s.migration.sentOn=today;
      } else if (s.migration) {
        // Check once on the next tick, then hourly. Hundreds of open links
        // must not use up the URL Fetch quota needed for scheduled payments.
        s.migration.nextPoll=Date.now()+3600000;
      }
      return 'waiting';
    }
    const setup = session.setup_intent;
    if (session.customer !== s.customer || session.consent?.terms_of_service !== 'accepted' ||
        setup?.customer !== s.customer || setup.status !== 'succeeded' || setup.usage !== 'off_session' ||
        !setup.payment_method) return 'review';
    s.method = setup.payment_method;
    s.consentChecked = new Date().toISOString();
    delete s.url;
    if (s.migration) {
      delete s.migration.nextPoll;
      s.migration.registeredOn=today;
      s.migration.registration=tfgTransferRegistration_(s);
      return 'registered';
    }
    return 'active';
  }
  if (!s.intent) {
    if (!s.schedule && s.rateReview && s.due >= s.rateReview) return 'review';
    const item=s.schedule && tfgInstallment_(s);
    if (s.schedule && !item) return 'stopped';
    if (today < s.due) return 'active';
    if (today > s.due) return 'review';
    if (item) {
      if (!Number.isInteger(item.amount) || item.amount<50 || item.amount>99999999 ||
          item.next<=s.due || s.receipts.some(r=>r.date===s.due)) return 'review';
      s.installment=item;
    }
    // Persist the unconfirmed ID before any request capable of moving money.
    s.intent = api('payment_intents', {
      amount:String(s.installment?.amount ?? s.amount), currency:'jpy', customer:s.customer, payment_method:s.method,
      'payment_method_types[0]':'card', 'metadata[contract]':s.id, 'metadata[due]':s.due
    }, key + '-create').id;
    return 'prepared';
  }
  if (s.schedule && (!s.installment ||
      JSON.stringify(s.installment)!==JSON.stringify(tfgInstallment_(s)))) return 'review';
  const charged=s.installment?.amount ?? s.amount;
  const pi = api('payment_intents/' + s.intent);
  if (pi.customer !== s.customer || pi.amount !== charged || pi.currency !== 'jpy' ||
      pi.metadata.contract !== s.id || pi.metadata.due !== s.due) return 'review';
  if (pi.status === 'succeeded' && pi.amount_received === charged) {
    const item=s.installment;
    s.receipts.push({date:s.due, intent:s.intent, amount:charged,
      ...(item?{kind:item.kind,month:item.month,months:item.months}:{})});
    delete s.installment;
    delete s.intent;
    delete s.retry;
    delete s.finalNotice;
    s.due = item ? item.next : stripeNextMonth_(s.due, s.anchor);
    return s.stop || (s.schedule && !tfgInstallment_(s)) ? 'stopped' : 'active';
  }
  if (pi.status === 'processing') return 'processing';
  if (s.stop) {
    if (pi.status !== 'canceled') api('payment_intents/' + s.intent + '/cancel', {}, key + '-cancel');
    return 'stopped';
  }
  if (pi.status === 'requires_confirmation' && pi.payment_method === s.method && today === s.due) {
    api('payment_intents/' + s.intent + '/confirm', {off_session:'true'}, key + '-confirm');
    return 'processing';
  }
  return stripeFailure_(s, pi, today, api, notify, key);
}

// Reserve both the visible email / product and the original agreement.
// Changing a cell must not free an existing contract for a second charge.
function stripeAgreementKeys_(address,product,json) {
  const email=stripeEmail_(address);
  const keys=[[email,product||'MEMBERSHIP']];
  if (json) {
    try {
      const state=JSON.parse(json);
      const bound=stripeEmail_(state.email||state.draftEmail);
      const type=state.product||'MEMBERSHIP';
      if (bound!==email || type!==keys[0][1]) keys.push([bound,type]);
    } catch (_) {
      keys.push([email,'INVALID']);
    }
  }
  return keys.filter(([key])=>key);
}

function stripeAgreementIndex_(rows) {
  const index=new Map();
  rows.forEach((r,i)=>{
    if (!i || r[5]==='stopped') return;
    for (const [email,product] of stripeAgreementKeys_(r[1],r[8],r[6])) {
      if (!index.has(email)) index.set(email,[]);
      index.get(email).push({i,product});
    }
  });
  return index;
}

function stripeConflict_(rows,i,email,product,index) {
  const agreements=(index||stripeAgreementIndex_(rows)).get(stripeEmail_(email))||[];
  return agreements.some(a=>a.i!==i && (a.product===product || !['MEMBERSHIP','LOCKER'].includes(a.product)));
}

function stripeContractHeaders_() {
  return ['member','email','JPY','first_date','command','status','state','error','product'];
}

function runAnautsRecurring_() {
  const p = PropertiesService.getScriptProperties();
  const book = SpreadsheetApp.openById(p.getProperty('ANAUTS_PAYMENT_BOOK'));
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const sheet = book.getSheetByName('StripeContracts');
    if (!sheet) {
      book.insertSheet('StripeContracts').appendRow(stripeContractHeaders_());
      return;
    }
    const rows = sheet.getDataRange().getValues();
    if (!rows[0][8]) sheet.getRange(1,9).setValue('product');
    else if (rows[0][8]!=='product') throw Error('Invalid product column');
    const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    const rates = p.getProperty('TFG_RATE_HISTORY') ? tfgRateList_(p) : [];
    const start = Date.now();
    const count = rows.length - 1;
    const agreements=stripeAgreementIndex_(rows);
    const testEmail=p.getProperty('ANAUTS_STRIPE_TEST_EMAIL');
    let master,drafts,transferMembers,invitesLeft,remainingMail;
    const cursor = Number(p.getProperty('ANAUTS_CURSOR') || 0);
    for (let n = 0; n < count; n++) {
      const i = (cursor + n) % count + 1;
      if (Date.now() - start > 45000) {
        p.setProperty('ANAUTS_CURSOR', String(i - 1));
        break;
      }
      const [,address,amount,first,command,status,json,error] = rows[i];
      const email=stripeEmail_(address);
      if (!command || command === 'READY' || status === 'stopped') continue;
      const product=rows[i][8]||'MEMBERSHIP';
      const output = sheet.getRange(i + 1, 6, 1, 3);
      try {
        let s = json && JSON.parse(json);
        const mode = p.getProperty('ANAUTS_STRIPE_MODE');
        if (command!=='STOP' && (!['MEMBERSHIP','LOCKER'].includes(product) ||
            (product==='LOCKER' && !['START','MIGRATE'].includes(command)))) throw Error('Invalid product');
        if (command!=='STOP' && !email) throw Error('Invalid email');
        // A Panda review reserves only its own email + product. Never
        // interfere with STOP, existing installments, or pending intents.
        if (command!=='STOP' && (command==='MIGRATE' || s?.migration)) {
          if (command!=='MIGRATE' || !s?.migration) throw Error('Transfer changed');
          if (!s.receipts.length && !drafts) drafts=tfgDraftRead_(book);
          tfgTransferBound_(s,rows[i],drafts);
          if (!s.migration.activatedAt && s.method && !s.intent) {
            if (status!=='registered' || error) output.setValues([['registered',json,'']]);
            continue;
          }
        } else if (command!=='STOP' && !s?.method && !s?.intent) {
          if (!drafts) drafts=tfgDraftRead_(book);
          if (tfgDraftReserved_(drafts,email,product)) throw Error('Panda draft');
        }
        if (status==='draft' && command==='STOP' && (!s || s.draftEmail)) {
          output.setValues([['stopped',JSON.stringify({receipts:[],draftEmail:s?.draftEmail||email,product}),'']]);
          continue;
        }
        if (!s && (!status || status==='draft') && command === 'IMPORT') {
          const offer = stripeTourOffer_(email,p);
          if (offer.due < today || (!status && (amount || first)) || stripeConflict_(rows,i,email,product,agreements))
            throw Error('Invalid import');
          const draft=JSON.stringify({draftEmail:email,product});
          sheet.getRange(i+1,2,1,7).setValues([[email,offer.amount,offer.due,'READY','draft',draft,'']]);
          continue;
        }
        if (status==='draft' && command==='TRANSFER') {
          if (!s?.draftEmail) throw Error('Unbound draft');
          if (s.draftEmail!==email || s.product!==product) throw Error('Email changed');
          s=null;
        }
        if (command!=='STOP' && !stripeRecipientAllowed_(mode,email,testEmail)) {
          if (error!=='テスト宛先を確認してください') sheet.getRange(i+1,8).setValue('テスト宛先を確認してください');
          continue;
        }
        if (!s) {
          const due = first instanceof Date ? Utilities.formatDate(first,'Asia/Tokyo','yyyy-MM-dd') : String(first);
          const returnUrl = p.getProperty('ANAUTS_RETURN_URL') || '';
          const imported = status === 'draft' && command === 'TRANSFER';
          const offer = imported ? stripeTourOffer_(email,p) : null;
          if (imported && (offer.email !== email || offer.amount !== amount || offer.due !== due))
            throw Error('Offer changed');
          if ((!imported && (command !== 'START' || status)) ||
              !Number.isInteger(amount) || amount < 50 || amount > 99999999 ||
              !/^\d{4}-\d\d-\d\d$/.test(due) || new Date(due).toISOString().slice(0,10) !== due ||
              due < today || !returnUrl.startsWith('https://') || !['test','live'].includes(mode) ||
              stripeConflict_(rows,i,email,product,agreements))
            throw Error('Invalid or duplicate contract');
          s = {id:Utilities.getUuid(),email,amount,due,anchor:Number(due.slice(-2)),returnUrl,mode,receipts:[],plan:offer?.plan,contractDate:offer?.contractDate,rateReview:offer?.review,product};
          if (offer) s.schedule=tfgTransferredSchedule_(offer,p);
          output.setValues([['setup',JSON.stringify(s),'']]);
          SpreadsheetApp.flush();
        }
        const expected=s.migration?'MIGRATE':s.schedule?.initial ? 'ENROLL' : s.rateReview ? 'TRANSFER' : 'START';
        if (command!=='STOP' && stripeEmail_(s.email)!==email) throw Error('Email changed');
        if (s.mode !== mode || ![expected,'STOP'].includes(command) ||
            (command!=='STOP' && product!==(s.product||'MEMBERSHIP')))
          throw Error('Contract mismatch');
        s.stop = command === 'STOP';
        // A member may schedule withdrawal after the last month was paid.
        // Close before any invitation, rate-change notice or membership hold.
        if (!s.intent && s.schedule?.lastMonth && !tfgInstallment_(s)) {
          output.setValues([['stopped',JSON.stringify(s),'']]);
          continue;
        }
        if (!s.stop && (['expired','review','authentication'].includes(status) ||
            (status === 'retry' && s.retry?.date > today) ||
            (status === 'rateReady' && s.due > today) ||
            (status === 'active' && s.due > today && (!rates.length ||
              !tfgRevisionDue_(s,rates,today))))) continue;
        const firstTransfer=!s.stop && s.migration && !s.receipts.length;
        if (firstTransfer && !s.intent) {
          if (status==='waiting' && s.sent && !s.method && s.due>today && s.migration.nextPoll>Date.now()) continue;
          if (!s.method && !s.sent && s.due>today) {
            // Reserve quota for links already issued on a previous tick.
            if (invitesLeft===undefined) {
              remainingMail=MailApp.getRemainingDailyQuota();
              invitesLeft=remainingMail-rows.filter(r=>r[4]==='MIGRATE' && r[5]==='invite').length;
            }
            if (s.session ? remainingMail<=0 : invitesLeft<=0) {
              if (status!=='quota' || error) output.setValues([['quota',json,'']]);
              continue;
            }
            if (s.session) remainingMail--;
            else if (s.customer) invitesLeft--;
          }
          if (!transferMembers) transferMembers=tfgTransferMembers_(p,today);
          if (!transferMembers.get(email)) throw Error('Transfer member');
        }
        if (!s.stop && !s.intent && !master) master=stripeMasterIndex_(p);
        if (!s.stop && !s.intent && (stripeConflict_(rows,i,email,product,agreements) || !stripeTfgActive_(s,p,master))) {
          output.setValues([['hold',JSON.stringify(s),'メール・同種契約の重複・在籍状態・支払方法を確認してください']]);
          continue;
        }
        // Actions that send a link or take payment must use the current
        // address, command and agreement, even if the sheet changed mid-run.
        const verifyRecipient=()=>{
          if (!stripeTfgActive_(s,p)) throw Error('Check TFG membership');
          const fresh=sheet.getDataRange().getValues();
          const current=fresh[i];
          if (!current || stripeEmail_(current[1])!==email) throw Error('Email changed');
          if (current[4]!==command || current[5]!==status || current[6]!==json ||
              (current[8]||'MEMBERSHIP')!==product || stripeConflict_(fresh,i,email,product))
            throw Error('Stopped');
          if (firstTransfer) {
            tfgTransferBound_(s,current,tfgDraftRead_(book));
            if (!tfgTransferMembers_(p,today).get(email)) throw Error('Transfer member');
          }
          if (p.getProperty('ANAUTS_STRIPE_MODE')!==mode ||
              !stripeRecipientAllowed_(mode,email,p.getProperty('ANAUTS_STRIPE_TEST_EMAIL')))
            throw Error('Email recipient mismatch');
        };
        const request = (path, fields, key) => {
          if (path.endsWith('/confirm')) verifyRecipient();
          return stripeRequest_(path, fields, key, mode);
        };
        const notify=(to,subject,body)=>{
          if (stripeEmail_(to)!==email) throw Error('Email recipient mismatch');
          verifyRecipient();
          MailApp.sendEmail(email,(mode==='test'?'【テスト】':'')+subject,body);
        };
        const next = (rates.length && tfgPrepareRevision_(s,rates,today,request,notify)) ||
          stripeStep_(s,today,request,notify);
        output.setValues([[next,JSON.stringify(s),'']]);
        SpreadsheetApp.flush();
      } catch (e) {
        const messages={
          'Panda draft':'月額パンダの移行下書きがあります。二重登録を防ぐため案内を保留しました',
          'Transfer changed':'移行承認・元の下書き・初回条件を確認してください',
          'Transfer member':'会員状態・未払金・休退会届を確認してください',
          'Unbound draft':'旧形式の下書きです。B列の登録メールを確認し、IMPORT で再読込してください',
          'Invalid email':'B列に登録メールアドレスを入力してください',
          'Email changed':'契約時のメールと異なります。本人確認が必要です',
          'TFG rate mismatch':'料金表と入会計算書の月会費が不一致',
          'Check TFG membership':'登録メールの重複・在籍状態・支払方法を確認してください'
        };
        const message=messages[e.message] || (/^Stripe HTTP \d+$/.test(e.message)?e.message:'Check contract/configuration or retry');
        if (error !== message) sheet.getRange(i+1,8).setValue(message);
      }
    }
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function stripeReport_(rows, month) {
  const totals = new Map([[month, {count:0, yen:0}]]);
  const counts = new Map();
  let issues = 0;
  for (const row of rows.slice(1)) {
    const status = String(row[5] || '');
    if ((!status || status==='draft') && !row[7]) continue;
    let problem = !!row[7] || ['authentication','review','expired','hold'].includes(status);
    if (/^[a-z]+$/.test(status)) counts.set(status,(counts.get(status)||0)+1);
    try {
      const s = JSON.parse(row[6]);
      for (const receipt of s.receipts) {
        const period = receipt.date.slice(0,7);
        if (!/^\d{4}-\d\d$/.test(period) || !Number.isInteger(s.amount)) throw Error('Invalid receipt');
        const total = totals.get(period) || {count:0, yen:0};
        total.count++;
        total.yen += receipt.amount ?? s.amount;
        totals.set(period,total);
      }
    } catch (_) { problem = true; }
    if (problem) issues++;
  }
  return [['請求対象月','決済成功件数','決済額（円・返金控除前）'],
    ...Array.from(totals.keys()).sort().reverse().map(m=>[m,totals.get(m).count,totals.get(m).yen]),
    ['状態','契約件数',''],...Array.from(counts,([status,count])=>[status,count,'']),
    ['要確認（重複除外）',issues,'']];
}

function refreshAnautsStripeReport_() {
  const p = PropertiesService.getScriptProperties();
  const book = SpreadsheetApp.openById(p.getProperty('ANAUTS_PAYMENT_BOOK'));
  const rows = book.getSheetByName('StripeContracts').getDataRange().getValues();
  const report = stripeReport_(rows,Utilities.formatDate(new Date(),'Asia/Tokyo','yyyy-MM'));
  const sheet = book.getSheetByName('StripeReport') || book.insertSheet('StripeReport');
  const old = sheet.getLastRow();
  sheet.getRange(1,1,report.length,3).setValues(report);
  if (old > report.length) sheet.getRange(report.length+1,1,old-report.length,3).clearContent();
  sheet.setFrozenRows(1);
  sheet.setColumnWidths(1,3,220);
}
