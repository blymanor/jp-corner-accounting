import Busboy from 'busboy';
import { timingSafeEqual } from 'node:crypto';
import { dashboard, sourceVersion } from '../lib/dashboard.js';
import { addRecord, audit, readStore } from '../lib/store.js';
import { batchUpdateValues, configuration, downloadFile, updateValues, uploadFile, values } from '../lib/google.js';

const idPattern = /^ORG(0[1-9]|1[0-4])$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const amount = value => { const n=Number(value); return Number.isFinite(n)?Math.round(n*100)/100:NaN; };
const field = (value,max=200) => String(value??'').trim().slice(0,max);
const fail = (message,status=400) => Object.assign(new Error(message),{status});
const moneyFields = a => a.every(x=>Number.isFinite(x)&&x>=0&&x<1e9);
const taxRules = [
  ['ค่าบริการ',3],['ค่าวิชาชีพอิสระ',3],['ค่าเช่า',5],['ค่าโฆษณา',2],['ค่าขนส่ง',1],['อื่น ๆ',null]
].map(([income_type,suggested_rate])=>({income_type,suggested_rate,approved:false,source_url:'https://www.rd.go.th/'}));

function canEdit(req) {
  const secret=process.env.JP_EDITOR_KEY;
  const given=req.headers['x-jp-edit-key'];
  if(!secret||typeof given!=='string') return false;
  const a=Buffer.from(secret),b=Buffer.from(given);
  return a.length===b.length && timingSafeEqual(a,b);
}
function requireEditor(req) { if(!canEdit(req)) throw fail('ต้องใช้ลิงก์แก้ไขที่ได้รับสิทธิ์',403); }
function requireUnit(value) { const id=field(value,10); if(!idPattern.test(id)) throw fail('ไม่พบบริษัท'); return id; }
function requireDate(value) { const s=field(value,10); if(!datePattern.test(s)||Number.isNaN(Date.parse(s))) throw fail('วันที่ไม่ถูกต้อง'); return s; }
function response(res,data,status=200) { res.status(status).setHeader('cache-control','no-store').json(data); }
function sourceRow(data,key,unitId) {
  const unit=data.units.find(x=>x.id===unitId);
  return unit?.sourceRecords?.find(x=>x.sourceKey===key);
}
function checkedCycle(data,unitId,id) {
  const cycle=field(id,40);
  if(cycle&&!data.cycles.some(x=>x.id===cycle)&&!data.units.find(x=>x.id===unitId)?.sourceRecords?.some(x=>x.cycleId===cycle)) throw fail('ไม่พบรอบทำจ่าย');
  return cycle;
}
async function parseUpload(req) {
  return new Promise((resolve,reject)=>{
    const parser=Busboy({headers:req.headers,limits:{fileSize:10*1024*1024,files:1,fields:5}});
    const fields={},chunks=[]; let mime='',name='',tooLarge=false;
    parser.on('field',(k,v)=>{fields[k]=v});
    parser.on('file',(_key,file,info)=>{
      mime=info.mimeType;name=info.filename;
      file.on('data',chunk=>chunks.push(chunk));
      file.on('limit',()=>{tooLarge=true});
    });
    parser.on('error',reject);
    parser.on('finish',()=>{
      const bytes=Buffer.concat(chunks);
      if(tooLarge||!bytes.length||!['image/jpeg','image/png','application/pdf'].includes(mime)) return reject(fail('รองรับ JPG, PNG, PDF ไม่เกิน 10 MB'));
      resolve({fields,bytes,mime,name:field(name,180)});
    });
    req.pipe(parser);
  });
}
function companyRecords(tables,unitId,editor) {
  const bills=tables.JP_Billing.filter(x=>x.unit_id===unitId);
  const {accepted,paidByBill}=reconcilePayments(tables);
  const payments=accepted.filter(x=>x.unit_id===unitId);
  const billView=bills.map(b=>({...b,paid:amount(paidByBill.get(b.id)||0),remaining:Math.max(0,amount(b.net-(paidByBill.get(b.id)||0)))}));
  return { bills:billView, payments:payments.map(p=>({...p,counterparty:bills.find(b=>b.id===p.billing_id)?.counterparty||'',invoice_no:bills.find(b=>b.id===p.billing_id)?.invoice_no||''})),slips:tables.JP_Attachment.filter(x=>x.unit_id===unitId&&x.payment_id),taxes:tables.JP_Tax.filter(x=>x.unit_id===unitId).map(x=>editor?x:{...x,tax_id:''}),sourceStatus:[],sourceSlips:tables.JP_Attachment.filter(x=>x.unit_id===unitId&&x.source_key),sourceEdits:[],sourceRows:tables.JP_Source_Row.filter(x=>x.unit_id===unitId),canEdit:editor };
}

// Google Sheets serializes appends. Reconcile in append order so two
// simultaneous payment requests cannot both reduce the same balance.
function reconcilePayments(tables) {
  const billById=new Map(tables.JP_Billing.map(x=>[x.id,x]));
  const paidByBill=new Map(),accepted=[];
  for(const payment of tables.JP_Payment) {
    const bill=billById.get(payment.billing_id);
    const paid=paidByBill.get(payment.billing_id)||0;
    const amountValue=Number(payment.amount);
    if(!bill||payment.unit_id!==bill.unit_id||!Number.isFinite(amountValue)||amountValue<=0||paid+amountValue>Number(bill.net)+0.005) continue;
    paidByBill.set(payment.billing_id,Math.round((paid+amountValue)*100)/100);
    accepted.push(payment);
  }
  return {accepted,paidByBill};
}

export default async function handler(req,res) {
  try {
    const route=String(req.query.route||'').replace(/^api\//,'');
    const method=req.method;
    if(method==='GET'&&route==='data') return response(res,await dashboard());
    if(method==='GET'&&route==='tax-rules') return response(res,{rules:taxRules});
    if(method==='GET'&&route==='sync-status') return response(res,{status:'live',updatedAt:new Date().toISOString()});
    if(method==='GET'&&route==='company') return response(res,companyRecords(await readStore(),requireUnit(req.query.unit),canEdit(req)));
    if(method==='GET'&&route==='attachment') {
      const id=field(req.query.id,80),row=(await readStore()).JP_Attachment.find(x=>x.id===id);
      if(!row) throw fail('ไม่พบเอกสาร',404);
      const file=await downloadFile(row.drive_file_id);
      res.status(200).setHeader('content-type',row.mime).setHeader('content-disposition','inline; filename="document"').setHeader('cache-control','private, no-store');
      return res.send(Buffer.from(await file.arrayBuffer()));
    }
    if(method==='GET'&&route==='source-image') throw fail('สลิปเดิมที่ฝังในเซลล์ต้องเปิดจากชีตต้นทาง',404);
    if(method!=='POST') throw fail('ไม่พบ API',404);
    requireEditor(req);
    const origin=req.headers.origin;
    if(origin&&new URL(origin).host!==req.headers.host) throw fail('คำขอข้ามเว็บไซต์ไม่ได้รับอนุญาต',403);
    const unitId=requireUnit(req.body?.unitId||req.query.unit);

    if(route==='attachment'||route==='source-attachment') {
      const {fields,bytes,mime,name}=await parseUpload(req);
      const tables=await readStore();
      const sourceKey=field(fields.sourceKey,200),paymentId=field(fields.paymentId,80);
      if(route==='attachment'&&!tables.JP_Payment.some(x=>x.id===paymentId&&x.unit_id===unitId)) throw fail('ไม่พบรายการชำระ');
      if(route==='source-attachment'&&!sourceRow(await dashboard(),sourceKey,unitId)&&!tables.JP_Source_Row.some(x=>x.source_key===sourceKey&&x.unit_id===unitId)) throw fail('ไม่พบรายการต้นทาง');
      const file=await uploadFile(name,mime,bytes),id='A-'+crypto.randomUUID();
      await addRecord('JP_Attachment',{id,unit_id:unitId,payment_id:paymentId,source_key:sourceKey,name,mime,size:bytes.length,drive_file_id:file.id,created_at:new Date().toISOString()});
      await audit('attach',id,unitId);
      return response(res,{id},201);
    }

    const body=req.body||{};
    const live=await dashboard();
    const cycleId=checkedCycle(live,unitId,body.cycleId);
    if(route==='source-status') {
      const key=field(body.sourceKey,200),record=sourceRow(live,key,unitId),status=field(body.status,50);
      if(!['รอดำเนินการ','กำลังดำเนินการ','ดำเนินการสำเร็จ','ยกเลิก'].includes(status)) throw fail('สถานะไม่ถูกต้อง');
      if(key.startsWith('SITE:')) {
        const item=(await readStore()).JP_Source_Row.find(x=>x.id===key&&x.unit_id===unitId);
        if(!item) throw fail('ไม่พบรายการ');
        await addRecord('JP_Source_Row',{...item,status,updated_at:new Date().toISOString()});
        await audit('source_status',key,unitId);
        return response(res,{sourceKey:key,status});
      }
      if(!record) throw fail('ไม่พบแถวต้นทาง');
      const {detailId}=configuration();
      await updateValues(detailId,`'${live.units.find(x=>x.id===unitId).sourceTab.replaceAll("'","''")}'!O${record.row}` ,[[status]]);
      await audit('source_status',key,unitId);
      return response(res,{sourceKey:key,status});
    }
    if(route==='source-edit') {
      const key=field(body.sourceKey,200),record=sourceRow(live,key,unitId);
      const label=field(body.label,300),banks=(body.banks||[]).map(amount),accountName=field(body.accountName,200),accountNo=field(body.accountNo,100);
      if(!label||banks.length!==5||!moneyFields(banks)) throw fail('ข้อมูลรายการหรือยอดธนาคารไม่ถูกต้อง');
      if(key.startsWith('SITE:')) {
        const item=(await readStore()).JP_Source_Row.find(x=>x.id===key&&x.unit_id===unitId);
        if(!item) throw fail('ไม่พบรายการ');
        await addRecord('JP_Source_Row',{...item,label,banks,account_name:accountName,account_no:accountNo,updated_at:new Date().toISOString()});
        await audit('source_edit',key,unitId);
        return response(res,{sourceKey:key,updatedAt:new Date().toISOString()});
      }
      if(!record) throw fail('ไม่พบแถวต้นทาง');
      if(!body.sourceVersion||body.sourceVersion!==record.version) throw fail('แถวนี้เปลี่ยนจากครั้งที่เปิดดู กรุณารีเฟรชก่อนบันทึก',409);
      const {detailId}=configuration(),tab=live.units.find(x=>x.id===unitId).sourceTab.replaceAll("'","''"),row=record.row;
      await batchUpdateValues(detailId,[
        {range:`'${tab}'!B${row}:G${row}`,values:[[label,...banks]]},
        {range:`'${tab}'!I${row}:J${row}`,values:[[accountName,accountNo]]}
      ]);
      await audit('source_edit',key,unitId);
      return response(res,{sourceKey:key,updatedAt:new Date().toISOString()});
    }
    if(route==='source-row') {
      const label=field(body.label,300),banks=(body.banks||[]).map(amount),accountName=field(body.accountName,200),accountNo=field(body.accountNo,100);
      if(!label||banks.length!==5||!moneyFields(banks)) throw fail('ข้อมูลรายการหรือยอดธนาคารไม่ถูกต้อง');
      const key=`SITE:${unitId}:${crypto.randomUUID()}`;
      await addRecord('JP_Source_Row',{id:key,source_key:key,unit_id:unitId,cycle_id:cycleId,label,banks,account_name:accountName,account_no:accountNo,created_at:new Date().toISOString()});
      await audit('source_row',key,unitId);
      return response(res,{sourceKey:key},201);
    }
    if(route==='bill') {
      const direction=field(body.direction,20),counterparty=field(body.counterparty,160),billDate=requireDate(body.billDate),dueDate=requireDate(body.dueDate),subtotal=amount(body.subtotal),vat=amount(body.vat),withholding=amount(body.withholding),net=amount(subtotal+vat-withholding),invoiceNo=field(body.invoiceNo,80);
      if(!['payable','receivable'].includes(direction)||!counterparty||!moneyFields([subtotal,vat,withholding])||net<=0) throw fail('กรุณาตรวจข้อมูลบิลและยอดเงิน');
      if(invoiceNo&&(await readStore()).JP_Billing.some(x=>x.unit_id===unitId&&x.direction===direction&&x.invoice_no===invoiceNo)) throw fail('เลขใบแจ้งหนี้ซ้ำในบริษัทนี้');
      const id='B-'+crypto.randomUUID();
      await addRecord('JP_Billing',{id,unit_id:unitId,direction,counterparty,invoice_no:invoiceNo,bill_no:field(body.billNo,80),detail:field(body.detail,300),bill_date:billDate,due_date:dueDate,cycle_id:cycleId,subtotal,vat,withholding,net,note:field(body.note,500),created_at:new Date().toISOString()});
      await audit('bill',id,unitId);
      return response(res,{id,net},201);
    }
    if(route==='payment') {
      const tables=await readStore(),bill=tables.JP_Billing.find(x=>x.id===body.billingId&&x.unit_id===unitId),paidAt=requireDate(body.paidAt),paid=amount(body.amount);
      if(!bill) throw fail('ไม่พบบิลในบริษัทนี้');
      const already=reconcilePayments(tables).paidByBill.get(bill.id)||0;
      if(!Number.isFinite(paid)||paid<=0||paid>bill.net-already+0.005) throw fail('ยอดชำระเกินยอดคงค้าง');
      const id='P-'+crypto.randomUUID();
      await addRecord('JP_Payment',{id,unit_id:unitId,billing_id:bill.id,paid_at:paidAt,amount:paid,method:field(body.method,40)||'โอนเงิน',cycle_id:cycleId,note:field(body.note,500),created_at:new Date().toISOString()});
      const accepted=reconcilePayments(await readStore()).accepted.some(x=>x.id===id);
      if(!accepted) { await audit('payment_rejected_overpaid',id,unitId); throw fail('มีการชำระรายการนี้พร้อมกัน กรุณารีเฟรชยอดคงค้าง',409); }
      await audit('payment',id,unitId);
      return response(res,{id},201);
    }
    if(route==='tax') {
      const recipient=field(body.recipientType,20),form=field(body.formType,10),sourceKey=field(body.sourceKey,200),payee=field(body.payee,160),income=field(body.incomeType,120),input=amount(body.inputAmount),priceMode=field(body.priceMode,20),vatRate=Number(body.vatRate),rate=Number(body.rate),paidAt=requireDate(body.paidAt),month=field(body.taxMonth,7);
      if(!['person','company'].includes(recipient)||form!==(recipient==='person'?'PND3':'PND53')||!payee||!income||!['before_vat','includes_vat'].includes(priceMode)||input<=0||!Number.isFinite(vatRate)||vatRate<0||vatRate>100||!Number.isFinite(rate)||rate<0||rate>100||!/^\d{4}-\d{2}$/.test(month)||body.reviewed!==true) throw fail('กรุณาตรวจข้อมูลภาษีและยืนยันอัตราก่อนบันทึก');
      if(!sourceRow(live,sourceKey,unitId)&&!(await readStore()).JP_Source_Row.some(x=>x.source_key===sourceKey&&x.unit_id===unitId)) throw fail('กรุณาเลือกแถวรายการ');
      const base=priceMode==='before_vat'?input:amount(input/(1+vatRate/100)),vat=amount(priceMode==='before_vat'?base*vatRate/100:input-base),gross=amount(base+vat),tax=amount(base*rate/100),transfer=amount(gross-tax);
      if(!moneyFields([base,vat,gross,tax,transfer])) throw fail('คำนวณภาษีไม่สำเร็จ');
      const id='T-'+crypto.randomUUID();
      await addRecord('JP_Tax',{id,unit_id:unitId,form_type:form,recipient_type:recipient,source_key:sourceKey,payee,tax_id:field(body.taxId,20),income_type:income,base,rate,amount:tax,paid_at:paidAt,tax_month:month,certificate_no:field(body.certificateNo,80),status:'withheld',cycle_id:cycleId,price_mode:priceMode,input_amount:input,vat_rate:vatRate,vat_amount:vat,gross_amount:gross,transfer_amount:transfer,created_at:new Date().toISOString()});
      await audit('tax',id,unitId);
      return response(res,{id,base,vat,gross,withholding:tax,transfer},201);
    }
    throw fail('ไม่พบ API',404);
  } catch (error) {
    console.error(error?.stack||error);
    return response(res,{error:error?.message||'เกิดข้อผิดพลาด'},error?.status||500);
  }
}
