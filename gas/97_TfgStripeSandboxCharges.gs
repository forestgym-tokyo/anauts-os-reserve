/** Test charges for the amounts and dates already confirmed in the TFG enrollment quote. */
function tfgStripeSandboxChargePlan_(selection) {
  const {created, start} = selection.fields;
  if (selection.payment !== "card" || !tfgStripeChargeIsoDate_(created) ||
      !tfgStripeChargeIsoDate_(start) || start < created) {
    throw new Error("カード入会の請求予定を確認できません。");
  }

  const rows = selection.result.rows;
  const initial = rows[selection.planInfo.campaign ? 15 : 14];
  if (!initial || !Number.isSafeInteger(initial[1]) || initial[1] < 0 ||
      (initial[1] > 0 && initial[2] !== created)) {
    throw new Error("初期費用の請求予定を確認できません。");
  }

  const items = [{kind: "initial", period: created.slice(0, 7), label: "初期費用", due_date: created, amount: initial[1]}];
  const [year, month] = start.split("-").map(Number);
  for (const rowIndex of [22, 23, 24]) {
    const row = rows[rowIndex];
    if (rowIndex === 24 && Array.isArray(row) && row.length === 0) continue;
    if (!Array.isArray(row)) throw new Error("会費の請求予定を確認できません。");

    const [label, amount, dueDate] = row;
    const period = new Date(Date.UTC(year, month - 1 + rowIndex - 22, 1)).toISOString().slice(0, 7);
    const expectedLabel = Number(period.slice(5, 7)) + "月会費";
    if (String(label).trim() !== expectedLabel || !Number.isSafeInteger(amount) || amount < 0 ||
        !tfgStripeChargeIsoDate_(dueDate) || dueDate < created) {
      throw new Error("会費の請求予定を確認できません。");
    }
    items.push({kind: "dues", period, label: expectedLabel, due_date: dueDate, amount});
  }
  return items;
}

function tfgStripeChargeIsoDate_(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function tfgStripeSandboxChargeId_(registrationId, item) {
  if (typeof registrationId !== "string" || !/^[A-Za-z0-9_-]{1,65}$/.test(registrationId) ||
      !["initial", "dues"].includes(item.kind) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(item.period)) {
    throw new Error("テスト請求の識別子を確認できません。");
  }
  return [registrationId, item.kind, item.period].join("-");
}

/** Manually run one due sandbox charge as the deployment owner. */
function runTfgStripeSandboxDueCharges() {
  const operator = Session.getActiveUser().getEmail();
  // The main web app executes as its deployer and also serves public HTML Service pages.
  if (!operator || operator !== Session.getEffectiveUser().getEmail()) {
    throw new Error("テスト決済はデプロイ所有者のみ実行できます。");
  }
  return runTfgStripeSandboxDueCharges_();
}

function runTfgStripeSandboxDueCharges_() {
  const config = tfgStripeSandboxConfig_();
  if (!config) return {processed: 0, status: "disabled"};
  const today = Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM-dd");
  return tfgStripeSandboxWithChargeRows_(config, (sheet, rows) => {
    const due = rows.filter(row => ["SCHEDULED", "INTENT_READY", "PROCESSING"].includes(row.state) &&
      tfgStripeChargeIsoDate_(row.due_date) && row.due_date <= today);
    // Reconcile ongoing payments after entries that can still progress to confirmation.
    due.sort((a, b) => Number(a.state === "PROCESSING") - Number(b.state === "PROCESSING") ||
      a.due_date.localeCompare(b.due_date) || a.rowNumber - b.rowNumber);
    const charge = due[0];
    if (!charge) return {processed: 0, status: "idle"};
    return {processed: 1, status: tfgStripeSandboxRunCharge_(config, sheet, charge)};
  });
}

function tfgStripeSandboxRunCharge_(config, sheet, charge) {
  if (tfgStripeSandboxChargeId_(charge.registrationId, charge) !== charge.id ||
      !Number.isSafeInteger(charge.amount) || charge.amount < 0 ||
      (charge.state !== "SCHEDULED" && !charge.intentId)) {
    throw new Error("テスト請求台帳の行を確認してください。");
  }

  if (charge.amount === 0 && !charge.intentId) {
    return tfgStripeSandboxSaveChargeState_(sheet, charge, "WAIVED", "").state;
  }
  if (charge.amount === 0) throw new Error("0円請求に決済IDが登録されています。");

  let intent;
  if (charge.intentId) {
    intent = tfgStripeGetPayment_(config, charge, charge.intentId);
  } else {
    intent = tfgStripeCreatePayment_(config, charge);
    // Save and flush the unconfirmed Intent before a call that could collect payment.
    charge = tfgStripeSandboxSaveChargeState_(sheet, charge, "INTENT_READY", intent.id);
  }

  let status = tfgStripeSandboxPaymentState_(intent, charge.state);
  if (status === "INTENT_READY") {
    intent = tfgStripeConfirmPayment_(config, charge, charge.intentId);
    status = tfgStripeSandboxPaymentState_(intent, charge.state);
  }
  return tfgStripeSandboxSaveChargeState_(sheet, charge, status, charge.intentId).state;
}

function tfgStripeSandboxSaveChargeState_(sheet, charge, state, intentId) {
  const updated = {...charge, state, intentId, updatedAt: new Date().toISOString()};
  tfgStripeSandboxWriteCharge_(sheet, updated);
  return updated;
}

function tfgStripeSandboxPaymentState_(intent, previousState) {
  if (intent.last_payment_error && intent.last_payment_error.code === "authentication_required") {
    return "REQUIRES_ACTION";
  }
  if (intent.status === "requires_confirmation") {
    return previousState === "PROCESSING" ? "PROCESSING" : "INTENT_READY";
  }
  const states = {
    succeeded: "PAID",
    processing: "PROCESSING",
    requires_action: "REQUIRES_ACTION",
    requires_payment_method: "FAILED",
    canceled: "CANCELED"
  };
  if (!Object.prototype.hasOwnProperty.call(states, intent.status)) {
    throw new Error("テスト決済の状態を確認できません。Stripeの決済履歴をご確認ください。");
  }
  return states[intent.status];
}
