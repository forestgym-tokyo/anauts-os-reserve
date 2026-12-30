/** Stripe Payments adapter for the isolated TFG enrollment sandbox. */
const TFG_STRIPE_API_VERSION = "2025-02-24.acacia";
const TFG_STRIPE_TEST_KEY = /^(?:sk|rk)_test_[a-zA-Z0-9_]+$/;
const TFG_STRIPE_RETURN_URL = /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?:\/[a-z0-9._~/%-]*)?$/i;
const TFG_STRIPE_CHECKOUT_URL = /^https:\/\/checkout\.stripe\.com\/[^\s\\]+$/;
const TFG_STRIPE_PAYMENT_STATUSES = [
  "requires_payment_method", "requires_confirmation", "requires_action", "processing", "canceled", "succeeded"
];

function tfgStripeSandboxEnabled_() {
  return PropertiesService.getScriptProperties().getProperty("TFG_STRIPE_SANDBOX_ENABLED") === "true";
}

function tfgStripeSandboxConfig_() {
  if (!tfgStripeSandboxEnabled_()) return null;
  const properties = PropertiesService.getScriptProperties();
  const key = String(properties.getProperty("TFG_STRIPE_SANDBOX_SECRET_KEY") || "").trim();
  const spreadsheetId = String(properties.getProperty("TFG_STRIPE_SANDBOX_SPREADSHEET_ID") || "").trim();
  const returnUrl = String(properties.getProperty("TFG_STRIPE_SANDBOX_RETURN_URL") || "").trim();
  if (!TFG_STRIPE_TEST_KEY.test(key) || !/^[a-zA-Z0-9_-]+$/.test(spreadsheetId) || !TFG_STRIPE_RETURN_URL.test(returnUrl)) {
    throw new Error("Stripeテスト環境の設定を確認してください。");
  }
  return {key, spreadsheetId, returnUrl};
}

function tfgStripeCreateCustomer_(config, registrationId) {
  tfgStripeRequireReference_(registrationId);
  const customer = tfgStripeRequest_(config, "/customers", {
    "metadata[tfg_registration_id]": registrationId
  }, "tfg-sandbox-customer:" + registrationId);
  if (!tfgStripeIsResource_(customer, "customer", /^cus_[a-zA-Z0-9]+$/) ||
      !customer.metadata || customer.metadata.tfg_registration_id !== registrationId) {
    throw tfgStripeResponseError_();
  }
  return {id: customer.id};
}

function tfgStripeCreateSetup_(config, registrationId, customerId, schedule) {
  tfgStripeRequireReference_(registrationId);
  tfgStripeRequireId_(customerId, /^cus_[a-zA-Z0-9]+$/);
  if (!config || !TFG_STRIPE_RETURN_URL.test(config.returnUrl)) {
    throw new Error("Stripeテスト環境の戻り先を確認してください。");
  }
  const session = tfgStripeRequest_(config, "/checkout/sessions", {
    mode: "setup",
    ui_mode: "hosted",
    locale: "ja",
    currency: "jpy",
    customer: customerId,
    client_reference_id: registrationId,
    "payment_method_types[0]": "card",
    success_url: config.returnUrl,
    cancel_url: config.returnUrl,
    "consent_collection[terms_of_service]": "required",
    "custom_text[submit][message]": tfgStripeSetupConsentText_(schedule),
    "setup_intent_data[metadata][tfg_registration_id]": registrationId
  }, "tfg-sandbox-setup:" + registrationId);
  tfgStripeRequireSession_(session, registrationId, customerId);
  if (session.status !== "open" || !TFG_STRIPE_CHECKOUT_URL.test(session.url)) throw tfgStripeResponseError_();
  return {id: session.id, url: session.url};
}

function tfgStripeCheckSetup_(config, registrationId, customerId, sessionId) {
  tfgStripeRequireReference_(registrationId);
  tfgStripeRequireId_(customerId, /^cus_[a-zA-Z0-9]+$/);
  tfgStripeRequireId_(sessionId, /^cs_test_[a-zA-Z0-9]+$/);
  const session = tfgStripeRequest_(config, "/checkout/sessions/" + sessionId);
  tfgStripeRequireSession_(session, registrationId, customerId);
  if (session.id !== sessionId) throw tfgStripeResponseError_();
  if (session.status === "expired") return {status: "expired"};
  if (session.status === "open") {
    if (!TFG_STRIPE_CHECKOUT_URL.test(session.url)) throw tfgStripeResponseError_();
    return {status: "pending", url: session.url};
  }
  if (session.status !== "complete" || !session.consent || session.consent.terms_of_service !== "accepted") {
    throw tfgStripeResponseError_();
  }

  const setupIntentId = session.setup_intent;
  if (typeof setupIntentId !== "string" || !/^seti_[a-zA-Z0-9]+$/.test(setupIntentId)) throw tfgStripeResponseError_();
  const setup = tfgStripeRequest_(config, "/setup_intents/" + setupIntentId);
  // Checkout creates its SetupIntent with Stripe's default off-session usage.
  if (!tfgStripeIsResource_(setup, "setup_intent", /^seti_[a-zA-Z0-9]+$/) ||
      setup.id !== setupIntentId || setup.customer !== customerId || setup.usage !== "off_session" ||
      !setup.metadata || setup.metadata.tfg_registration_id !== registrationId) {
    throw tfgStripeResponseError_();
  }
  if (setup.status === "processing") return {status: "processing"};
  if (["requires_payment_method", "requires_confirmation", "requires_action"].includes(setup.status)) return {status: "pending"};
  if (setup.status !== "succeeded" || typeof setup.payment_method !== "string" || !/^pm_[a-zA-Z0-9]+$/.test(setup.payment_method)) {
    throw tfgStripeResponseError_();
  }
  return {status: "complete", paymentMethodId: setup.payment_method};
}

function tfgStripeCreatePayment_(config, charge) {
  tfgStripeRequireCharge_(charge);
  const intent = tfgStripeRequest_(config, "/payment_intents", {
    amount: charge.amount,
    currency: "jpy",
    customer: charge.customerId,
    payment_method: charge.paymentMethodId,
    "payment_method_types[0]": "card",
    "metadata[tfg_charge_id]": charge.id,
    confirm: false
  }, "tfg-sandbox-create-payment:" + charge.id);
  const verified = tfgStripeValidatePayment_(intent, charge);
  if (verified.status !== "requires_confirmation" || verified.amount_received !== 0) throw tfgStripeResponseError_();
  return verified;
}

function tfgStripeConfirmPayment_(config, charge, intentId) {
  tfgStripeRequireCharge_(charge);
  tfgStripeRequireId_(intentId, /^pi_[a-zA-Z0-9]+$/);
  const intent = tfgStripeRequest_(config, "/payment_intents/" + intentId + "/confirm", {
    off_session: true
  }, "tfg-sandbox-confirm-payment:" + charge.id, true);
  return tfgStripeValidatePayment_(intent, charge, intentId);
}

function tfgStripeGetPayment_(config, charge, intentId) {
  tfgStripeRequireCharge_(charge);
  tfgStripeRequireId_(intentId, /^pi_[a-zA-Z0-9]+$/);
  const intent = tfgStripeRequest_(config, "/payment_intents/" + intentId);
  return tfgStripeValidatePayment_(intent, charge, intentId);
}

function tfgStripeSetupConsentText_(schedule) {
  if (!Array.isArray(schedule) || !schedule.length) throw new Error("決済予定の明細を確認してください。");
  const lines = schedule.map(item => {
    if (!item || typeof item.label !== "string" || !/^[^\x00-\x1f<>\[\]]{1,80}$/.test(item.label) ||
        typeof item.due_date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.due_date) ||
        !Number.isSafeInteger(item.amount) || item.amount < 0) {
      throw new Error("決済予定の明細を確認してください。");
    }
    return item.due_date.replace(/-/g, "/") + "　" + item.label + "　" + item.amount.toLocaleString("ja-JP") + "円";
  });
  const text = "Stripeテスト環境です。テストカードを使用してください。実際の請求は発生しません。" +
    "カード登録に同意すると、以下の決済予定と以後の月会費にカードを使用します。" +
    "通常の月会費は利用月の前月27日に、入会計算書に記載の金額で自動決済します。退会・自動決済の停止はジムまでお申し出ください。\n\n" + lines.join("\n");
  if (text.length > 1200) throw new Error("決済予定の明細を確認してください。");
  return text;
}

function tfgStripeRequireReference_(value) {
  tfgStripeRequireId_(value, /^[a-zA-Z0-9_.:-]{1,120}$/);
}

function tfgStripeRequireId_(value, pattern) {
  if (typeof value !== "string" || !pattern.test(value)) throw new Error("Stripeテスト環境の処理番号を確認してください。");
}

function tfgStripeRequireCharge_(charge) {
  if (!charge || !Number.isSafeInteger(charge.amount) || charge.amount <= 0) throw new Error("請求金額を確認してください。");
  tfgStripeRequireReference_(charge.id);
  tfgStripeRequireId_(charge.customerId, /^cus_[a-zA-Z0-9]+$/);
  tfgStripeRequireId_(charge.paymentMethodId, /^pm_[a-zA-Z0-9]+$/);
}

function tfgStripeIsResource_(value, object, idPattern) {
  return !!value && value.object === object && value.livemode === false && typeof value.id === "string" && idPattern.test(value.id);
}

function tfgStripeRequireSession_(session, registrationId, customerId) {
  if (!tfgStripeIsResource_(session, "checkout.session", /^cs_test_[a-zA-Z0-9]+$/) ||
      session.mode !== "setup" || session.customer !== customerId || session.client_reference_id !== registrationId) {
    throw tfgStripeResponseError_();
  }
}

function tfgStripeValidatePayment_(intent, charge, intentId) {
  if (!tfgStripeIsResource_(intent, "payment_intent", /^pi_[a-zA-Z0-9]+$/) || (intentId && intent.id !== intentId) ||
      intent.customer !== charge.customerId || intent.amount !== charge.amount || intent.currency !== "jpy" ||
      !intent.metadata || intent.metadata.tfg_charge_id !== charge.id || !TFG_STRIPE_PAYMENT_STATUSES.includes(intent.status) ||
      !Number.isSafeInteger(intent.amount_received) || intent.amount_received < 0) {
    throw tfgStripeResponseError_();
  }

  const paymentMethodWasCleared = intent.payment_method === null && ["requires_payment_method", "canceled"].includes(intent.status);
  const failedPaymentMethod = intent.last_payment_error && intent.last_payment_error.payment_method;
  if ((!paymentMethodWasCleared && intent.payment_method !== charge.paymentMethodId) ||
      (paymentMethodWasCleared && failedPaymentMethod && failedPaymentMethod.id !== charge.paymentMethodId) ||
      (intent.status === "succeeded" && intent.amount_received !== charge.amount)) {
    throw tfgStripeResponseError_();
  }

  const code = intent.last_payment_error && intent.last_payment_error.code;
  // Restrict what can reach the caller, especially client_secret and provider error messages.
  return {
    id: intent.id,
    object: intent.object,
    livemode: intent.livemode,
    customer: intent.customer,
    payment_method: intent.payment_method,
    amount: intent.amount,
    amount_received: intent.amount_received,
    currency: intent.currency,
    metadata: {tfg_charge_id: charge.id},
    status: intent.status,
    last_payment_error: typeof code === "string" && /^[a-z0-9_]{1,80}$/.test(code) ? {code} : null
  };
}

function tfgStripeRequest_(config, path, fields, idempotencyKey, acceptPaymentIntentError = false) {
  if (!config || !TFG_STRIPE_TEST_KEY.test(config.key)) throw new Error("Stripeテスト環境の設定を確認してください。");
  const options = {
    method: fields ? "post" : "get",
    headers: {Authorization: "Bearer " + config.key, "Stripe-Version": TFG_STRIPE_API_VERSION},
    followRedirects: false,
    muteHttpExceptions: true
  };
  if (fields) {
    options.headers["Idempotency-Key"] = idempotencyKey;
    options.contentType = "application/x-www-form-urlencoded";
    options.payload = Object.keys(fields).map(key => encodeURIComponent(key) + "=" + encodeURIComponent(fields[key])).join("&");
  }

  let status, data;
  try {
    const response = UrlFetchApp.fetch("https://api.stripe.com/v1" + path, options);
    status = response.getResponseCode();
    data = JSON.parse(response.getContentText());
  } catch (_) {
    throw new Error("Stripeテスト環境の通信結果を確認できませんでした。時間をおいて状態を確認してください。");
  }
  if (status === 200) return data;

  const error = data && data.error;
  const recoverable = status === 402 || (status === 400 && error && error.code === "payment_intent_unexpected_state");
  if (acceptPaymentIntentError && recoverable && error && error.payment_intent) {
    const intent = error.payment_intent;
    if (error.code === "authentication_required" && (!intent.last_payment_error || !intent.last_payment_error.code)) {
      return {...intent, last_payment_error: {code: "authentication_required"}};
    }
    return intent;
  }
  throw new Error("Stripeテスト環境で処理を確認できませんでした。設定とStripeのテスト画面を確認してください。");
}

function tfgStripeResponseError_() {
  return new Error("Stripeテスト環境の応答を照合できませんでした。設定と決済状況を確認してください。");
}
