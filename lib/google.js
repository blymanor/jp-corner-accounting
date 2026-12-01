import { createSign } from 'node:crypto';

const sheetsBase = 'https://sheets.googleapis.com/v4/spreadsheets/';
const driveBase = 'https://www.googleapis.com/drive/v3/files/';
let cachedToken;

export function configuration() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  const detailId = process.env.SOURCE_DETAIL_SHEET_ID;
  const paymentId = process.env.SOURCE_PAYMENT_SHEET_ID;
  if (!email || !key || !detailId || !paymentId) throw new Error('ยังไม่ได้ตั้งค่าบัญชี Google สำหรับเซิร์ฟเวอร์');
  return { email, key, detailId, paymentId, folderId: process.env.GOOGLE_DRIVE_SLIP_FOLDER_ID };
}

const enc = value => Buffer.from(JSON.stringify(value)).toString('base64url');
async function accessToken() {
  if (cachedToken && cachedToken.until > Date.now() + 60000) return cachedToken.value;
  const { email, key } = configuration();
  const now = Math.floor(Date.now() / 1000);
  const header = enc({ alg: 'RS256', typ: 'JWT' });
  const payload = enc({ iss: email, scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sign = createSign('RSA-SHA256');
  sign.update(`${header}.${payload}`);
  const assertion = `${header}.${payload}.${sign.sign(key).toString('base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) });
  const data = await response.json();
  if (!response.ok) throw new Error('Google sign-in failed: ' + (data.error_description || data.error));
  cachedToken = { value: data.access_token, until: Date.now() + data.expires_in * 1000 };
  return cachedToken.value;
}

export async function googleFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('authorization', `Bearer ${await accessToken()}`);
  const response = await fetch(url, { ...options, headers, signal: options.signal || AbortSignal.timeout(25000) });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 500);
    throw new Error(`Google API ${response.status}: ${body}`);
  }
  if (options.raw) return response;
  return response.status === 204 ? null : response.json();
}

export async function sheetMetadata(id) {
  return googleFetch(`${sheetsBase}${encodeURIComponent(id)}?fields=spreadsheetId,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))`);
}

export async function values(id, range) {
  const data = await googleFetch(`${sheetsBase}${encodeURIComponent(id)}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`);
  return data.values || [];
}

export async function batchValues(id, ranges) {
  const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' });
  for (const range of ranges) params.append('ranges', range);
  const data = await googleFetch(`${sheetsBase}${encodeURIComponent(id)}/values:batchGet?${params}`);
  return (data.valueRanges || []).map(x => x.values || []);
}

export async function updateValues(id, range, rows) {
  return googleFetch(`${sheetsBase}${encodeURIComponent(id)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ range, majorDimension: 'ROWS', values: rows }) });
}

export async function batchUpdateValues(id, data) {
  return googleFetch(`${sheetsBase}${encodeURIComponent(id)}/values:batchUpdate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data }) });
}

export async function appendValues(id, range, rows) {
  return googleFetch(`${sheetsBase}${encodeURIComponent(id)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ range, majorDimension: 'ROWS', values: rows }) });
}

export async function addSheets(id, titles) {
  if (!titles.length) return;
  return googleFetch(`${sheetsBase}${encodeURIComponent(id)}:batchUpdate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requests: titles.map(title => ({ addSheet: { properties: { title } } })) }) });
}

export async function uploadFile(name, mime, bytes) {
  const { folderId } = configuration();
  if (!folderId) throw new Error('ยังไม่ได้ตั้งค่าโฟลเดอร์สลิปใน Google Drive');
  const boundary = `jp-${crypto.randomUUID()}`;
  const metadata = Buffer.from(JSON.stringify({ name, parents: [folderId] }));
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`), metadata,
    Buffer.from(`\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`), bytes,
    Buffer.from(`\r\n--${boundary}--`)
  ]);
  return googleFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size', { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body });
}

export async function downloadFile(id) {
  return googleFetch(`${driveBase}${encodeURIComponent(id)}?alt=media`, { raw: true });
}
