/** Observed physical sheet outflow between immutable local inventory counts. */
import {sku,catalogText,catalogKey} from './utils.js?v=20261127-avulsas-export';
import {matchesStockFilters,filterValues} from './analytics.js?v=20261201-lotes-filtros';

const norm=catalogKey;
const finite=value=>value!==undefined&&value!==null&&value!==''&&typeof value!=='boolean'&&Number.isFinite(Number(value));
const whole=value=>finite(value)&&Number.isSafeInteger(Number(value))&&Number(value)>=0;
const round=value=>Math.round((value+Number.EPSILON)*1e6)/1e6;
const stamp=value=>typeof value==='string'&&value.trim()?Date.parse(value):NaN;
const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value))?Date.parse(value+'T00:00:00Z'):NaN;
const read=row=>row?.data??row??{};
const specOf=raw=>{const s=read(raw);return{type:catalogText(s.type),color:catalogText(s.color),thickness_mm:Number(s.thickness_mm),width_mm:Number(s.width_mm),height_mm:Number(s.height_mm)};};
const validSpec=s=>!!s.type&&!!s.color&&['thickness_mm','width_mm','height_mm'].every(k=>Number.isFinite(s[k])&&s[k]>0);
const area=s=>s.width_mm*s.height_mm/1000000;
const actionOf=row=>String(row.data?.action??'').replace(/^stock_/,'');
const same=(a,b)=>norm(a)===norm(b);
const uniqueRows=rows=>{const seen=new Set();return rows.filter(row=>{if(!row?.id)return true;const key=row.kind+'|'+row.id;if(seen.has(key))return false;seen.add(key);return true;});};
function warehouses(inv,rows){
 const s=inv.data||{},explicit=s.warehouses??s.summary?.scope_warehouses;
 const values=Array.isArray(explicit)&&explicit.length?explicit:[...(s.summary?.groups??[]).map(g=>g.warehouse),...(s.box_snapshot??[]).map(b=>b.data?.warehouse),...rows.filter(r=>r.kind==='loose'&&r.parent_id===inv.id).map(r=>r.data?.warehouse)];
 return [...new Map(values.filter(v=>catalogText(v)).map(v=>[norm(v),catalogText(v)])).values()];
}
function missingAt(inv,warehouse,rows){
 const s=inv.data?.summary??{},total=whole(s.missing_boxes)?Number(s.missing_boxes):0,per=s.missing_by_warehouse;
 if(Array.isArray(per)){
  const sum=per.reduce((n,x)=>n+Number(x.missing_boxes??x.boxes??x.count??x.missing??0),0);
  if(!Number.isFinite(sum)||sum<total)return true;
  return per.some(x=>same(x.warehouse,warehouse)&&Number(x.missing_boxes??x.boxes??x.count??x.missing??0)>0);
 }
 if(per&&typeof per==='object'){
  const values=Object.values(per),sum=values.reduce((n,x)=>n+Number(typeof x==='object'?x?.missing_boxes??x?.boxes??x?.count??x?.missing??0:x),0);
  if(!Number.isFinite(sum)||sum<total)return true;
  const entry=Object.entries(per).find(([w])=>same(w,warehouse));return !!entry&&Number(typeof entry[1]==='object'?entry[1]?.missing_boxes??entry[1]?.boxes??entry[1]?.count??entry[1]?.missing??0:entry[1])>0;
 }
 return total>0||rows.some(r=>r.kind==='decision'&&r.parent_id===inv.id&&r.data?.outcome==='missing');
}
function quantities(raw,field){
 const s=read(raw),q=s[field],d=s.damaged??0;
 return whole(q)&&whole(d)&&Number(d)<=Number(q)?{quantity:Number(q),damaged:Number(d)}:null;
}
function addGroup(groups,raw,q,warehouse){
 const spec=specOf(raw),key=sku(spec);if(!groups.has(key))groups.set(key,{...spec,warehouse,sku:key,quantity:0,damaged:0});
 const group=groups.get(key);group.quantity+=q.quantity;group.damaged+=q.damaged;
}
/** A complete zero-count local scope is valid; missing data is never a zero. */
function snapshot(inv,warehouse,rows){
 if(missingAt(inv,warehouse,rows))return{error:'unresolved_missing_boxes'};
 const s=inv.data||{},groups=new Map();
 if(Array.isArray(s.box_snapshot)&&Array.isArray(s.expected)){
  const boxes=new Map(s.box_snapshot.map(r=>[r.id,r]));
  const scansByBox=new Map(),decisionsByBox=new Map();
  for(const row of rows){
   const map=row.kind==='scan'?scansByBox:row.kind==='decision'?decisionsByBox:null;if(!map)continue;
   const id=row.data?.box_id;if(!map.has(id))map.set(id,[]);map.get(id).push(row);
  }
  if(boxes.size!==s.box_snapshot.length||new Set(s.expected).size!==s.expected.length)return{error:'duplicate_snapshot_identity'};
  for(const id of s.expected){
   const box=boxes.get(id);if(!box)return{error:'missing_snapshot_box'};
   if(!same(box.data?.warehouse,warehouse))continue;
   const scans=scansByBox.get(id)||[],decisions=decisionsByBox.get(id)||[];
   if(decisions.length>1||scans.length&&decisions.length||!scans.length&&!decisions.length)return{error:'unresolved_box_count'};
   const outcome=decisions[0]?.data?.outcome;
   if(outcome==='missing')return{error:'unresolved_missing_boxes'};
   if(outcome==='opened')continue;
   if(!scans.length&&outcome!=='sealed')return{error:'invalid_box_decision'};
   const spec=specOf(box),q=quantities(box,'sheets');if(!validSpec(spec)||!q)return{error:'invalid_snapshot_quantity'};
   addGroup(groups,spec,q,warehouse);
  }
  for(const row of rows.filter(r=>r.kind==='loose'&&r.parent_id===inv.id&&same(r.data?.warehouse,warehouse))){
   const spec=specOf(row),q=quantities(row,'quantity');if(!validSpec(spec)||!q)return{error:'invalid_loose_count'};
   addGroup(groups,spec,q,warehouse);
  }
  // Modern summary and detailed count must agree, including a genuinely empty scope.
  if(Array.isArray(s.summary?.groups)){
   const summary=summaryGroups(s.summary.groups,warehouse);if(summary.error)return summary;
   if(!sameGroups(groups,summary.groups))return{error:'snapshot_summary_mismatch'};
  }
  return{groups,source:'immutable_snapshot'};
 }
 if(Array.isArray(s.summary?.groups)){const out=summaryGroups(s.summary.groups,warehouse);return{...out,source:'immutable_summary'};}
 return{error:'missing_quantitative_snapshot'};
}
function summaryGroups(lines,warehouse){
 const groups=new Map();
 for(const raw of lines){
  if(!catalogText(raw?.warehouse))return{error:'unknown_summary_warehouse'};
  if(!same(raw.warehouse,warehouse))continue;
  const s={...raw,sheets:raw.sheets??raw.total_sheets,damaged:raw.damaged??raw.damaged_sheets??0},spec=specOf(s),q=quantities(s,'sheets');
  if(!validSpec(spec)||!q)return{error:'invalid_summary_quantity'};
  addGroup(groups,spec,q,warehouse);
 }
 return{groups};
}
function sameGroups(a,b){
 const keys=new Set([...a.keys(),...b.keys()]);
 return [...keys].every(k=>(a.get(k)?.quantity??0)===(b.get(k)?.quantity??0)&&(a.get(k)?.damaged??0)===(b.get(k)?.damaged??0));
}
function selectedWarehouse(warehouse,filters){const values=filterValues(filters.warehouse);return !values.length||values.some(w=>same(w,warehouse));}
function newStats(){return{observed_sheets:0,observed_m2:0,manual_sheets:0,unexplained_sheets:0,positive_variation_sheets:0,net_outflow_sheets:0,comparisons:new Map(),reductions:new Set()};}
function accumulate(out,p){
 out.observed_sheets+=p.observed_sheets;out.observed_m2+=p.observed_sheets*area(p);out.manual_sheets+=p.manual_sheets;out.unexplained_sheets+=p.unexplained_sheets;out.positive_variation_sheets+=Math.max(0,p.variation_sheets);out.net_outflow_sheets+=p.net_outflow_sheets;
 out.comparisons.set(p.comparison_key,p.days);if(p.observed_sheets>0)out.reductions.add(p.comparison_key);
}
function finishStats(out){
 const days=[...out.comparisons.values()].reduce((n,d)=>n+d,0),count=out.comparisons.size;
 return{observed_sheets:out.observed_sheets,observed_m2:round(out.observed_m2),manual_sheets:out.manual_sheets,unexplained_sheets:out.unexplained_sheets,positive_variation_sheets:out.positive_variation_sheets,net_outflow_sheets:out.net_outflow_sheets,comparable_intervals:count,warehouse_days:days,intervals_with_outflow:out.reductions.size,average_daily_sheets:days?round(out.observed_sheets/days):null,frequency_percent:count?round(out.reductions.size/count*100):null};
}

/**
 * Counts include damaged sheets. Manual writeoffs are known outflow; the rest is
 * observed reduction, never identified automatically as sales, breakage or use.
 * The local day denominator is deduplicated across SKUs. Multi-day gaps remain
 * intervals and are not manufactured into daily transactions.
 */
export function buildConsumption(input,filters={}){
 if(!Array.isArray(input))throw new Error('Registros do inventário inválidos.');
 const rows=uniqueRows(input),closed=rows.filter(r=>r.kind==='inventory'&&r.data?.status==='closed').slice().sort((a,b)=>String(a.work_date??'').localeCompare(String(b.work_date??''))||stamp(a.data?.closed_at)-stamp(b.data?.closed_at)||String(a.id).localeCompare(String(b.id))),locations=new Map(),intervals=[],excluded=[];
 const boxes=rows.filter(r=>r.kind==='box'),moves=rows.filter(r=>r.kind==='stock_move'),children=new Map(),boxMoves=new Map(),snapshotCache=new Map();
 for(const row of rows)if(row.parent_id){if(!children.has(row.parent_id))children.set(row.parent_id,[]);children.get(row.parent_id).push(row);}
 for(const row of moves)if(row.data?.box_id&&['writeoff','transfer'].includes(actionOf(row))){if(!boxMoves.has(row.data.box_id))boxMoves.set(row.data.box_id,[]);boxMoves.get(row.data.box_id).push(row);}
 const countAt=(inv,warehouse)=>{const key=JSON.stringify([inv.id,norm(warehouse)]);if(!snapshotCache.has(key))snapshotCache.set(key,snapshot(inv,warehouse,children.get(inv.id)||[]));return snapshotCache.get(key);};
 for(const inv of closed)for(const warehouse of warehouses(inv,rows)){
  if(!selectedWarehouse(warehouse,filters))continue;
  const key=norm(warehouse);if(!locations.has(key))locations.set(key,[]);locations.get(key).push({inv,warehouse});
 }
 const allStats=newStats();
 for(const local of locations.values())for(let index=1;index<local.length;index++){
  const {inv:prev,warehouse}=local[index-1],curr=local[index].inv;
  if(filters.from&&curr.work_date<filters.from||filters.to&&curr.work_date>filters.to)continue;
  const days=(day(curr.work_date)-day(prev.work_date))/86400000,a=stamp(prev.data?.closed_at),b=stamp(curr.data?.closed_at),base={previous_id:prev.id,previous_inventory_id:prev.id,id:curr.id,inventory_id:curr.id,warehouse,from:prev.work_date,to:curr.work_date,date:curr.work_date,days};
  const skip=(reason,extra={})=>excluded.push({...base,reason,...extra});
  if(!Number.isFinite(days)||days<=0){skip('non_positive_calendar_interval');continue;}
  if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a){skip('missing_or_invalid_close_timestamps');continue;}
  const before=countAt(prev,warehouse),after=countAt(curr,warehouse);
  if(before.error||after.error){skip(before.error||after.error);continue;}
  const specs=new Map([...before.groups,...after.groups].map(([key,g])=>[key,g])),flows=new Map(),invalid=new Map();let unknownFlow=false;
  const flow=spec=>{const key=sku(spec);if(!flows.has(key))flows.set(key,{entries_sheets:0,transfers_in_sheets:0,transfers_out_sheets:0,manual_sheets:0});specs.set(key,spec);return flows.get(key);};
  const issue=(spec,reason)=>{if(validSpec(spec)){specs.set(sku(spec),spec);invalid.set(sku(spec),reason);}else unknownFlow=true;};
  for(const row of boxes){
   const s=row.data||{};if(s.source==='repack')continue;
   const time=stamp(s.received_at??row.created_at),original=s.received_warehouse??s.warehouse;
   if(Number.isFinite(time)&&(time<=a||time>b))continue;
   const related=boxMoves.get(row.id)||[],changed=related.length>0;
   const missingOriginal=changed&&(s.received_sheets===undefined||!s.received_warehouse);
   const relevant=same(original,warehouse)||missingOriginal&&related.some(m=>same(m.data.from_warehouse,warehouse)||same(m.data.to_warehouse,warehouse));
   if(!relevant)continue;
   const spec=specOf(row);if(!validSpec(spec)){issue(spec,'unknown_receipt_specification');continue;}if(!matchesStockFilters(spec,filters,{warehouse:false}))continue;
   if(!Number.isFinite(time)){issue(spec,'missing_receipt_timestamp');continue;}
   if(missingOriginal){issue(spec,'missing_original_receipt_metadata');continue;}
   const q=s.received_sheets??s.sheets;if(!validSpec(spec)||!whole(q)){issue(spec,'invalid_receipt_quantity');continue;}
   flow(spec).entries_sheets+=Number(q);
  }
  for(const row of moves){
   const s=row.data||{},action=actionOf(row);if(['unpack','repack'].includes(action))continue;
   const relevant=same(s.from_warehouse,warehouse)||same(s.to_warehouse,warehouse);if(!relevant)continue;
   const time=stamp(row.created_at);if(Number.isFinite(time)&&(time<=a||time>b))continue;
   const spec=specOf(row);if(!validSpec(spec)){issue(spec,'unknown_movement_specification');continue;}if(!matchesStockFilters(spec,filters,{warehouse:false}))continue;
   if(!Number.isFinite(time)){issue(spec,'missing_movement_timestamp');continue;}
   if(!['transfer','writeoff'].includes(action)){issue(spec,'unknown_stock_action');continue;}
   if(!validSpec(spec)||!whole(s.quantity)||!['box','loose'].includes(s.source)||!catalogText(s.from_warehouse)||(action==='transfer'&&!catalogText(s.to_warehouse))){issue(spec,'invalid_stock_movement');continue;}
   const f=flow(spec),q=Number(s.quantity);
   if(action==='writeoff'&&same(s.from_warehouse,warehouse))f.manual_sheets+=q;
   if(action==='transfer'){if(same(s.from_warehouse,warehouse))f.transfers_out_sheets+=q;if(same(s.to_warehouse,warehouse))f.transfers_in_sheets+=q;}
  }
  if(unknownFlow){skip('unknown_flow_specification');continue;}
  const comparison=JSON.stringify([norm(warehouse),prev.id,curr.id]),keys=[...specs.keys()].filter(key=>matchesStockFilters(specs.get(key),filters,{warehouse:false}));let comparable=0;
  for(const key of keys){
   const spec=specs.get(key);if(invalid.has(key)){skip(invalid.get(key),{sku:key,...specOf(spec)});continue;}
   const f=flows.get(key)||{entries_sheets:0,transfers_in_sheets:0,transfers_out_sheets:0,manual_sheets:0},previous=before.groups.get(key)?.quantity??0,current=after.groups.get(key)?.quantity??0;
   const expected=previous+f.entries_sheets+f.transfers_in_sheets-f.transfers_out_sheets;
   if(expected<0||expected-f.manual_sheets<0){skip('inconsistent_physical_flow',{sku:key,...specOf(spec)});continue;}
   const variation=current-(expected-f.manual_sheets),unexplained=Math.max(0,-variation),observed=f.manual_sheets+unexplained;
   const point={...base,...specOf(spec),sku:key,key:key+'|'+norm(warehouse),comparison_key:comparison,has_gap:days>1,previous_sheets:previous,current_sheets:current,...f,expected_sheets:expected,net_outflow_sheets:expected-current,variation_sheets:variation,unexplained_sheets:unexplained,observed_sheets:observed,average_daily_sheets:round(observed/days),source_before:before.source,source_after:after.source};
   intervals.push(point);accumulate(allStats,point);comparable++;
  }
  // Two explicitly empty warehouse counts still provide a valid zero interval.
  const glassFilter=['type','color','thickness','thickness_mm'].some(k=>filterValues(filters[k]).length);
  if(!keys.length&&!glassFilter&&!invalid.size){allStats.comparisons.set(comparison,days);}
  if(keys.length&&!comparable&&!invalid.size)skip('no_matching_quantitative_specification');
 }
 intervals.sort((a,b)=>String(a.to).localeCompare(String(b.to))||a.warehouse.localeCompare(b.warehouse,'pt-BR')||a.sku.localeCompare(b.sku));
 const groupMap=new Map(),dailyMap=new Map(),breakdowns={type:new Map(),color:new Map(),thickness:new Map()};
 for(const p of intervals){
  if(!groupMap.has(p.sku))groupMap.set(p.sku,{...specOf(p),sku:p.sku,stats:newStats()});accumulate(groupMap.get(p.sku).stats,p);
  if(!dailyMap.has(p.date))dailyMap.set(p.date,{date:p.date,from:p.from,to:p.to,has_gap:false,stats:newStats()});const daily=dailyMap.get(p.date);daily.from=daily.from<p.from?daily.from:p.from;daily.has_gap||=p.has_gap;accumulate(daily.stats,p);
  for(const[name,value]of [['type',p.type],['color',p.color],['thickness',String(p.thickness_mm)+' mm']]){const key=norm(value),map=breakdowns[name];if(!map.has(key))map.set(key,{label:value,stats:newStats()});accumulate(map.get(key).stats,p);}
 }
 const groups=[...groupMap.values()].map(({stats,...s})=>({...s,...finishStats(stats)}));
 const most=groups.slice().sort((a,b)=>b.observed_sheets-a.observed_sheets||(b.average_daily_sheets??0)-(a.average_daily_sheets??0)||a.sku.localeCompare(b.sku));
 const least=groups.slice().sort((a,b)=>a.observed_sheets-b.observed_sheets||(a.average_daily_sheets??0)-(b.average_daily_sheets??0)||a.sku.localeCompare(b.sku));
 const daily=[...dailyMap.values()].map(({stats,...d})=>({...d,...finishStats(stats)})).sort((a,b)=>a.date.localeCompare(b.date));
 const charts={};for(const[name,map]of Object.entries(breakdowns))charts['by_'+name]=[...map.values()].map(({stats,...s})=>({...s,...finishStats(stats),value:stats.observed_sheets,useful_sheets:stats.observed_sheets})).sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label,'pt-BR'));
 const kpis=finishStats(allStats);kpis.has_base=kpis.comparable_intervals>0;kpis.sku_comparisons=intervals.length;
 return{kpis,intervals,groups,daily,rankings:{most,least},charts,meta:{has_base:kpis.has_base,provisional:excluded.length>0,excluded_intervals:excluded,average_unit:'chapas/local/dia',frequency_unit:'comparações locais com saída / comparações locais válidas',date_reference:'end_of_observed_interval',gaps_are_intervals:true,formula:'manual_writeoffs + max(0, previous + entries + transfers_in - transfers_out - manual_writeoffs - current)',net_outflow_formula:'previous + entries + transfers_in - transfers_out - current'}};
}
