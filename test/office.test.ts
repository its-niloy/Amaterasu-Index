import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatNumber } from '../ui/src/lib/office';
import { officeKind } from '../ui/src/lib/office-kind';

test('spreadsheet numbers read the way their format shows them', () => {
  assert.equal(formatNumber(0.1 + 0.2), '0.3');
  assert.equal(formatNumber(0.256, '0.0%'), '25.6%');
  assert.equal(formatNumber(1234.5, '0.00'), '1234.50');
  assert.match(formatNumber(-1234567.891, '#,##0.00'), /^-1.234.567.89$/);
  assert.match(formatNumber(1200, '[$৳-845]#,##0'), /^৳1.200$/);
  assert.match(formatNumber(46023, 'yyyy-mm-dd'), /2026/);
  assert.match(formatNumber(44561, 'yyyy-mm-dd', true), /2026/, 'files from old Macs count from 1904');
  assert.doesNotMatch(formatNumber(0.5, 'h:mm'), /19|20\d\d/, 'a time has no date');
  assert.equal(formatNumber(1.5, '[h]:mm:ss'), '36:00:00'); assert.equal(formatNumber(1.5, '[h]:mm'), '36:00'); assert.equal(formatNumber(0.05, '[m]:ss'), '72:00');
  assert.equal(formatNumber(0.5, '# ?/?'), '0.5'); assert.equal(formatNumber(123456789012345), '123456789012345');
  assert.equal(formatNumber(NaN), '');
});
test('the Office viewer takes current formats and Google files, and leaves old ones alone', () => {
  const kind = (name: string, mimeType = 'application/octet-stream') => officeKind({ name, mimeType });
  assert.deepEqual([kind('a.DOCX'), kind('b.xlsm'), kind('c.ppsx'), kind('Plan', 'application/vnd.google-apps.spreadsheet')], ['word', 'sheet', 'slides', 'sheet']);
  assert.deepEqual([kind('old.doc'), kind('old.xls'), kind('notes.txt', 'text/plain')], [null, null, null]);
});
