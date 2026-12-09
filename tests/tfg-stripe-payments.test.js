const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../gas/97_TfgStripePayments.gs"), "utf8");
const config = { key: "sk_test_fixture", returnUrl: "https://billing.example.test/complete" };
const registrationId = "TFG-123";
const customerId = "cus_fixture";
const intentId = "pi_fixture";
const paymentMethodId = "pm_fixture";
const charge = { id: "TFG-123:2026-12", customerId, paymentMethodId, amount: 4950 };
const setupSession = {
  id: "cs_test_fixture", object: "checkout.session", livemode: false, mode: "setup",
  customer: customerId, client_reference_id: registrationId, status: "open",
  url: "https://checkout.stripe.com/c/pay/cs_test_fixture#stub"
};
const seti = {
  id: "seti_fixture", object: "setup_intent", livemode: false, status: "succeeded",
  customer: customerId, payment_method: paymentMethodId, usage: "off_session",
  metadata: { tfg_registration_id: registrationId }
};
const payment = {
  id: intentId, object: "payment_intent", livemode: false, status: "requires_confirmation",
  customer: customerId, payment_method: paymentMethodId, amount: 4950, amount_received: 0,
  currency: "jpy", metadata: { tfg_charge_id: charge.id }, client_secret: "not-to-be-returned"
};

function fixture(responses = [], properties = {}) {
  const calls = [];
  const globals = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => properties[key] }) },
    UrlFetchApp: { fetch(url, options) {
      calls.push({ url, options });
      assert.ok(responses.length, "unexpected request");
      const [status, data] = responses.shift();
      return { getResponseCode: () => status, getContentText: () => JSON.stringify(data) };
    } }
  });
  vm.runInContext(source, globals);
  return { globals, calls };
}

function values(value) {
  // Objects created in an Apps Script VM have their own prototypes.
  return JSON.parse(JSON.stringify(value));
}

test("a live key or credential-bearing return URL fails without any Stripe request", () => {
  const props = {
    TFG_STRIPE_SANDBOX_ENABLED: "true",
    TFG_STRIPE_SANDBOX_SECRET_KEY: "rk_live_fixture",
    TFG_STRIPE_SANDBOX_SPREADSHEET_ID: "fixture_sheet",
    TFG_STRIPE_SANDBOX_RETURN_URL: config.returnUrl
  };
  const { globals, calls } = fixture([], props);
  assert.throws(() => globals.tfgStripeSandboxConfig_(), /設定/);
  assert.throws(() => globals.tfgStripeGetPayment_({ key: "sk_live_fixture" }, charge, intentId), /設定/);
  props.TFG_STRIPE_SANDBOX_SECRET_KEY = "rk_test_fixture";
  props.TFG_STRIPE_SANDBOX_RETURN_URL = "https://billing.example.test/complete?token=private";
  assert.throws(() => globals.tfgStripeSandboxConfig_(), /設定/);
  props.TFG_STRIPE_SANDBOX_RETURN_URL = config.returnUrl;
  assert.equal(globals.tfgStripeSandboxConfig_().spreadsheetId, "fixture_sheet");
  props.TFG_STRIPE_SANDBOX_ENABLED = "false";
  assert.equal(globals.tfgStripeSandboxConfig_(), null);
  assert.equal(calls.length, 0);
});

test("Checkout is card-only and shows the actual sandbox schedule for explicit consent", () => {
  const { globals, calls } = fixture([[200, setupSession]]);
  const schedule = [
    { kind: "first", period: "2026-12", label: "初月会費", due_date: "2026-12-12", amount: 3120 },
    { kind: "monthly", period: "2027-01", label: "1月会費", due_date: "2026-12-27", amount: 4950 }
  ];
  assert.deepEqual(values(globals.tfgStripeCreateSetup_(config, registrationId, customerId, schedule)), {
    id: setupSession.id, url: setupSession.url
  });
  const [{ url, options }] = calls;
  const form = new URLSearchParams(options.payload);
  assert.equal(url, "https://api.stripe.com/v1/checkout/sessions");
  assert.equal(options.followRedirects, false);
  assert.equal(form.get("mode"), "setup");
  assert.equal(form.get("payment_method_types[0]"), "card");
  assert.equal(form.get("consent_collection[terms_of_service]"), "required");
  assert.equal(form.get("setup_intent_data[metadata][tfg_registration_id]"), registrationId);
  assert.equal(form.get("success_url"), config.returnUrl);
  assert.equal(form.get("cancel_url"), config.returnUrl);
  const consent = form.get("custom_text[submit][message]");
  assert.match(consent, /Stripeテスト環境/);
  assert.match(consent, /2026\/12\/12　初月会費　3,120円/);
  assert.match(consent, /2026\/12\/27　1月会費　4,950円/);
});

test("card registration is verified via both Stripe resources and only from a consented session", () => {
  const complete = { ...setupSession, status: "complete", setup_intent: seti.id, consent: { terms_of_service: "accepted" } };
  const { globals, calls } = fixture([[200, setupSession], [200, complete], [200, seti]]);
  assert.deepEqual(values(globals.tfgStripeCheckSetup_(config, registrationId, customerId, setupSession.id)), {
    status: "pending", url: setupSession.url
  });
  assert.deepEqual(values(globals.tfgStripeCheckSetup_(config, registrationId, customerId, setupSession.id)), {
    status: "complete", paymentMethodId
  });
  assert.ok(calls.every(call => call.options.method === "get"));
  for (const mismatch of [
    { ...complete, consent: null }, { ...complete, livemode: true },
    { ...setupSession, url: "https://checkout.stripe.com.evil.test/" }
  ]) {
    const wrong = fixture([[200, mismatch]]);
    assert.throws(() => wrong.globals.tfgStripeCheckSetup_(config, registrationId, customerId, setupSession.id), /照合/);
    assert.equal(wrong.calls.length, 1);
  }
  const otherCustomer = fixture([[200, complete], [200, { ...seti, customer: "cus_other" }]]);
  assert.throws(() => otherCustomer.globals.tfgStripeCheckSetup_(config, registrationId, customerId, setupSession.id), /照合/);
});

test("creates an unconfirmed intent, then confirms only its known id off-session", () => {
  const failure = { ...payment, status: "requires_payment_method", payment_method: null };
  const { globals, calls } = fixture([[200, payment], [402, { error: {
    code: "authentication_required", payment_intent: failure, message: "private error text"
  } }]]);
  const created = globals.tfgStripeCreatePayment_(config, charge);
  assert.equal(created.status, "requires_confirmation");
  assert.equal(created.client_secret, undefined);
  const confirmation = globals.tfgStripeConfirmPayment_(config, charge, created.id);
  assert.equal(confirmation.status, "requires_payment_method");
  assert.deepEqual(values(confirmation.last_payment_error), { code: "authentication_required" });
  const [create, confirm] = calls;
  assert.equal(new URLSearchParams(create.options.payload).get("confirm"), "false");
  assert.match(confirm.url, /payment_intents\/pi_fixture\/confirm$/);
  assert.equal(new URLSearchParams(confirm.options.payload).get("off_session"), "true");
  assert.notEqual(create.options.headers["Idempotency-Key"], confirm.options.headers["Idempotency-Key"]);
});

test("reconciliation rejects a mismatched or partially paid Stripe response", () => {
  const paid = { ...payment, status: "succeeded", amount_received: charge.amount };
  const verified = fixture([[200, paid]]);
  assert.equal(verified.globals.tfgStripeGetPayment_(config, charge, intentId).status, "succeeded");
  for (const field of [
    { amount_received: 1 }, { currency: "usd" }, { customer: "cus_wrong" }, { payment_method: "pm_wrong" },
    { id: "pi_wrong" }, { livemode: true }, { metadata: { tfg_charge_id: "mismatch" } }
  ]) {
    const wrong = fixture([[200, { ...paid, ...field }]]);
    assert.throws(() => wrong.globals.tfgStripeGetPayment_(config, charge, intentId), /照合/);
  }
});
