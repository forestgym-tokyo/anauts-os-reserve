const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const headers = ['publication_id','store_code','target_month','status','published_by','published_at','updated_at'];
function fixture(initial = [], discardWrites = false) {
  const rows = [headers, ...initial.map(row => [...row])];
  const formats = new Map(), cache = new Map();
  const sheet = {
    getDataRange: () => ({getValues: () => rows.map(row => [...row])}),
    getLastRow: () => rows.length,
    getLastColumn: () => headers.length,
    getRange(row, column, count = 1, width = 1) {
      return {
        getValues: () => rows.slice(row - 1, row - 1 + count).map(r => r.slice(column - 1, column - 1 + width)),
        setNumberFormat: format => formats.set(`${row}|${column}`, format),
        setValues(values) {
          if (discardWrites) return;
          values.forEach((valuesRow, offset) => {
            rows[row - 1 + offset] ||= [];
            valuesRow.forEach((value, i) => {
              // Reproduce Sheets' automatic yyyy-MM -> Date coercion.
              if (column + i === 3 && /^\d{4}-\d{2}$/.test(String(value)) && formats.get(`${row + offset}|3`) !== '@') {
                value = new Date(value + '-01T00:00:00+09:00');
              }
              rows[row - 1 + offset][column - 1 + i] = value;
            });
          });
        }
      };
    }
  };
  const context = {
    SpreadsheetApp: {getActiveSpreadsheet: () => ({getSheetByName: () => sheet, getSpreadsheetTimeZone: () => 'Asia/Tokyo'}), flush() {}},
    Utilities: {getUuid: () => 'new-id', formatDate: (date, zone, format) => {
      assert.equal(zone, 'Asia/Tokyo'); assert.equal(format, 'yyyy-MM');
      const local = new Date(date.getTime() + 9 * 3600000);
      return local.toISOString().slice(0, 7);
    }},
    CacheService: {getScriptCache: () => ({get: key => cache.get(key), put: (key, value) => cache.set(key, value), remove: key => cache.delete(key)})},
    LockService: {getScriptLock: () => ({waitLock() {}, releaseLock() {}})},
    requireAuth_: () => ({staff_code: 'ADMIN1'}),
    successResponse: data => ({ok: true, data}), errorResponse: (message, code) => ({ok: false, message, code}),
    parseAuthJsonResponse_: value => value
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../gas/62_ShiftPublication.gs'), 'utf8'), context);
  return {context, rows, cache};
}

test('publishing survives a fresh read and makes STAFF shifts visible', () => {
  const {context: c, rows, cache} = fixture();
  assert.equal(c.getStaffShiftPublication({month:'2027-01',store_code:'SOGA'}).data.is_published, false);
  assert.equal(c.publishStaffShiftMonth({month:'2027-01',store_code:'SOGA'}).ok, true);
  assert.equal(rows[1][2], '2027-01');
  cache.clear();
  assert.equal(c.getStaffShiftPublication({month:'2027-01',store_code:'SOGA'}).data.is_published, true);
  const shifts = {ok:true,data:[{store_code:'SOGA',date:'2027-01-03',shift_id:'retained'}]};
  assert.equal(c.enforceStaffShiftPublication_(shifts, {store_code:'SOGA',start_date:'2027-01-01',end_date:'2027-01-31'}, {permission:'STAFF'}), shifts);
});

test('existing Sheets date cells use the spreadsheet timezone at month boundaries', () => {
  const {context: c} = fixture([['old','SOGA',new Date('2026-12-31T15:00:00Z'),'PUBLISHED','ADMIN1','','']]);
  assert.equal(c.getStaffShiftPublication({month:'2027-01',store_code:'SOGA'}).data.is_published, true);
  assert.equal(c.readStaffShiftPublicationMonth_(new Date(NaN)), '');
});

test('republishing repairs the latest duplicate and preserves other months', () => {
  const {context: c, rows, cache} = fixture([
    ['old','SOGA',new Date('2026-12-31T15:00:00Z'),'PUBLISHED','OLD','',''],
    ['latest','SOGA','2027-01','DRAFT','','',''],
    ['other','SOGA','2027-02','DRAFT','','','']
  ]);
  const other = [...rows[3]];
  assert.equal(c.publishStaffShiftMonth({month:'2027-01',store_code:'SOGA'}).data.is_published, true);
  assert.equal(rows.length, 4);
  assert.equal(rows[2][3], 'PUBLISHED');
  cache.clear();
  assert.equal(c.getStaffShiftPublicationRecord_('SOGA','2027-01').published_by, 'ADMIN1');
  c.markStaffShiftMonthDraft_('SOGA','2027-01');
  assert.equal(c.getStaffShiftPublication({month:'2027-01',store_code:'SOGA'}).data.is_published, false);
  assert.deepEqual(rows[3], other);
});

test('a write that cannot be read back never reports publication success', () => {
  const {context: c} = fixture([], true);
  const result = c.publishStaffShiftMonth({month:'2027-01',store_code:'SOGA'});
  assert.equal(result.ok, false);
  assert.match(result.message, /保存を確認できません/);
});
