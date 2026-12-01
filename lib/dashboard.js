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

function sourceRows(grid, unit, sheetId, defaultCycle) {
  const records=[],salesByCycle={};
  let cycleId=defaultCycle,inTable=false;
  grid.forEach((row,pos)=>{
    const sale=safe(row[8]).match(/ยอดขาย\s*1\s*[-–]\s*(\d{1,2})\s*พ\.ย/);
    if(sale){
      const amount=money((grid[pos+1]||[])[8]);
      if(amount>0) salesByCycle[sale[1]]={amount,label:safe(row[8])};
    }
    if(safe(row[0])==='ลำดับ'&&safe(row[1])==='รายการ') {
      const context=grid.slice(Math.max(0,pos-3),pos).flat().join(' ');
      const found=context.match(/(\d{1,2})\s*พ\.ย/);
      if(found) cycleId=found[1];
      inTable=true;
      return;
    }
    if(!inTable||!/^\d+$/.test(safe(row[0]))||!safe(row[1])) return;
    const n=pos+1,banks=Array.from({length:5},(_,i)=>money(row[i+2]));
    records.push({sourceKey:`${sheetId}:${unit.sourceTab}:${n}`,row:n,cycleId,label:safe(row[1]),amount:money(banks.reduce((a,b)=>a+b,0)),banks,accountName:safe(row[8]),accountNo:safe(row[9]),sourceUrl:sourceUrl(sheetId,unit.sourceGid,n),status:safe(row[14]),slipInSource:Boolean(row[7]),loan:money(row[10]),borrower:safe(row[11]),repayment:money(row[12]),carryForward:money(row[13]),version:version(row)});
  });
  return {records,salesByCycle};
}

export async function dashboard() {
  const { detailId, paymentId } = configuration();
  const [detailMeta, paymentMeta] = await Promise.all([sheetMetadata(detailId), sheetMetadata(paymentId)]);
  const detailTitles = new Set(detailMeta.sheets.map(x => x.properties.title));
  const cycleSheets = paymentMeta.sheets.map(x => x.properties.title).filter(x => /^จ่าย\s*\d+\s*พ\.ย\./.test(x));
  if (!detailTitles.has('สรุปยอดโอน')) throw new Error('ไม่พบชีตสรุปยอดโอนในไฟล์รายละเอียด');
  if (!cycleSheets.length) throw new Error('ไม่พบชีตรอบทำจ่ายในไฟล์ต้นทาง');
  const detailTabs = [...new Set(definitions.map(x=>x[2]).filter(x=>x&&detailTitles.has(x)))];
  const hasTransfers=detailTitles.has('สรุปการโอน');
  const detailRanges = ["'สรุปยอดโอน'!C4:D17", ...detailTabs.map(t=>`${q(t)}!A1:O250`), ...(hasTransfers?["'สรุปการโอน'!A1:P250"]:[])];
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
    const parsed=tab&&detailByTab.has(tab)&&i!==11?sourceRows(detailByTab.get(tab),unit,detailId,'25'):{records:[],salesByCycle:{}};
    unit.sourceRecords=parsed.records;
    unit.salesByCycle=parsed.salesByCycle;
    unit.sales=parsed.salesByCycle['25']?.amount??null;
    unit.salesPeriod=parsed.salesByCycle['25']?.label||'';
    return unit;
  });
  const cycles = cycleSheets.map((sheet,i) => {
    const id = sheet.match(/\d+/)[0];
    const rows = paymentValues[i] || [];
    const header = rows[0] || [];
    const expenseCol = header.findIndex(x=>safe(x)==='รายจ่ายรวม');
    if (expenseCol<0) throw new Error(`ไม่พบคอลัมน์รายจ่ายรวมในชีต ${sheet}`);
    const mapped = units.map((unit,j) => {
      let source=[];
      if(j<11){ const rowNumber=definitions[j][4]; source=rows[rowNumber-3]||[]; }
      else {
        const pattern=j===11?/Payroll|491-4|เจียงเดิม/i:j===12?/ออฟฟิศ|Warehouse|985-8|Sup/i:/Petty|839-0/i;
        source=rows.find((r,index)=>index>=2&&pattern.test(safe(r[0])))||[];
      }
      return {id:unit.id, sourceName:safe(source[0]), expense:money(source[expenseCol]), afterDeduction:money(source[expenseCol+1]), valid:Boolean(safe(source[0]))};
    });
    return {id,label:`${id} พ.ย. 2569`,sheet,rows:mapped,total:money(mapped.reduce((s,x)=>s+x.expense,0))};
  }).sort((a,b)=>Number(a.id)-Number(b.id));
  const cycle = cycles.find(x=>x.id==='25') || cycles.at(-1);
  const planTotal = money(units.reduce((s,x)=>s+x.plan,0));
  const transfers={};
  if(hasTransfers){
    const grid=detailValues.at(-1);let transferCycle='';
    grid.forEach((row,pos)=>{
      const heading=row.map(safe).join(' ').match(/ทำจ่าย[^\n]*?รอบ\s*(\d{1,2})\s*พฤศจิกายน\s*2569/);
      if(heading){transferCycle=heading[1];transfers[transferCycle]=[];return;}
      if(!transferCycle||!/^\d+$/.test(safe(row[1]))) return;
      const name=safe(row[2]);
      const unit=units.find(u=>u.legalName===name||u.sourcePlanName===name||u.name===name)||units.find(u=>u.id==='ORG12'&&/Payroll|491-4/.test(name))||units.find(u=>u.id==='ORG13'&&/Warehouse|Sup|985-8/.test(name))||units.find(u=>u.id==='ORG14'&&/Petty|839-0/.test(name));
      if(!unit) return;
      transfers[transferCycle].push({unitId:unit.id,sourceRow:pos+1,balance:money(row[5]),expense:money(row[10]),afterDeduction:money(row[11]),loan:money(row[12]),borrower:safe(row[13]),repayment:money(row[14]),carryForward:money(row[15]),sourceUrl:sourceUrl(detailId,912369493,pos+1)});
    });
  }
  return {month:'พฤศจิกายน 2569',planCycleId:cycle.id,planTotal,difference:money(planTotal-cycle.total),units,cycles,transfers,updatedAt:new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date()),sourceMode:'google-sheets-live'};
}
