import { addSheets, appendValues, batchValues, configuration, sheetMetadata, updateValues } from './google.js';

const tableNames = ['JP_Billing','JP_Payment','JP_Tax','JP_Attachment','JP_Source_Row','JP_Audit'];
const quote = title => `'${title}'`;
let prepared = false;

export async function prepareStore() {
  if (prepared) return;
  const {detailId} = configuration();
  const meta = await sheetMetadata(detailId);
  const existing = new Set(meta.sheets.map(x=>x.properties.title));
  const missing = tableNames.filter(x=>!existing.has(x));
  if (missing.length) {
    try { await addSheets(detailId,missing); }
    catch (error) {
      const now = await sheetMetadata(detailId);
      const titles = new Set(now.sheets.map(x=>x.properties.title));
      if (missing.some(x=>!titles.has(x))) throw error;
    }
    for (const title of missing) await updateValues(detailId,`${quote(title)}!A1:D1`,[['id','unit_id','payload_json','created_at']]);
  }
  prepared = true;
}

export async function readStore() {
  const {detailId} = configuration();
  const meta = await sheetMetadata(detailId);
  const existing = new Set(meta.sheets.map(x=>x.properties.title));
  const present = tableNames.filter(x=>existing.has(x));
  const results = present.length ? await batchValues(detailId,present.map(x=>`${quote(x)}!A2:D10000`)) : [];
  const tables = Object.fromEntries(tableNames.map(x=>[x,[]]));
  present.forEach((title,i)=>{
    const records=results[i].flatMap(row=>{
      if (!row[0] || !row[2]) return [];
      try { return [{...JSON.parse(row[2]),id:String(row[0]),unit_id:String(row[1])}]; }
      catch { return []; }
    });
    tables[title]=title==='JP_Source_Row'?[...new Map(records.map(x=>[x.id,x])).values()]:records;
  });
  return tables;
}

export async function addRecord(table,record) {
  if (!tableNames.includes(table)) throw new Error('ตารางข้อมูลไม่ถูกต้อง');
  await prepareStore();
  const {detailId}=configuration();
  const row=[record.id,record.unit_id,JSON.stringify(record),record.created_at||new Date().toISOString()];
  await appendValues(detailId,`${quote(table)}!A:D`,[row]);
  return record;
}

export async function audit(action,recordId,unitId,actor='ผู้ใช้ลิงก์แก้ไข') {
  return addRecord('JP_Audit',{id:crypto.randomUUID(),unit_id:unitId,action,record_id:recordId,actor,created_at:new Date().toISOString()});
}
