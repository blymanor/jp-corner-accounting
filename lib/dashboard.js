import { createHash } from 'node:crypto';
import { batchValues, configuration, sheetMetadata } from './google.js';

const definitions = [
  ['อร่อย','บริษัท','อร่อย',4,5,1201072143],
  ['ธิเบศร์ (นวมินทร์)','บริษัท','ธิเบศร์ (นวมินทร์)',5,6,390806277],
  ['เจพี กู้ดฟู้ด','บริษัท','เจพี กู้ดฟู้ด',6,7,662292749],
  ['รักสี','บริษัท','รักสี',7,8,369448367],
  ['ศรีลม','บริษัท','ศรีลม',8,9,790466190],
  ['มัยยะ','บริษัท','มัยยะ',9,10,1028477067],
  ['พัฒนาการ','บริษัท','พัฒนาการ',10,11,290525149],
  ['บูรพารุ่งอรุณ','บริษัท','บูรพารุ่งอรุณ',11,12,1473933189],
  ['ภิรมย์','บริษัท','ภิรมย์',12,13,712088578],
  ['เจริญ','บริษัท','เจริญ',13,14,607302319],
  ['ถิงถิง เทพ','ร้านย่อย','ถิงถิง เทพ',14,15,1191754245],
  ['Warehouse (491-4) Payroll','บัญชี Payroll',null,null,null,727169245],
  ['ออฟฟิศ/Warehouse (985-8) Sup','บัญชี Supplier','Warehouse',15,17,727169245],
  ['Petty Cash (839-0) นพพร','เงินสดย่อย',null,17,16,310760707]
];
const money = value => { const n = Number(String(value ?? '').replaceAll(',', '')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };
const safe = value => String(value ?? '').trim();
const q = title => `'${title.replaceAll("'", "''")}'`;
const sourceUrl = (id, gid, row) => `https://docs.google.com/spreadsheets/d/${id}/edit#gid=${gid}${row ? `&range=B${row}:O${row}` : ''}`;
const version = row => createHash('sha256').update(JSON.stringify([row?.[1],...Array.from({length:5},(_,i)=>row?.[i+2]),row?.[8],row?.[9],row?.[14]])).digest('hex');
export { version as sourceVersion };

function sourceRows(rows, unit, sheetId) {
  const out = [];
  for (let n = 7; n <= rows.length; n++) {
    const row = rows[n-1] || [];
    const label = safe(row[1]);
    const banks = Array.from({length:5}, (_,i) => money(row[i+2]));
    const inMain = n <= 21 || (unit.id === 'ORG13' && n <= 21);
    if (!label || (!inMain && !banks.some(Boolean) && !safe(row[9]))) continue;
    if (/^(รวม|ยอด|ลำดับ|รายการ|ธนาคาร|สรุป)/.test(label)) continue;
    const cycleId = n <= 21 ? '25' : '';
    out.push({ sourceKey: `${sheetId}:${unit.sourceTab}:${n}`, row: n, label, amount: money(banks.reduce((a,b)=>a+b,0)), banks, accountName: safe(row[8]), accountNo: safe(row[9]), sourceUrl: sourceUrl(sheetId, unit.sourceGid, n), status: safe(row[14]), slipInSource: Boolean(row[7]), cycleId, version: version(row) });
  }
  return out;
}

export async function dashboard() {
  const { detailId, paymentId } = configuration();
  const [detailMeta, paymentMeta] = await Promise.all([sheetMetadata(detailId), sheetMetadata(paymentId)]);
  const detailTitles = new Set(detailMeta.sheets.map(x => x.properties.title));
  const cycleSheets = paymentMeta.sheets.map(x => x.properties.title).filter(x => /^จ่าย\s*\d+\s*พ\.ย\./.test(x));
  if (!detailTitles.has('สรุปยอดโอน')) throw new Error('ไม่พบชีตสรุปยอดโอนในไฟล์รายละเอียด');
  if (!cycleSheets.length) throw new Error('ไม่พบชีตรอบทำจ่ายในไฟล์ต้นทาง');
  const detailTabs = [...new Set(definitions.map(x=>x[2]).filter(x=>x&&detailTitles.has(x)))];
  const detailRanges = ["'สรุปยอดโอน'!C4:D17", ...detailTabs.map(t=>`${q(t)}!A1:O150`)];
  const [detailValues, paymentValues] = await Promise.all([
    batchValues(detailId, detailRanges),
    batchValues(paymentId, cycleSheets.map(t=>`${q(t)}!C3:P24`))
  ]);
  const planRows = detailValues[0];
  const detailByTab = new Map(detailTabs.map((t,i)=>[t,detailValues[i+1]]));
  const units = definitions.map((def,i) => {
    const [name,type,tab,planRow,,gid] = def;
    const plan = planRow ? planRows[planRow-4] || [] : [];
    const unit = {id:`ORG${String(i+1).padStart(2,'0')}`, name, type, legalName: i<11?safe(plan[0])||name:name, sourcePlanName:safe(plan[0]), plan:money(plan[1]), sales:null, sourceTab:tab, sourceGid:gid, sourceUrl:sourceUrl(i===13?paymentId:detailId,gid)};
    unit.sourceRecords = tab && detailByTab.has(tab) && i !== 11 ? sourceRows(detailByTab.get(tab),unit,detailId):[];
    return unit;
  });
  const cycles = cycleSheets.map((sheet,i) => {
    const id = sheet.match(/\d+/)[0];
    const rows = paymentValues[i] || [];
    const header = rows[0] || [];
    const expenseCol = header.findIndex(x=>safe(x)==='รายจ่ายรวม');
    if (expenseCol<0) throw new Error(`ไม่พบคอลัมน์รายจ่ายรวมในชีต ${sheet}`);
    const mapped = units.map((unit,j) => {
      let rowNumber = definitions[j][4];
      if (j===11) rowNumber = id==='26'?17:null;
      if (j===12) rowNumber = id==='26'?16:17;
      if (j===13) rowNumber = id==='26'?18:16;
      const source = rowNumber ? rows[rowNumber-3]||[] : [];
      return {id:unit.id, sourceName:safe(source[0]), expense:money(source[expenseCol]), afterDeduction:money(source[expenseCol+1]), valid:Boolean(safe(source[0]))};
    });
    return {id,label:`${id} พ.ย. 2569`,sheet,rows:mapped,total:money(mapped.reduce((s,x)=>s+x.expense,0))};
  }).sort((a,b)=>Number(a.id)-Number(b.id));
  const cycle = cycles.find(x=>x.id==='25') || cycles.at(-1);
  const planTotal = money(units.reduce((s,x)=>s+x.plan,0));
  return {month:'พฤศจิกายน 2569',planCycleId:cycle.id,planTotal,difference:money(planTotal-cycle.total),units,cycles,updatedAt:new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date()),sourceMode:'google-sheets-live'};
}
