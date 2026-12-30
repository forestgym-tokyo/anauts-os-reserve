const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");
const rules = require("../admin/campaign-calculation-rules.js");

const source = fs.readFileSync(path.join(__dirname, "../gas/97_TfgStripeSandboxCharges.gs"), "utf8");
const sandbox = overrides => {
  const context = vm.createContext(overrides || {});
  vm.runInContext(source, context);
  return context;
};
const plain = value => JSON.parse(JSON.stringify(value));

function quote(created, start, plan, benefit = "") {
  const campaign = plan.startsWith("キャンペーン");
  const fields = {created, start, plan, benefit, method: "クレジット", enrollment: "WEB／見学日入会"};
  return {
    fields, payment: "card", planInfo: {campaign},
    result: rules.calculateTourEnrollment(fields, start.slice(0, 7))
  };
}

test("sandbox uses the TFG quote across December cutoff and preserves the free month", () => {
  const context = sandbox();
  const regular = context.tfgStripeSandboxChargePlan_(quote("2026-12-27", "2026-12-31", "レギュラー"));
  assert.deepEqual(plain(regular), [
    {kind: "initial", period: "2026-12", label: "初期費用", due_date: "2026-12-27", amount: 8800},
    {kind: "dues", period: "2026-12", label: "12月会費", due_date: "2026-12-28", amount: 241},
    {kind: "dues", period: "2027-01", label: "1月会費", due_date: "2026-12-28", amount: 7480},
    {kind: "dues", period: "2027-02", label: "2月会費", due_date: "2027-01-27", amount: 7480}
  ]);
  const campaign = context.tfgStripeSandboxChargePlan_(quote("2026-12-27", "2027-01-01", "キャンペーン平日DAY", "2か月目会費無料"));
  assert.deepEqual(plain(campaign.map(({period, due_date, amount}) => [period, due_date, amount])), [
    ["2026-12", "2026-12-27", 0], ["2027-01", "2026-12-28", 4180],
    ["2027-02", "2027-01-27", 0], ["2027-03", "2027-02-27", 4180]
  ]);
  assert.notEqual(context.tfgStripeSandboxChargeId_("reg-1", regular[0]),
    context.tfgStripeSandboxChargeId_("reg-1", regular[1]));
});

test("sandbox rejects a malformed quote before any payment plan is committed", () => {
  const context = sandbox();
  const selection = quote("2026-12-24", "2026-12-30", "レギュラー");
  selection.result.rows[23][2] = "2026-12-32";
  assert.throws(() => context.tfgStripeSandboxChargePlan_(selection), /会費の請求予定/);
  selection.payment = "bank";
  assert.throws(() => context.tfgStripeSandboxChargePlan_(selection), /カード入会/);
});

function worker(chargeChanges = {}, provider = {}, emails = ["owner@example.com", "owner@example.com"]) {
  const calls = [];
  let row = {
    rowNumber: 2, id: "reg-dues-2026-12", registrationId: "reg", customerId: "cus_test",
    paymentMethodId: "pm_test", kind: "dues", period: "2026-12", label: "12月会費",
    due_date: "2026-12-27", amount: 4180, state: "SCHEDULED", intentId: "", ...chargeChanges
  };
  const context = sandbox({
    Session: {
      getActiveUser: () => ({getEmail: () => emails[0]}),
      getEffectiveUser: () => ({getEmail: () => emails[1]})
    },
    Utilities: {formatDate: (_, zone) => {
      assert.equal(zone, "Asia/Tokyo");
      return "2026-12-27";
    }},
    tfgStripeSandboxConfig_: () => ({}),
    tfgStripeSandboxWithChargeRows_: (_, operation) => operation({}, [row]),
    tfgStripeSandboxWriteCharge_: (_, value) => {
      row = value;
      calls.push(`write:${value.state}`);
    },
    tfgStripeCreatePayment_: () => {
      calls.push("create");
      return {id: "pi_sandbox", status: "requires_confirmation"};
    },
    tfgStripeGetPayment_: (_, charge, id) => {
      calls.push("get");
      assert.equal(id, row.intentId);
      return provider.get ? provider.get() : {id, status: "succeeded"};
    },
    tfgStripeConfirmPayment_: (_, charge, id) => {
      assert.equal(row.intentId, id);
      assert.equal(row.state, "INTENT_READY");
      calls.push("confirm");
      return provider.confirm ? provider.confirm() : {id, status: "succeeded"};
    }
  });
  return {run: () => plain(context.runTfgStripeSandboxDueCharges()), calls};
}

test("unconfirmed Intent is stored before charging and reconciled after a lost confirm response", () => {
  const {run, calls} = worker({}, {confirm: () => {throw new Error("timeout");}});
  assert.throws(run, /timeout/);
  assert.deepEqual(calls, ["create", "write:INTENT_READY", "confirm"]);
  assert.deepEqual(run(), {processed: 1, status: "PAID"});
  assert.deepEqual(run(), {processed: 0, status: "idle"});
  assert.deepEqual(calls, ["create", "write:INTENT_READY", "confirm", "get", "write:PAID"]);
});

test("sandbox records a cardholder authentication request and does not automatically retry it", () => {
  const {run, calls} = worker({}, {confirm: () => ({
    id: "pi_sandbox", status: "requires_payment_method", last_payment_error: {code: "authentication_required"}
  })});
  assert.deepEqual(run(), {processed: 1, status: "REQUIRES_ACTION"});
  assert.deepEqual(run(), {processed: 0, status: "idle"});
  assert.deepEqual(calls, ["create", "write:INTENT_READY", "confirm", "write:REQUIRES_ACTION"]);
});

test("the manual worker blocks other users and skips waived and future charges", () => {
  for (const email of ["", "staff@example.com"]) {
    const {run, calls} = worker({}, {}, [email, "owner@example.com"]);
    assert.throws(run, /所有者のみ/);
    assert.deepEqual(calls, []);
  }
  const future = worker({due_date: "2026-12-28"});
  assert.deepEqual(future.run(), {processed: 0, status: "idle"});
  assert.deepEqual(future.calls, []);
  const waived = worker({amount: 0});
  assert.deepEqual(waived.run(), {processed: 1, status: "WAIVED"});
  assert.deepEqual(waived.calls, ["write:WAIVED"]);
});
