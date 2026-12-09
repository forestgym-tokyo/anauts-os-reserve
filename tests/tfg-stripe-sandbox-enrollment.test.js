const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");

const rules = require("../admin/campaign-calculation-rules.js");
const root = path.resolve(__dirname, "..");
const actions = {
  availability: "getTfgStripeEnrollmentAvailability",
  prepare: "prepareTfgStripeEnrollment",
  check: "checkTfgStripeEnrollment"
};
const chargeSheet = "TFG_Stripe_Test_Charges";
const registrationSheet = "TFG_Stripe_Test_Registrations";
const testWorkbookId = "synthetic-sandbox-workbook";
const today = "2026-12-09";

function fakeSheet() {
  const values = [];
  const sheet = {
    values,
    getLastRow: () => values.length,
    getLastColumn: () => Math.max(0, ...values.map(row => row.length)),
    getRange(row, column, height = 1, width = 1) {
      return {
        getValues() {
          return Array.from({length: height}, (_, i) =>
            Array.from({length: width}, (_, j) => values[row - 1 + i]?.[column - 1 + j] ?? ""));
        },
        setValues(cells) {
          assert.equal(cells.length, height);
          cells.forEach((line, i) => {
            assert.equal(line.length, width);
            const target = values[row - 1 + i] ??= [];
            line.forEach((value, j) => { target[column - 1 + j] = value; });
          });
        },
        setNumberFormat() {}
      };
    }
  };
  return sheet;
}

function fixture({enabled = true, main} = {}) {
  let uuid = 0;
  let locked = false;
  let checkStatus = "pending";
  let currentDate = today;
  const sheets = new Map();
  const openedWorkbooks = [];
  const customers = new Map();
  const sessions = new Map();
  const calls = {customer: 0, create: 0, check: 0};
  const config = {key: "sk_test_fake", spreadsheetId: testWorkbookId, returnUrl: "https://example.invalid/return"};
  const workbook = {
    getId: () => testWorkbookId,
    getSheetByName: name => sheets.get(name) ?? null,
    insertSheet(name) {
      assert.ok(!sheets.has(name), "sheet names are unique");
      const sheet = fakeSheet();
      sheets.set(name, sheet);
      return sheet;
    }
  };
  const reservation = {
    service_code: "TOUR", status: "RESERVED", store_code: "YACHIYO",
    customer_name: "架空 会員", customer_email: "stripe-enrollee@example.invalid",
    customer_phone: "00000000000"
  };
  function booking(id) {
    return id === "test-reservation" || id === "other-reservation" ? {record: reservation} : null;
  }
  const context = vm.createContext({
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [currentDate + "T02:00:00Z"])); }
    },
    findReservationRecordForUpdate_: booking,
    successResponse: data => ({ok: true, data}),
    errorResponse: (message, code) => ({ok: false, message, code}),
    logError() {},
    Utilities: {
      DigestAlgorithm: {SHA_256: "sha256"},
      Charset: {UTF_8: "UTF-8"},
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, "0")}`,
      formatDate: date => new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10),
      computeDigest: (algorithm, value) => Array.from(createHash(algorithm).update(value).digest())
    },
    SpreadsheetApp: {
      openById(id) {
        openedWorkbooks.push(id);
        assert.equal(id, testWorkbookId, "must only access the sandbox workbook");
        return workbook;
      },
      getActiveSpreadsheet: () => null,
      flush() {}
    },
    LockService: {getScriptLock: () => ({
      waitLock() { assert.equal(locked, false); locked = true; },
      releaseLock() { assert.equal(locked, true); locked = false; }
    })},
    tfgStripeSandboxEnabled_: () => enabled,
    tfgStripeSandboxConfig_: () => enabled ? config : null,
    tfgStripeCreateCustomer_(_config, registrationId) {
      calls.customer++;
      assert.ok(!customers.has(registrationId), "must persist a reproducible customer for each registration");
      const id = `cus_test${calls.customer}`;
      customers.set(registrationId, id);
      return {id};
    },
    tfgStripeCreateSetup_(_config, registrationId, customerId, schedule) {
      calls.create++;
      assert.equal(customerId, customers.get(registrationId));
      assert.equal(schedule[1].amount, 2448);
      const session = {id: `cs_test_fixture${calls.create}`, url: `https://checkout.stripe.com/c/pay/cs_test_fixture${calls.create}`};
      sessions.set(registrationId, session);
      return session;
    },
    tfgStripeCheckSetup_(_config, registrationId, customerId, sessionId) {
      calls.check++;
      assert.equal(customerId, customers.get(registrationId));
      const session = sessions.get(registrationId);
      assert.equal(sessionId, session.id);
      if (checkStatus === "complete") return {status: checkStatus, paymentMethodId: "pm_cardFixture"};
      if (checkStatus === "pending") return {status: checkStatus, url: session.url};
      return {status: checkStatus};
    },
    tfgStripeCreatePayment_() { assert.fail("enrollment must not collect payment"); },
    tfgStripeConfirmPayment_() { assert.fail("enrollment must not collect payment"); },
    DriveApp: {createFile() { assert.fail("enrollment must not create a real PDF"); }},
    GmailApp: {createDraft() { assert.fail("enrollment must not create a real email draft"); }}
  });
  const files = ["admin/campaign-calculation-rules.js", "gas/46_TourQuestionnairePrint.js",
    "gas/70_TourSameDayEnrollment.gs", "gas/96_TourEnrollmentCompletion.gs", "gas/97_TfgStripeSandboxCharges.gs",
    "gas/97_TfgStripeSandboxEnrollment.gs"];
  if (main) files.push("gas/50_Auth.gs", main);
  for (const file of files) vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, {filename: file});
  // Exercise the real router and restriction logic with fake Firebase authentication.
  if (main) {
    context.requireAuth_ = (body, permissions) => {
      assert.ok(permissions.includes("STAFF"));
      if (!["staff-yachiyo", "staff-soga"].includes(body.id_token)) throw new Error("missing credentials");
      return {permission: "STAFF", profile: {store_code: body.id_token === "staff-soga" ? "SOGA" : "YACHIYO"}};
    };
  }

  const request = {
    reservation_id: "test-reservation", enrollment_type: "SELF", guest_index: 1,
    customer_name: reservation.customer_name, customer_email: reservation.customer_email,
    customer_phone: reservation.customer_phone, payment_method: "card", created_date: today, start_date: today,
    plan_code: "CP_NIGHT", benefit_code: "SECOND_MONTH_FREE", consent_confirmed: true,
    first_month_fee: rules.calculateTourEnrollment({
      created: today, start: today, method: "クレジット", plan: "キャンペーンNIGHT365",
      benefit: "2か月目会費無料", enrollment: "WEB／見学日入会"
    }, today.slice(0, 7)).rows[22][1]
  };
  return {
    request, calls, sheets, openedWorkbooks, setCheckStatus: value => { checkStatus = value; },
    call: (action, body = request) => context.tfgStripeSandboxRequest_(actions[action], body).data,
    setDate: value => { currentDate = value; },
    route: (action, body = request) => context.doPost({postData: {contents: JSON.stringify({...body, action: actions[action] || action})}}),
    rows: name => sheets.get(name)?.values.slice(1) ?? []
  };
}

test("the sandbox is disabled without accessing Stripe or opening a workbook", () => {
  const {call, calls, openedWorkbooks} = fixture({enabled: false});
  assert.equal(call("availability").enabled, false);
  assert.throws(() => call("prepare"));
  assert.throws(() => call("check"));
  assert.deepEqual(calls, {customer: 0, create: 0, check: 0});
  assert.deepEqual(openedWorkbooks, []);
});

test("uses the server's quote, verifies the exact Checkout, and creates the test schedule once", () => {
  const {request, call, calls, sheets, rows, setCheckStatus} = fixture();
  assert.equal(call("availability").enabled, true);
  const started = call("prepare");
  assert.ok(started.registration_id);
  assert.match(started.url, /^https:\/\/checkout\.stripe\.com\//);
  assert.equal(call("prepare").registration_id, started.registration_id);
  assert.equal(calls.create, 1);
  assert.equal(calls.customer, 1);

  const check = {...request, registration_id: started.registration_id};
  assert.equal(call("check", {...check, card_registered: true}).status, "pending");
  assert.deepEqual(rows(chargeSheet), []);
  assert.throws(() => call("check", {...check, reservation_id: "other-reservation"}));
  assert.throws(() => call("check", {...check, benefit_code: "PT60_FREE"}));
  assert.throws(() => call("check", {...check, first_month_fee: 1}));
  assert.throws(() => call("check", {...check, consent_confirmed: false}));
  assert.deepEqual(rows(chargeSheet), []);

  setCheckStatus("complete");
  const complete = call("check", check);
  assert.equal(complete.status, "complete");
  const schedule = Array.from(complete.billing_preview, ({amount, due_date}) => [amount, due_date]);
  assert.deepEqual(schedule, [[0, "2026-12-09"], [2448, "2026-12-10"], [0, "2026-12-27"], [3300, "2027-01-27"]]);
  assert.equal(call("check", check).status, "complete");
  assert.equal(call("prepare").status, "complete");
  assert.equal(rows(chargeSheet).length, schedule.length);
  assert.equal(rows(chargeSheet).filter(row => row.includes("WAIVED")).length, 2);
  assert.equal(rows(chargeSheet).filter(row => row.includes("SCHEDULED")).length, 2);
  assert.equal(rows(registrationSheet).length, 1);
  assert.doesNotMatch(JSON.stringify(Array.from(sheets.values(), sheet => sheet.values)), /stripe-enrollee@example|架空 会員|checkout\.stripe\.com/);
  assert.equal(calls.create, 1);
});

test("a renewed Checkout invalidates the old registration identifier", () => {
  const {request, call, calls, rows, setCheckStatus} = fixture();
  const initial = call("prepare");
  const oldCheck = {...request, registration_id: initial.registration_id};
  setCheckStatus("expired");
  assert.equal(call("check", oldCheck).status, "expired");

  const renewed = call("prepare");
  assert.notEqual(renewed.registration_id, initial.registration_id);
  assert.equal(calls.create, 2);
  assert.throws(() => call("check", oldCheck));
  assert.deepEqual(rows(chargeSheet), []);
  assert.equal(rows(registrationSheet).length, 1);
});

test("card setup can finish the next day using the original accepted quote", () => {
  const {request, call, calls, setCheckStatus, setDate, rows} = fixture();
  const started = call("prepare");
  setDate("2026-12-10");
  setCheckStatus("complete");
  const result = call("check", {...request, registration_id: started.registration_id});
  assert.equal(result.billing_preview[1].amount, 2448);
  assert.equal(result.billing_preview[1].due_date, "2026-12-10");

  const nextDay = {...request, created_date: "2026-12-10", start_date: "2026-12-10", first_month_fee: 2341};
  const reopened = call("prepare", nextDay);
  assert.equal(reopened.registration_id, started.registration_id);
  assert.equal(reopened.billing_preview[1].amount, 2448);
  assert.equal(calls.create, 1);
  assert.equal(rows(chargeSheet).length, 4);
});

for (const main of ["gas/99_Main.gs", "gas/99_Main.js"]) {
  test(`${main} requires a permitted staff member for every sandbox action`, () => {
    const {request, route, openedWorkbooks, calls} = fixture({main});
    for (const action of Object.keys(actions)) {
      assert.match(route(action).message, /missing credentials/);
      assert.match(route(action, {...request, id_token: "staff-soga"}).message, /9ROUNDスタッフ/);
    }
    assert.deepEqual(openedWorkbooks, []);
    assert.deepEqual(calls, {customer: 0, create: 0, check: 0});
    const staffRequest = {...request, id_token: "staff-yachiyo"};
    assert.equal(route("availability", staffRequest).data.enabled, true);
    const started = route("prepare", staffRequest);
    assert.ok(started.data?.registration_id, started.message);
    const checked = route("check", {...staffRequest, registration_id: started.data.registration_id});
    assert.equal(checked.data?.status, "pending", checked.message);
    assert.match(route("createTourEnrollmentDraftFromForm", {...staffRequest, card_registered: true}).message, /Stripeテストカード登録/);
    assert.match(route("createTourSameDayEnrollment", staffRequest).message, /Stripeテストカード登録/);
  });
}
