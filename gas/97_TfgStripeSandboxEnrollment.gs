const TFG_STRIPE_SANDBOX_REGISTRATIONS_ = {
  name: "TFG_Stripe_Test_Registrations",
  columns: ["id", "identity", "quote", "scheduleJson", "customerId", "sessionId", "paymentMethodId", "consentVersion", "verifiedAt"]
};
const TFG_STRIPE_SANDBOX_CHARGES_ = {
  name: "TFG_Stripe_Test_Charges",
  columns: ["id", "registrationId", "customerId", "paymentMethodId", "kind", "period", "label", "due_date", "amount", "state", "intentId", "updatedAt"]
};
const TFG_STRIPE_SANDBOX_CONSENT_VERSION_ = "tfg-stripe-sandbox-v1";

function tfgStripeSandboxRequest_(action, body) {
  if (action === "getTfgStripeEnrollmentAvailability") return successResponse({enabled: tfgStripeSandboxEnabled_()});
  const checking = action === "checkTfgStripeEnrollment";
  if (!checking && action !== "prepareTfgStripeEnrollment") throw new Error("Stripeテスト受付の操作が不明です。");
  const config = tfgStripeSandboxConfig_();
  if (!config) throw new Error("Stripeテスト受付は無効です。");
  if (body.payment_method !== "card") throw new Error("Stripeテスト受付はカード入会専用です。");

  const visitor = getTourCompletionApplicant_(body);
  if (checking && !tfgStripeChargeIsoDate_(body.created_date)) throw new Error("入会計算書の作成日を確認してください。");
  const quoteDate = checking ? new Date(body.created_date + "T12:00:00+09:00") : undefined;
  const selection = validateTourCompletionSelection_(body, quoteDate, false);
  const schedule = tfgStripeSandboxChargePlan_(selection);
  const email = String(visitor.customerEmail).toLowerCase();
  const identity = tfgStripeSandboxHash_([visitor.reservationId, visitor.enrollmentType,
    visitor.enrollmentType === "SELF" ? visitor.guestIndex : email]);
  const quote = tfgStripeSandboxHash_([TFG_STRIPE_SANDBOX_CONSENT_VERSION_, visitor.customerName, email,
    visitor.customerPhone, visitor.customerAddress, body.plan_code, body.benefit_code || "", selection.fields, schedule]);

  const result = tfgStripeSandboxWithLock_(() => {
    const book = tfgStripeSandboxBook_(config);
    const registrations = tfgStripeSandboxSheet_(book, TFG_STRIPE_SANDBOX_REGISTRATIONS_);
    const rows = tfgStripeSandboxRows_(registrations, TFG_STRIPE_SANDBOX_REGISTRATIONS_);
    const matches = rows.filter(row => row.identity === identity);
    if (matches.length > 1) throw new Error("Stripeテスト入会の台帳に重複があります。");
    const row = matches[0];

    if (checking) {
      if (!row || row.id !== body.registration_id || row.quote !== quote || !row.sessionId) {
        throw new Error("Stripeテスト登録の内容が変わりました。カード登録を開き直してください。");
      }
      return tfgStripeSandboxCheckRegistration_(config, book, registrations, row);
    }

    if (row && row.sessionId) {
      const current = tfgStripeSandboxCheckRegistration_(config, book, registrations, row);
      if (current.status === "complete" || (row.quote === quote && current.status !== "expired")) return current;
      if (current.status === "processing") throw new Error("前回のStripeテストカード登録を処理中です。時間をおいて再度ご確認ください。");
    }

    const registration = row && row.quote === quote && !row.sessionId ? row : {
      rowNumber: row ? row.rowNumber : registrations.getLastRow() + 1,
      id: Utilities.getUuid(), identity, quote, scheduleJson: JSON.stringify(schedule),
      consentVersion: TFG_STRIPE_SANDBOX_CONSENT_VERSION_
    };
    if (registration !== row) {
      tfgStripeSandboxWriteRow_(registrations, TFG_STRIPE_SANDBOX_REGISTRATIONS_, registration);
    }
    if (!registration.customerId) {
      registration.customerId = tfgStripeCreateCustomer_(config, registration.id).id;
      tfgStripeSandboxWriteRow_(registrations, TFG_STRIPE_SANDBOX_REGISTRATIONS_, registration);
    }
    const session = tfgStripeCreateSetup_(config, registration.id, registration.customerId, schedule);
    registration.sessionId = session.id;
    tfgStripeSandboxWriteRow_(registrations, TFG_STRIPE_SANDBOX_REGISTRATIONS_, registration);
    return {registration_id: registration.id, status: "pending", url: session.url};
  });
  return successResponse(result);
}

function tfgStripeSandboxCheckRegistration_(config, book, sheet, registration) {
  if (registration.paymentMethodId) return tfgStripeSandboxCompleteRegistration_(book, registration);
  const result = tfgStripeCheckSetup_(config, registration.id, registration.customerId, registration.sessionId);
  if (result.status !== "complete") {
    return {registration_id: registration.id, status: result.status, ...(result.url ? {url: result.url} : {})};
  }
  if (!/^pm_[A-Za-z0-9]+$/.test(String(result.paymentMethodId || ""))) {
    throw new Error("Stripeテストカードの登録結果を確認できません。");
  }
  registration.paymentMethodId = result.paymentMethodId;
  registration.verifiedAt = new Date().toISOString();
  tfgStripeSandboxWriteRow_(sheet, TFG_STRIPE_SANDBOX_REGISTRATIONS_, registration);
  return tfgStripeSandboxCompleteRegistration_(book, registration);
}

function tfgStripeSandboxCompleteRegistration_(book, registration) {
  const schedule = JSON.parse(registration.scheduleJson);
  const sheet = tfgStripeSandboxSheet_(book, TFG_STRIPE_SANDBOX_CHARGES_);
  const existing = tfgStripeSandboxRows_(sheet, TFG_STRIPE_SANDBOX_CHARGES_)
    .filter(row => row.registrationId === registration.id);
  const charges = schedule.map(item => ({
    ...item, id: tfgStripeSandboxChargeId_(registration.id, item), registrationId: registration.id,
    customerId: registration.customerId, paymentMethodId: registration.paymentMethodId,
    state: item.amount === 0 ? "WAIVED" : "SCHEDULED", updatedAt: new Date().toISOString()
  }));
  const byId = new Map(charges.map(charge => [charge.id, charge]));
  const fields = ["customerId", "paymentMethodId", "kind", "period", "label", "due_date", "amount"];
  const known = new Set();
  for (const row of existing) {
    const expected = byId.get(row.id);
    if (!expected || known.has(row.id) || fields.some(field => row[field] !== expected[field])) {
      throw new Error("Stripeテスト請求の台帳が入会時の計算と一致しません。");
    }
    known.add(row.id);
  }
  const missing = charges.filter(charge => !known.has(charge.id));
  if (missing.length) {
    const columns = TFG_STRIPE_SANDBOX_CHARGES_.columns;
    const nextRow = sheet.getLastRow() + 1;
    // Keep the period, label and due date as text in Sheets.
    sheet.getRange(nextRow, columns.indexOf("period") + 1, missing.length, 3).setNumberFormat("@");
    sheet.getRange(nextRow, 1, missing.length, columns.length)
      .setValues(missing.map(charge => columns.map(field => charge[field] ?? "")));
    SpreadsheetApp.flush();
  }
  return {registration_id: registration.id, status: "complete", billing_preview: schedule};
}

function tfgStripeSandboxHash_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(value), Utilities.Charset.UTF_8)
    .map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
}

function tfgStripeSandboxWithLock_(step) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    return step();
  } finally {
    lock.releaseLock();
  }
}

function tfgStripeSandboxBook_(config) {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (config.spreadsheetId === TOUR_JOIN_MASTER_SPREADSHEET_ID || (active && active.getId() === config.spreadsheetId)) {
    throw new Error("Stripeテスト専用の別スプレッドシートを指定してください。");
  }
  return SpreadsheetApp.openById(config.spreadsheetId);
}

function tfgStripeSandboxSheet_(book, schema) {
  const sheet = book.getSheetByName(schema.name) || book.insertSheet(schema.name);
  if (!sheet.getLastRow()) {
    const {columns} = schema;
    sheet.getRange(1, 1, 1, columns.length).setValues([columns]);
    SpreadsheetApp.flush();
  }
  const headings = sheet.getRange(1, 1, 1, schema.columns.length).getValues()[0];
  if (sheet.getLastColumn() !== schema.columns.length || headings.some((field, i) => field !== schema.columns[i])) {
    throw new Error("Stripeテスト台帳のヘッダーを確認してください。");
  }
  return sheet;
}

function tfgStripeSandboxRows_(sheet, schema) {
  const count = sheet.getLastRow() - 1;
  if (count === 0) return [];
  return sheet.getRange(2, 1, count, schema.columns.length).getValues().map((values, index) => ({
    rowNumber: index + 2, ...Object.fromEntries(schema.columns.map((field, i) => [field, values[i]]))
  }));
}

function tfgStripeSandboxWriteRow_(sheet, schema, row) {
  sheet.getRange(row.rowNumber, 1, 1, schema.columns.length)
    .setValues([schema.columns.map(field => row[field] ?? "")]);
  SpreadsheetApp.flush();
}

function tfgStripeSandboxWithChargeRows_(config, step) {
  return tfgStripeSandboxWithLock_(() => {
    const sheet = tfgStripeSandboxSheet_(tfgStripeSandboxBook_(config), TFG_STRIPE_SANDBOX_CHARGES_);
    return step(sheet, tfgStripeSandboxRows_(sheet, TFG_STRIPE_SANDBOX_CHARGES_));
  });
}

function tfgStripeSandboxWriteCharge_(sheet, row) {
  tfgStripeSandboxWriteRow_(sheet, TFG_STRIPE_SANDBOX_CHARGES_, row);
}
