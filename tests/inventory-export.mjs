import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {inventoryRows,createInventoryWorkbook} from '../inventory-export.js';

const context=vm.createContext({console,Buffer,Uint8Array,ArrayBuffer,TextEncoder,TextDecoder,setTimeout,clearTimeout});
vm.runInContext(fs.readFileSync(new URL('../vendor/xlsx.js',import.meta.url),'utf8'),context);
const XLSX=context.XLSX;
assert.equal(typeof XLSX?.write,'function','The real local SheetJS library must load.');
const spec={type:'Laminado Habitat Refletivo',color:'Fumê',thickness_mm:6,width_mm:1000,height_mm:2000,warehouse:'G1'};
const snapshot=Array.from({length:10},(_,n)=>({id:'box-'+n,kind:'box',created_at:'2026-12-01T10:00:00Z',data:{...spec,code:'CDE-088D5339-EA7C-4586-903D-084462048F'+String(n),invoice:'NF Árvore '+n,sheets:10,damaged:n===0?1:0,status:'sealed'}}));
const inv={id:'inventory-closed',kind:'inventory',work_date:'2026-12-02',created_at:'2026-12-02T10:00:00Z',created_by_name:'Vitor Amaral',data:{status:'closed',expected:snapshot.map(b=>b.id),warehouses:['G1'],box_snapshot:structuredClone(snapshot),started_at:'2026-12-02T10:00:00Z',closed_at:'2026-12-02T10:12:34Z',duration_seconds:754,closed_by_name:'Vitor Amaral',summary:{sealed_boxes:9,sealed_sheets:90,loose_sheets:5,total_sheets:95,opened_boxes:1,missing_boxes:0}}};
const scans=snapshot.slice(0,9).map((b,n)=>({id:'scan-'+n,kind:'scan',parent_id:inv.id,created_by_name:'Vitor Amaral',data:{box_id:b.id}}));
const decision={id:'decision-opened',kind:'decision',parent_id:inv.id,created_at:'2026-12-02T10:10:00Z',created_by_name:'Vitor Amaral',data:{box_id:'box-9',outcome:'opened',notes:'=SUM(1,2)'}};
const loose={id:'loose-1',kind:'loose',parent_id:inv.id,created_by_name:'Vitor Amaral',data:{...spec,quantity:5,damaged:1,notes:'@HYPERLINK("https://example.invalid","texto")'}};
const changedLive=snapshot.map(b=>({...b,data:{...b.data,code:'LIVE-CODE-NEVER-EXPORT',invoice:'LIVE-INVOICE-NEVER-EXPORT',warehouse:'G3',sheets:99999,damaged:0,status:'opened'}}));
const rows=[inv,...changedLive,...scans,decision,loose,{...loose,id:'loose-other',parent_id:'other-count',data:{...spec,quantity:99999}}];
const original=JSON.stringify(rows);
const result=inventoryRows(inv,rows);
assert.equal(result.boxes.length,9);assert.equal(result.loose.length,1);assert.equal(result.decisions.length,1);assert.equal(result.hasSnapshot,true);assert.equal(result.issues.length,0);
assert.deepEqual(result.totals,[{...spec,boxes:9,sealed_sheets:90,loose_sheets:5,total_sheets:95,damaged:2,m2:190}]);
assert.equal(result.boxes[0].code,snapshot[0].data.code,'Full historical code remains available.');
assert(result.boxes.every(b=>b.warehouse==='G1'&&b.sheets===10));
assert.equal(JSON.stringify(rows),original,'Export never edits input records.');

const workbook=createInventoryWorkbook(inv,rows,XLSX,{consumption:[{from:'2026-12-01',to:'2026-12-02',days:1,...spec,previous_sheets:100,current_sheets:95,receipts:0,transfers_in:0,transfers_out:0,manual_sheets:0,observed_sheets:5,variation:-5}]});
assert.deepEqual(Array.from(workbook.SheetNames),['Resumo','Caixas','Avulsas','Totais','Ocorrências','Consumo']);
function cells(book,name){return XLSX.utils.sheet_to_json(book.Sheets[name],{header:1,raw:true,defval:''});}
const detail=cells(workbook,'Caixas');assert.equal(detail.length,10);assert.equal(detail[1][1],snapshot[0].data.code);assert.equal(detail[1][2],'NF Árvore 0');assert.equal(detail[1][9],10);assert.equal(detail[1][12],'Caixa fechada');
const totals=cells(workbook,'Totais');assert.deepEqual(Array.from(totals[1].slice(6)),[9,90,5,95,2,190]);
const summary=Object.fromEntries(cells(workbook,'Resumo').slice(1));assert.equal(summary['Duração em segundos'],754);assert.equal(summary['Início'],'2026-12-02T10:00:00Z');assert.equal(summary['Concluído por'],'Vitor Amaral');assert.equal(summary['Total de chapas'],95);
assert.equal(cells(workbook,'Consumo')[1][15],5);assert.equal(cells(workbook,'Ocorrências')[1][4],'=SUM(1,2)');
for(const sheet of Object.values(workbook.Sheets))for(const[key,cell]of Object.entries(sheet))if(!key.startsWith('!')){assert.equal(cell.f,undefined,'User data cannot become an XLSX formula.');assert.equal(cell.l,undefined,'User data cannot become an external workbook link.');}

// Real XLSX binary round-trip, not an API stub or a CSV renamed as .xlsx.
const bytes=XLSX.write(workbook,{bookType:'xlsx',type:'buffer'});assert(bytes.length>1000);assert.equal(bytes[0],0x50);assert.equal(bytes[1],0x4b);
const reopened=XLSX.read(bytes,{type:'buffer',cellFormula:true});
assert.equal(cells(reopened,'Caixas')[1][1],snapshot[0].data.code);assert.equal(cells(reopened,'Caixas')[1][2],'NF Árvore 0');assert.equal(cells(reopened,'Avulsas')[1][2],'Fumê');assert.equal(cells(reopened,'Totais')[1][9],95);
assert.equal(cells(reopened,'Ocorrências')[1][4],'=SUM(1,2)');assert.equal(reopened.Sheets['Ocorrências'].E2.t,'s');assert.equal(reopened.Sheets['Ocorrências'].E2.f,undefined);
assert.equal(cells(reopened,'Avulsas')[1][12],'@HYPERLINK("https://example.invalid","texto")');assert.equal(reopened.Sheets.Avulsas.M2.f,undefined);
const allText=JSON.stringify(workbook);assert(!allText.includes('LIVE-CODE-NEVER-EXPORT'));assert(!allText.includes('LIVE-INVOICE-NEVER-EXPORT'));assert(!allText.includes('…'));

// Deduplicate evidence IDs; repeated pagination must not double the count.
assert.equal(inventoryRows(inv,[...rows,...scans,loose]).totals[0].total_sheets,95);
// A manual sealed decision is also a verified box; opened/missing are never physical boxes.
const manualInv=structuredClone(inv);manualInv.data.expected=['box-0','box-1','box-2'];
const manualRows=[...changedLive,{id:'manual',kind:'decision',parent_id:inv.id,created_by_name:'Conferente',data:{box_id:'box-0',outcome:'sealed',notes:'Conferido manualmente'}},{id:'missing',kind:'decision',parent_id:inv.id,data:{box_id:'box-1',outcome:'missing',notes:'Não localizada'}},{id:'opened',kind:'decision',parent_id:inv.id,data:{box_id:'box-2',outcome:'opened',notes:'Aberta'}}];
const manual=inventoryRows(manualInv,manualRows);assert.equal(manual.boxes.length,1);assert.equal(manual.boxes[0].method,'Conferência manual');assert.equal(manual.boxes[0].created_by_name,'Conferente');
assert.throws(()=>createInventoryWorkbook({...inv,data:{...inv.data,status:'active'}},rows,XLSX),/Conclua/);
assert.throws(()=>createInventoryWorkbook(inv,rows,{}),/indisponível/);

// Legacy counts use saved aggregate groups; current rows cannot reconstruct history.
const legacy=structuredClone(inv);delete legacy.data.box_snapshot;delete legacy.data.duration_seconds;
legacy.data.summary={sealed_boxes:9,sealed_sheets:90,sealed_damaged:1,loose_sheets:5,loose_damaged:1,total_sheets:95,total_m2:190,groups:[{...spec,sheets:95,damaged:2,sealed_sheets:90,loose_sheets:5,m2:190}]};
const legacyData=inventoryRows(legacy,rows);assert.equal(legacyData.boxes.length,0);assert.equal(legacyData.aggregateFallback,true);assert.equal(legacyData.totals[0].total_sheets,95);assert.equal(legacyData.totals[0].boxes,null);assert(legacyData.issues.some(x=>x.includes('legado')));
const legacyBook=createInventoryWorkbook(legacy,rows,XLSX);const legacySummary=Object.fromEntries(cells(legacyBook,'Resumo').slice(1));assert.equal(legacySummary['Duração em segundos'],754);assert.equal(legacySummary['Total de chapas'],95);assert.equal(cells(legacyBook,'Caixas').length,1);assert.equal(cells(legacyBook,'Totais')[1][6],'Não informado');
const partial=structuredClone(legacy);partial.data.box_snapshot=inv.data.box_snapshot.slice(0,8);
const partialData=inventoryRows(partial,rows);assert.equal(partialData.boxes.length,8);assert.equal(partialData.aggregateFallback,true);assert.equal(partialData.totals[0].total_sheets,95,'A missing historical box must not turn the recorded total into a partial balance.');
assert(partialData.issues.some(x=>x.includes('incompletos')));
const unknownTime=structuredClone(inv);delete unknownTime.data.duration_seconds;delete unknownTime.data.started_at;delete unknownTime.created_at;
assert.equal(Object.fromEntries(cells(createInventoryWorkbook(unknownTime,rows,XLSX),'Resumo').slice(1))['Duração em segundos'],'Sem base');
console.log('PASS: real XLSX workbook/round-trip, immutable box snapshots and physical loose counts, grouped quantities/area/avarias, full IDs/Unicode, duration/author, occurrences, literal formula-like text and conservative legacy fallback.');
