import writeXlsxFile from 'write-excel-file/browser';
import { readSheet } from 'read-excel-file/browser';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const MAX_EXCEL_FILE_BYTES = 10 * 1024 * 1024;

export function sanitizeSpreadsheetCell(value) {
  const s = String(value ?? '');
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function buildMappingSheetRows(mappingData) {
  const headerRow = [
    { value: 'File Name', fontWeight: 'bold' },
    { value: 'Password', fontWeight: 'bold' },
  ];
  const bodyRows = (mappingData || []).map((row) => [
    { type: String, value: sanitizeSpreadsheetCell(row?.['File Name']) },
    { type: String, value: sanitizeSpreadsheetCell(row?.['Password']) },
  ]);
  return [headerRow, ...bodyRows];
}

export async function generateMappingWorkbookBlob(mappingData) {
  const rows = buildMappingSheetRows(mappingData);
  return await writeXlsxFile(rows, { sheet: 'Mapping' }).toBlob();
}

export function extractPasswordMapFromSheetRows(sheetRows) {
  const passwordMap = Object.create(null);
  if (!Array.isArray(sheetRows) || sheetRows.length < 2) {
    return passwordMap;
  }

  const headers = sheetRows[0].map((h) => String(h ?? '').trim());
  const auditColIdx = headers.findIndex((h) => {
    const low = h.toLowerCase();
    return low.includes('audit') || low.includes('no') || low.includes('id') || low.includes('unique') || low.includes('file');
  });
  const passColIdx = headers.findIndex((h) => {
    const low = h.toLowerCase();
    return low.includes('pass') || low.includes('pwd');
  });

  if (auditColIdx === -1) {
    return passwordMap;
  }

  for (let i = 1; i < sheetRows.length; i += 1) {
    const row = sheetRows[i];
    if (!Array.isArray(row)) continue;
    const rawKey = row[auditColIdx];
    if (rawKey === null || rawKey === undefined || String(rawKey).trim() === '') continue;
    const mapKey = String(rawKey).trim().toLowerCase();
    if (FORBIDDEN_KEYS.has(mapKey)) continue;
    const rawPass = passColIdx !== -1 ? row[passColIdx] : '';
    passwordMap[mapKey] = rawPass !== null && rawPass !== undefined ? String(rawPass) : '';
  }

  return passwordMap;
}

export async function parseMappingExcelFile(file) {
  if (!file) return Object.create(null);
  if (typeof file.size === 'number' && file.size > MAX_EXCEL_FILE_BYTES) {
    throw new Error('Excel mapping file exceeds 10MB limit');
  }
  const sheetRows = await readSheet(file, 1);
  return extractPasswordMapFromSheetRows(sheetRows);
}
