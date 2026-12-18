import test from 'node:test';
import assert from 'node:assert/strict';
import writeXlsxFile from 'write-excel-file/node';
import { readSheet } from 'read-excel-file/node';

import {
  buildMappingSheetRows,
  extractPasswordMapFromSheetRows,
  sanitizeSpreadsheetCell,
} from './excelMapping.js';

test('sanitizeSpreadsheetCell prefixes formula triggers', () => {
  assert.equal(sanitizeSpreadsheetCell('=CMD|"/C calc"!A0'), "'=CMD|\"/C calc\"!A0");
  assert.equal(sanitizeSpreadsheetCell('+1+1'), "'+1+1");
  assert.equal(sanitizeSpreadsheetCell('-1+1'), "'-1+1");
  assert.equal(sanitizeSpreadsheetCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(sanitizeSpreadsheetCell('normal-pass'), 'normal-pass');
});

test('excel mapping round-trips safely via write-excel-file and read-excel-file', async () => {
  const rows = buildMappingSheetRows([
    { 'File Name': 'audit_01', Password: 'SecretPassword1!' },
    { 'File Name': '=EVIL()', Password: '+formula' },
    { 'File Name': '__proto__', Password: 'ignored' },
  ]);

  const buffer = await writeXlsxFile(rows, { sheet: 'Mapping' }).toBuffer();
  const parsedRows = await readSheet(buffer, 1);
  const map = extractPasswordMapFromSheetRows(parsedRows);

  assert.equal(map['audit_01'], 'SecretPassword1!');
  assert.equal(map["'=evil()"], "'+formula");
  assert.equal(Object.prototype.hasOwnProperty.call(map, '__proto__'), false);
  assert.equal(Object.getPrototypeOf(map), null);
});
