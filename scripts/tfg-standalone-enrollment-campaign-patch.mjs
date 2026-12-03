import assert from 'node:assert/strict';
import vm from 'node:vm';

export function patchEnrollmentCampaign(source) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const replace = (before, after, label, matches = 1) => {
    const original = before.replaceAll('\n', newline);
    const pieces = source.split(original);
    assert.equal(pieces.length - 1, matches, 'Unexpected source at ' + label);
    source = pieces.join(after.replaceAll('\n', newline));
  };

  replace('  const startDate =\n    formatDateForMail(\n      data[10]\n    );',
    '  const startDate = data[10];', 'read the start date for both types of mail');

  replace('      ? buildRegisteredBody(\n          name,\n          memberId,\n          plan,\n          campaign,\n          benefit\n        )',
    '      ? buildRegisteredBody(\n          name,\n          memberId,\n          plan,\n          campaign,\n          benefit,\n          startDate\n        )',
    'pass the start date to the completion email');

  replace('function buildRegisteredBody(\n  name,\n  memberId,\n  plan,\n  campaign,\n  benefit\n){',
    'function buildRegisteredBody(\n  name,\n  memberId,\n  plan,\n  campaign,\n  benefit,\n  startDate\n){',
    'accept the start date in the completion email');

  replace('    buildPlanText(\n      plan,\n      campaign\n    );',
    '    buildPlanText(\n      plan,\n      campaign,\n      startDate\n    );',
    'render the same plan name in both types of mail', 2);

  replace('■ 初回利用日\n${startDate}', '■ 初回利用日\n${formatDateForMail(startDate)}',
    'format the start date for display');

  const currentPlan = `function buildPlanText(plan, campaign){

  const planName =
    displayPlanName(plan);


  if(
    isCampaign(campaign)
  ){

    return (
      "秋の超得プラスキャンペーン／" +
      planName +
      "／初期費用0円"
    );
  }


  return planName;
}`;

  const joinDate = String.raw`  const start = data[10] instanceof Date
    ? Utilities.formatDate(data[10], "Asia/Tokyo", "yyyy-MM-dd")
    : String(data[10] || "").trim().replace(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/, (_, y, m, d) =>
        y + "-" + m.padStart(2, "0") + "-" + d.padStart(2, "0"));`;

  const normalize = joinDate.replace('const start =', 'return').replaceAll('data[10]', 'value');
  const sharedPlan = String.raw`function normalizeJoinStartDate_(value) {
${normalize}
}

function buildPlanText(plan, campaign, startDate) {
  const planName = displayPlanName(plan);
  if (!isCampaign(campaign)) return planName;

  const start = normalizeJoinStartDate_(startDate);
  const title = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(start)
    ? latestJoinCalculation_().campaignPeriod(start.slice(0, 7)).title
    : "キャンペーン";
  return title + "／" + planName + "／初期費用0円";
}`;
  replace(currentPlan, sharedPlan, 'select the title using the PDF campaign rules');
  replace(joinDate, '  const start = normalizeJoinStartDate_(data[10]);', 'normalize the PDF start date');
  return source;
}

export function verifyEnrollmentCampaign(source) {
  function createExample({created, start, campaign, cardStatus}) {
    class TestDate extends Date {
      constructor(...args) {
        super(...(args.length ? args : [created + 'T00:00:00+09:00']));
      }
    }
    const row = Array(17).fill('');
    row[0] = '000001';
    row[1] = 'テスト会員';
    row[2] = 'member@example.invalid';
    row[7] = 'REGULAR';
    row[8] = campaign ? '利用する' : '利用しない';
    row[9] = campaign ? 'パーソナル無料' : '';
    row[10] = start instanceof Date ? new TestDate(start) : start;
    row[13] = cardStatus === 'registered' ? '登録済' : '未登録';
    const master = {
      getDataRange: () => ({getValues: () => [[], row]}),
      getRange: (_row, column) => ({setValue(value) { row[column - 1] = value; }})
    };
    const stagingSheet = {getSheetId: () => 1};
    const spreadsheet = {
      getSheetByName: () => master,
      insertSheet: () => stagingSheet,
      getId: () => 'spreadsheet',
      deleteSheet: () => {}
    };
    let body, pdf, attachments;
    const context = vm.createContext({
      Date: TestDate,
      Utilities: {
        getUuid: () => 'test',
        formatDate(value, timeZone) {
          return new Intl.DateTimeFormat('sv-SE', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(value);
        }
      },
      SpreadsheetApp: {openById: () => spreadsheet, flush() {}},
      DriveApp: {createFile: blob => ({getId: () => 'pdf', getBlob: () => blob})},
      GmailApp: {createDraft(_to, _subject, content, opts) {
        body = content;
        attachments = opts.attachments;
        return {getMessage: () => ({getId: () => 'draft'})};
      }}
    }, {codeGeneration: {strings: false, wasm: false}});
    new vm.Script(source).runInContext(context, {timeout: 1000});
    context.writeLatestJoinCalculation_ = (_sheet, _name, _memberId, fields, title, result) => {
      pdf = {title, start: fields.start, firstMonthFee: result.rows[22][1]};
    };
    context.exportLatestJoinCalculation_ = () => ({setName() { return this; }});
    context.cardStatus = cardStatus;
    const response = new vm.Script('createJoinDraft("000001", cardStatus)').runInContext(context, {timeout: 1000});
    assert.equal(response.ok, true);
    return {plan: body.split('■ ご入会プラン\n')[1].split('\n')[0], body, pdf, attachments};
  }

  for (const [created, start, expected, fee] of [
    ['2026-11-28', '2026-11-30', '秋の超得プラスキャンペーン', 165],
    ['2026-12-03', '2026-12-31', '2026年末感謝プラスキャンペーン', 159],
    ['2026-12-28', '2027-01-01', '2027年1月プラスキャンペーン', 4950]
  ]) {
    const result = createExample({created, start: new Date(start + 'T00:10:00+09:00'), campaign: true, cardStatus: 'registered'});
    assert.equal(result.plan, expected + '／REGULAR／初期費用0円');
    assert.deepEqual(result.pdf, {title: expected, start, firstMonthFee: fee});
    assert.equal(result.attachments.length, 1);
  }

  const unregistered = createExample({created: '2026-12-03', start: '2026/12/31', campaign: true, cardStatus: 'unregistered'});
  assert.equal(unregistered.plan, '2026年末感謝プラスキャンペーン／REGULAR／初期費用0円');
  assert.match(unregistered.body, /■ 初回利用日\n2026\/12\/31/);
  assert.equal(unregistered.attachments, undefined);

  const normal = createExample({created: '2026-12-03', start: '2026/12/31', campaign: false, cardStatus: 'registered'});
  assert.equal(normal.plan, 'REGULAR');
}
