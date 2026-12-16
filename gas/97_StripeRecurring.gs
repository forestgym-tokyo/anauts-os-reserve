/** Private time trigger only. Dedicated restricted spreadsheet, no public API. */
function stripeRequest_(path, fields, key) {
  const props = PropertiesService.getScriptProperties();
  const secret = props.getProperty('ANAUTS_STRIPE_KEY') || '';
  const live = props.getProperty('ANAUTS_STRIPE_MODE') === 'live';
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

function stripeNextMonth_(date, anchor) {
  const [year, month] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(anchor, last))).toISOString().slice(0, 10);
}

function stripeStep_(s, today, api, notify) {
  const key = 'anauts-' + s.id + '-' + s.due;
  if (s.stop && !s.intent) return 'stopped';
  if (!s.customer) {
    s.customer = api('customers', {email:s.email}, key + '-customer').id;
    return 'setup';
  }
  if (!s.session) {
    s.terms = '毎月' + s.anchor + '日（該当日がない月は月末）に' + s.amount +
      '円を登録カードから自動決済します。初回は' + s.due + 'です。解約条件は利用規約をご確認ください。';
    const session = api('checkout/sessions', {
      mode:'setup', customer:s.customer, currency:'jpy', 'payment_method_types[0]':'card',
      success_url:s.returnUrl, cancel_url:s.returnUrl,
      'consent_collection[terms_of_service]':'required',
      'custom_text[terms_of_service_acceptance][message]':s.terms
    }, key + '-setup');
    s.session = session.id;
    s.url = session.url;
    return 'invite';
  }
  if (!s.method) {
    const session = api('checkout/sessions/' + s.session + '?expand[]=setup_intent');
    if (session.status === 'expired' || today > s.due) return 'expired';
    if (session.status !== 'complete') {
      if (!s.sent) {
        notify(s.email, '継続課金のカード登録', s.terms + '\n' + s.url);
        s.sent = true;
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
    return 'active';
  }
  if (!s.intent) {
    if (today < s.due) return 'active';
    if (today > s.due) return 'review';
    // Persist the unconfirmed ID before any request capable of moving money.
    s.intent = api('payment_intents', {
      amount:String(s.amount), currency:'jpy', customer:s.customer, payment_method:s.method,
      'payment_method_types[0]':'card', 'metadata[contract]':s.id, 'metadata[due]':s.due
    }, key + '-create').id;
    return 'prepared';
  }
  const pi = api('payment_intents/' + s.intent);
  if (pi.customer !== s.customer || pi.amount !== s.amount || pi.currency !== 'jpy' ||
      pi.metadata.contract !== s.id || pi.metadata.due !== s.due) return 'review';
  if (pi.status === 'succeeded' && pi.amount_received === s.amount) {
    s.receipts.push({date:s.due, intent:s.intent});
    delete s.intent;
    s.due = stripeNextMonth_(s.due, s.anchor);
    return s.stop ? 'stopped' : 'active';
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
  return pi.status === 'requires_action' ? 'authentication' : 'review';
}

function runAnautsRecurring_() {
  const p = PropertiesService.getScriptProperties();
  const book = SpreadsheetApp.openById(p.getProperty('ANAUTS_PAYMENT_BOOK'));
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const sheet = book.getSheetByName('StripeContracts');
    if (!sheet) {
      book.insertSheet('StripeContracts').appendRow(['member','email','JPY','first_date','command','status','state','error']);
      return;
    }
    const rows = sheet.getDataRange().getValues();
    const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
    const start = Date.now();
    const count = rows.length - 1;
    const cursor = Number(p.getProperty('ANAUTS_CURSOR') || 0);
    for (let n = 0; n < count; n++) {
      const i = (cursor + n) % count + 1;
      if (Date.now() - start > 45000) {
        p.setProperty('ANAUTS_CURSOR', String(i - 1));
        break;
      }
      const [member,email,amount,first,command,status,json,error] = rows[i];
      if (!command || status === 'stopped') continue;
      const output = sheet.getRange(i + 1, 6, 1, 3);
      try {
        let s = json && JSON.parse(json);
        const mode = p.getProperty('ANAUTS_STRIPE_MODE');
        if (!s) {
          const due = first instanceof Date ? Utilities.formatDate(first,'Asia/Tokyo','yyyy-MM-dd') : String(first);
          const returnUrl = p.getProperty('ANAUTS_RETURN_URL') || '';
          if (command !== 'START' || status || !member || !/^\S+@[^,;\s]+$/.test(email) ||
              !Number.isInteger(amount) || amount < 50 || amount > 99999999 ||
              !/^\d{4}-\d\d-\d\d$/.test(due) || new Date(due).toISOString().slice(0,10) !== due ||
              due < today || !returnUrl.startsWith('https://') || !['test','live'].includes(mode) ||
              rows.slice(1).some((r,j) => j+1 !== i && String(r[0]).trim() === String(member).trim() && r[5] !== 'stopped'))
            throw Error('Invalid or duplicate contract');
          s = {id:Utilities.getUuid(),member,email,amount,due,anchor:Number(due.slice(-2)),returnUrl,mode,receipts:[]};
          output.setValues([['setup',JSON.stringify(s),'']]);
          SpreadsheetApp.flush();
        }
        if (s.mode !== mode || s.member !== member || !['START','STOP'].includes(command))
          throw Error('Contract mismatch');
        s.stop = command === 'STOP';
        if (!s.stop && (['expired','review','authentication'].includes(status) ||
            (status === 'active' && s.due > today))) continue;
        const request = (path, fields, key) => {
          if (path.endsWith('/confirm') && sheet.getRange(i+1,5).getValue() !== 'START') throw Error('Stopped');
          return stripeRequest_(path, fields, key);
        };
        const next = stripeStep_(s,today,request,(to,subject,body)=>MailApp.sendEmail(to,subject,body));
        output.setValues([[next,JSON.stringify(s),'']]);
        SpreadsheetApp.flush();
      } catch (e) {
        const message = /^Stripe HTTP \d+$/.test(e.message) ? e.message : 'Check contract/configuration or retry';
        if (error !== message) sheet.getRange(i+1,8).setValue(message);
      }
    }
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}
