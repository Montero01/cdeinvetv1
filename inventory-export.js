/** Completed inventory exports use immutable count evidence, never live box balances. */
import {catalogKey,catalogText,sku} from './utils.js?v=20261127-avulsas-export';

const round=n=>Math.round((n+Number.EPSILON)*1e6)/1e6;
const text=value=>String(value??'').normalize('NFC');
const finite=value=>value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))?Number(value):null;
const count=value=>{const n=finite(value);return n!==null&&Number.isSafeInteger(n)&&n>=0?n:null;};
const labels={opened:'Aberta',sealed:'Fechada · conferência manual',missing:'Não localizada'};
const uniqueRows=rows=>{const seen=new Set();return rows.filter(row=>{if(!row.id)return true;if(seen.has(row.id))return false;seen.add(row.id);return true;});};
const area=(s,q)=>round(Number(s.width_mm)*Number(s.height_mm)/1000000*q);
const spec=s=>({type:catalogText(s.type),color:catalogText(s.color),thickness_mm:finite(s.thickness_mm),width_mm:finite(s.width_mm),height_mm:finite(s.height_mm),warehouse:catalogText(s.warehouse)});
const validSpec=s=>s.type&&s.color&&s.warehouse&&['thickness_mm','width_mm','height_mm'].every(k=>s[k]>0);
const numericCells=s=>[s.type,s.color,s.thickness_mm,s.width_mm,s.height_mm,s.warehouse];

/**
 * Return confirmed physical rows from a CLOSED inventory. A legacy count without
 * box_snapshot retains its recorded aggregate groups, with no fabricated box rows.
 */
export function inventoryRows(inv,rows=[]){
 if(!inv||inv.kind!=='inventory'||inv.data?.status!=='closed')throw new Error('Conclua o inventário antes de exportar a conferência.');
 if(!Array.isArray(rows))throw new Error('Os dados da conferência estão indisponíveis.');
 const evidence=uniqueRows(rows.filter(row=>row.parent_id===inv.id));
 const expected=new Set((Array.isArray(inv.data.expected)?inv.data.expected:[]).map(String));
 const hasSnapshot=Array.isArray(inv.data.box_snapshot),snapshots=new Map();
 for(const row of hasSnapshot?inv.data.box_snapshot:[])if(row?.id&&!snapshots.has(String(row.id)))snapshots.set(String(row.id),row);
 const scans=new Set(evidence.filter(row=>row.kind==='scan').map(row=>String(row.data?.box_id)));
 const decisionRows=evidence.filter(row=>row.kind==='decision');
 const decisionsByBox=new Map(decisionRows.map(row=>[String(row.data?.box_id),row]));
 const boxes=[],loose=[],issues=[],groups=new Map();
 function add(s,q,bad,isLoose){
  const key=sku(s)+'|'+catalogKey(s.warehouse);
  if(!groups.has(key))groups.set(key,{...s,boxes:0,sealed_sheets:0,loose_sheets:0,total_sheets:0,damaged:0,m2:0});
  const g=groups.get(key);g.boxes+=isLoose?0:1;g[isLoose?'loose_sheets':'sealed_sheets']+=q;g.total_sheets+=q;g.damaged+=bad;g.m2=round(g.m2+area(s,q));
 }
 for(const id of expected){
  const scanned=scans.has(id),decision=decisionsByBox.get(id);
  if(!scanned&&decision?.data?.outcome!=='sealed')continue;
  const row=snapshots.get(id),d=row?.data;
  if(!d){issues.push('Sem snapshot da caixa '+id+'; o saldo atual não foi usado como histórico.');continue;}
  const s=spec(d),q=count(d.sheets),bad=count(d.damaged??0);
  if(!validSpec(s)||q===null||bad===null||bad>q){issues.push('Snapshot inválido da caixa '+id+'.');continue;}
  const entry={id,code:text(d.code||id),invoice:text(d.invoice),...s,sheets:q,damaged:bad,m2:area(s,q),method:scanned?'Leitura QR / barras':'Conferência manual',created_by_name:text((scanned?evidence.find(x=>x.kind==='scan'&&String(x.data?.box_id)===id):decision)?.created_by_name),notes:text(decision?.data?.notes)};
  boxes.push(entry);add(s,q,bad,false);
 }
 for(const row of evidence.filter(row=>row.kind==='loose')){
  const d=row.data??{},s=spec(d),q=count(d.quantity),bad=count(d.damaged??0);
  if(!validSpec(s)||q===null||bad===null||bad>q){issues.push('Contagem avulsa inválida: '+text(row.id)+'.');continue;}
  const entry={id:text(row.id),...s,quantity:q,damaged:bad,m2:area(s,q),notes:text(d.notes),created_by_name:text(row.created_by_name)};
  loose.push(entry);add(s,q,bad,true);
 }
 const decisions=decisionRows.filter(row=>expected.has(String(row.data?.box_id))).map(row=>{
  const id=String(row.data.box_id),b=snapshots.get(id)?.data;
  return{id:text(row.id),box_id:id,code:text(b?.code||id),outcome:text(row.data.outcome),status:labels[row.data.outcome]||text(row.data.outcome),notes:text(row.data.notes),created_by_name:text(row.created_by_name),created_at:text(row.created_at)};
 });
 let totals=[...groups.values()],aggregateFallback=false;
 const recorded=inv.data.summary?.groups;
 if((!hasSnapshot&&(expected.size||(Array.isArray(recorded)&&recorded.length)))||issues.length){
  aggregateFallback=true;
  issues.unshift(hasSnapshot?'Alguns detalhes históricos estão incompletos; consulte os grupos gravados no encerramento.':'Inventário legado sem snapshot: as caixas individuais não puderam ser reconstruídas com segurança.');
  if(Array.isArray(recorded)){
   totals=recorded.flatMap(g=>{
    const s=spec(g),q=count(g.sheets??g.total_sheets),bad=count(g.damaged??g.damaged_sheets),sealed=count(g.sealed_sheets),avulsas=count(g.loose_sheets);
    if(!validSpec(s)||q===null||bad===null||bad>q){issues.push('Grupo histórico incompleto; consulte o resumo do encerramento.');return[];}
    return[{...s,boxes:null,sealed_sheets:sealed,loose_sheets:avulsas,total_sheets:q,damaged:bad,m2:finite(g.m2)??area(s,q)}];
   });
  }else{totals=[];issues.push('Não há grupos históricos suficientes para reconstruir os totais por vidro.');}
 }
 const sort=(a,b)=>a.warehouse.localeCompare(b.warehouse,'pt-BR')||sku(a).localeCompare(sku(b))||text(a.code||a.id).localeCompare(text(b.code||b.id));
 boxes.sort(sort);loose.sort(sort);totals.sort(sort);
 return{boxes,loose,decisions,totals,issues,hasSnapshot,aggregateFallback};
}

function appendSheet(book,XLSX,name,matrix){
 // aoa_to_sheet receives only scalar values. In particular user text never
 // becomes a cell object with an `f` (formula) or `l` (external link) property.
 const safe=matrix.map(row=>row.map(value=>typeof value==='number'&&Number.isFinite(value)?value:text(value)));
 const sheet=XLSX.utils.aoa_to_sheet(safe);
 sheet['!cols']=(safe[0]||[]).map((_,index)=>({wch:Math.min(60,Math.max(12,...safe.slice(0,101).map(row=>String(row[index]??'').length+2)))}));
 if(safe.length>1&&safe[0]?.length>1)sheet['!autofilter']={ref:XLSX.utils.encode_range({s:{r:0,c:0},e:{r:safe.length-1,c:safe[0].length-1}})};
 XLSX.utils.book_append_sheet(book,sheet,name);
}

/** Build an XLSX workbook; the caller owns writeFile and its authenticated UI. */
export function createInventoryWorkbook(inv,rows,XLSX,{consumption}={}){
 if(!XLSX?.utils?.aoa_to_sheet||!XLSX?.utils?.book_new||!XLSX?.utils?.book_append_sheet)throw new Error('A exportação XLSX está indisponível. Atualize a página.');
 const data=inventoryRows(inv,rows),book=XLSX.utils.book_new(),summary=inv.data.summary??{};
 const start=inv.data.started_at||inv.created_at,end=inv.data.closed_at;
 let duration=finite(inv.data.duration_seconds);
 if(duration===null){const a=Date.parse(start),b=Date.parse(end);duration=Number.isFinite(a)&&Number.isFinite(b)&&b>=a?Math.floor((b-a)/1000):null;}
 const sealed=data.aggregateFallback?count(summary.sealed_sheets):data.boxes.reduce((n,b)=>n+b.sheets,0),avulsas=data.loose.reduce((n,b)=>n+b.quantity,0);
 const total=data.aggregateFallback?count(summary.total_sheets):Number(sealed)+avulsas;
 const metadata=[['Informação','Valor'],['Inventário ID',inv.id],['Data da conferência',inv.work_date],['Situação','Concluído'],['Galpões / locais',(inv.data.warehouses||summary.scope_warehouses||[]).map(catalogText).join(' · ')],['Iniciado por',inv.created_by_name||inv.created_by],['Concluído por',inv.data.closed_by_name||inv.data.closed_by],['Início',start||'Não informado'],['Conclusão',end||'Não informado'],['Duração em segundos',duration??'Sem base'],['Fuso operacional','America/Manaus'],['Caixas fechadas',data.aggregateFallback?count(summary.sealed_boxes):data.boxes.length],['Chapas em caixa',sealed??'Sem base'],['Chapas avulsas',data.aggregateFallback?count(summary.loose_sheets):avulsas],['Total de chapas',total??'Sem base'],['Avarias',data.aggregateFallback?count(summary.sealed_damaged)!==null&&count(summary.loose_damaged)!==null?Number(summary.sealed_damaged)+Number(summary.loose_damaged):'Sem base':data.totals.reduce((n,g)=>n+g.damaged,0)],['Total físico m²',data.aggregateFallback?finite(summary.total_m2):round(data.totals.reduce((n,g)=>n+g.m2,0))],['Caixas abertas',count(summary.opened_boxes)??data.decisions.filter(d=>d.outcome==='opened').length],['Caixas não localizadas',count(summary.missing_boxes)??data.decisions.filter(d=>d.outcome==='missing').length],...data.issues.map(issue=>['Aviso',issue])];
 appendSheet(book,XLSX,'Resumo',metadata);
 appendSheet(book,XLSX,'Caixas',[['Caixa ID','Código completo','Nota Fiscal','Tipo','Cor','Espessura mm','Largura mm','Altura mm','Galpão','Chapas','Avarias','Área física m²','Forma','Conferência','Responsável','Observações'],...data.boxes.map(b=>[b.id,b.code,b.invoice,...numericCells(b),b.sheets,b.damaged,b.m2,'Caixa fechada',b.method,b.created_by_name,b.notes])]);
 appendSheet(book,XLSX,'Avulsas',[['Registro ID','Tipo','Cor','Espessura mm','Largura mm','Altura mm','Galpão','Chapas','Avarias','Área física m²','Forma','Responsável','Observações'],...data.loose.map(b=>[b.id,...numericCells(b),b.quantity,b.damaged,b.m2,'Chapas avulsas',b.created_by_name,b.notes])]);
 appendSheet(book,XLSX,'Totais',[['Tipo','Cor','Espessura mm','Largura mm','Altura mm','Galpão','Caixas fechadas','Chapas em caixa','Chapas avulsas','Total de chapas','Avarias','Área física m²'],...data.totals.map(g=>[...numericCells(g),g.boxes??'Não informado',g.sealed_sheets??'Não informado',g.loose_sheets??'Não informado',g.total_sheets,g.damaged,g.m2])]);
 appendSheet(book,XLSX,'Ocorrências',[['Registro ID','Caixa ID','Código completo','Situação','Observação / ocorrência','Responsável','Registrado em'],...data.decisions.map(d=>[d.id,d.box_id,d.code,d.status,d.notes,d.created_by_name,d.created_at])]);
 const intervals=Array.isArray(consumption)?consumption:consumption?.intervals;
 if(Array.isArray(intervals))appendSheet(book,XLSX,'Consumo',[['De','Até','Dias do intervalo','Galpão','Tipo','Cor','Espessura mm','Largura mm','Altura mm','Chapas anteriores','Chapas atuais','Entradas','Transferências recebidas','Transferências enviadas','Baixas manuais','Consumo observado','Variação'],...intervals.map(r=>[r.from??r.previous_date,r.to??r.date,r.days??r.elapsed_days,r.warehouse,r.type,r.color,r.thickness_mm,r.width_mm,r.height_mm,r.previous_sheets??r.previous_physical_sheets,r.current_sheets??r.current_physical_sheets,r.receipts??r.entries_sheets,r.transfers_in??r.transfers_in_sheets,r.transfers_out??r.transfers_out_sheets,r.manual_sheets??r.confirmed_manual_sheets,r.observed_sheets??r.total_estimated_reduction,r.variation??r.delta_sheets])]);
 return book;
}
