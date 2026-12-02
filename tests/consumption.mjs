import assert from 'node:assert/strict';
import {buildConsumption} from '../consumption.js';

const G1='G1',G2='G2';
const spec={type:'Comum',color:'Incolor',thickness_mm:6,width_mm:2000,height_mm:1000};
const group=(quantity,warehouse=G1,extra={})=>({...spec,warehouse,sheets:quantity,damaged:0,...extra});
const legacy=(id,date,groups,locations=[G1],extra={})=>({id,kind:'inventory',work_date:date,created_at:date+'T08:00:00Z',data:{status:'closed',warehouses:locations,closed_at:date+'T12:00:00Z',summary:{groups,missing_boxes:0},...extra}});
const move=(id,action,quantity,from=G1,to=null,extra={})=>({id,kind:'stock_move',created_at:'2026-12-02T10:00:00Z',data:{...spec,source:'loose',action,quantity,damaged:0,from_warehouse:from,to_warehouse:to,...extra}});
const receipt=(id,quantity,warehouse=G1,extra={})=>({id,kind:'box',created_at:'2026-12-02T09:00:00Z',data:{...spec,warehouse,sheets:quantity,damaged:0,status:'sealed',...extra}});
const before=legacy('before','2026-12-01',[group(100)]),after=legacy('after','2026-12-02',[group(95)]);
let c=buildConsumption([before,after]);
assert.equal(c.kpis.observed_sheets,5);assert.equal(c.kpis.manual_sheets,0);assert.equal(c.kpis.unexplained_sheets,5);assert.equal(c.kpis.average_daily_sheets,5);assert.equal(c.kpis.frequency_percent,100);assert.equal(c.intervals[0].variation_sheets,-5);assert.equal(c.groups[0].observed_sheets,5);assert.equal(c.charts.by_type[0].label,'Comum');assert.equal(c.charts.by_type[0].value,5);

// Ten immutable ten-sheet boxes, then nine closed boxes plus five loose sheets.
const boxes=Array.from({length:10},(_,i)=>({id:'box-'+i,kind:'box',created_at:'2026-11-30T10:00:00Z',data:{...spec,warehouse:G1,sheets:10,damaged:0,status:i===9?'opened':'sealed',code:'CDE-'+i}}));
const snapshot=structuredClone(boxes).map(row=>({...row,data:{...row.data,status:'sealed'}}));
const physicalBefore={...before,data:{...before.data,expected:boxes.map(row=>row.id),box_snapshot:snapshot}};
const physicalAfter={...after,data:{...after.data,expected:boxes.map(row=>row.id),box_snapshot:snapshot}};
const scans=boxes.flatMap((b,i)=>[{id:'previous-scan-'+i,kind:'scan',parent_id:'before',data:{box_id:b.id}},...(i<9?[{id:'current-scan-'+i,kind:'scan',parent_id:'after',data:{box_id:b.id}}]:[])]);
const loose={id:'loose',kind:'loose',parent_id:'after',data:{...spec,warehouse:G1,quantity:5,damaged:0}};
const decision={id:'opened',kind:'decision',parent_id:'after',data:{box_id:'box-9',outcome:'opened'}};
const physical=[physicalBefore,physicalAfter,...boxes,...scans,loose,decision];
c=buildConsumption(physical);assert.equal(c.intervals[0].previous_sheets,100);assert.equal(c.intervals[0].current_sheets,95);assert.equal(c.kpis.observed_sheets,5);assert.equal(c.intervals[0].source_before,'immutable_snapshot');
// Later changes to the live box never rewrite either historical snapshot.
const mutated=physical.map(row=>row.kind==='box'?{...row,data:{...row.data,sheets:0,warehouse:G2,status:'depleted'}}:row);
assert.equal(buildConsumption(mutated).kpis.observed_sheets,5);
// Opening events are neutral; loose physically counted replaces their capacity.
assert.equal(buildConsumption([...physical,move('unpack','unpack',10,G1,G1,{source:'box',box_id:'box-9'})]).kpis.observed_sheets,5);
const missingScan=physical.filter(row=>row.id!=='current-scan-0');c=buildConsumption(missingScan);assert.equal(c.kpis.has_base,false);assert.equal(c.kpis.average_daily_sheets,null);assert.equal(c.meta.excluded_intervals[0].reason,'unresolved_box_count');
const tamperedSummary=physical.map(row=>row.id==='after'?{...row,data:{...row.data,summary:{...row.data.summary,groups:[group(105)]}}}:row);
assert.equal(buildConsumption(tamperedSummary).meta.excluded_intervals[0].reason,'snapshot_summary_mismatch');

// New physical receipts are expected stock; a repacked box is not a receipt.
const withIncoming=legacy('after','2026-12-02',[group(115)]);
c=buildConsumption([before,withIncoming,receipt('in',20)]);assert.equal(c.intervals[0].entries_sheets,20);assert.equal(c.kpis.observed_sheets,5);
c=buildConsumption([before,withIncoming,receipt('in',20),receipt('packed',50,G1,{source:'repack'})]);assert.equal(c.kpis.observed_sheets,5);
// Receipt quantities/warehouse stay original despite later row transfer/writeoff.
c=buildConsumption([before,withIncoming,receipt('in',2,G2,{received_sheets:20,received_warehouse:G1,received_at:'2026-12-02T09:00:00Z'}),move('later','writeoff',18,G2,null,{source:'box',box_id:'in'})]);assert.equal(c.kpis.observed_sheets,5);

// Transfers preserve the total; no consumption is manufactured at either site.
const twoBefore=legacy('b','2026-12-01',[group(100,G1),group(50,G2)],[G1,G2]);
const twoAfter=legacy('a','2026-12-02',[group(90,G1),group(60,G2)],[G1,G2]);
const transfer=move('t','transfer',10,G1,G2);
c=buildConsumption([twoBefore,twoAfter,transfer]);assert.equal(c.kpis.observed_sheets,0);assert.equal(c.kpis.warehouse_days,2);assert.equal(c.kpis.comparable_intervals,2);assert.equal(c.kpis.frequency_percent,0);assert.equal(c.intervals.find(i=>i.warehouse===G1).transfers_out_sheets,10);assert.equal(c.intervals.find(i=>i.warehouse===G2).transfers_in_sheets,10);
c=buildConsumption([twoBefore,twoAfter,transfer,transfer]);assert.equal(c.kpis.observed_sheets,0,'duplicate ledger identity is counted once');
// Confirmed removals and residual observed reductions are each counted once.
const manual=move('manual','writeoff',3);
c=buildConsumption([before,after,manual]);assert.equal(c.kpis.manual_sheets,3);assert.equal(c.kpis.unexplained_sheets,2);assert.equal(c.kpis.observed_sheets,5);assert.equal(c.kpis.average_daily_sheets,5);
c=buildConsumption([before,legacy('after','2026-12-02',[group(105)])]);assert.equal(c.kpis.observed_sheets,0);assert.equal(c.intervals[0].net_outflow_sheets,-5);assert.equal(c.intervals[0].variation_sheets,5);assert.equal(c.kpis.positive_variation_sheets,5);
c=buildConsumption([before,after,move('manual','writeoff',10)]);assert.equal(c.kpis.manual_sheets,10);assert.equal(c.kpis.observed_sheets,10,'confirmed removals remain known outflow even with a positive adjustment');assert.equal(c.intervals[0].variation_sheets,5);assert.equal(c.kpis.unexplained_sheets,0);

// Do not invent daily observations between three-day-separated physical counts.
c=buildConsumption([before,legacy('gap','2026-12-04',[group(85)])]);assert.equal(c.kpis.observed_sheets,15);assert.equal(c.kpis.average_daily_sheets,5);assert.equal(c.daily.length,1);assert.equal(c.daily[0].date,'2026-12-04');assert.equal(c.daily[0].has_gap,true);assert.equal(c.intervals[0].days,3);
// Local scopes are independent; comparing G1 to a G2 count is not a daily variation.
c=buildConsumption([before,legacy('g2','2026-12-02',[group(3,G2)],[G2])]);assert.equal(c.kpis.has_base,false);assert.equal(c.kpis.observed_sheets,0);assert.equal(c.kpis.average_daily_sheets,null);assert.equal(c.kpis.frequency_percent,null);assert.equal(c.groups.length,0);
assert.equal(buildConsumption([before]).kpis.average_daily_sheets,null);
assert.equal(buildConsumption([before,{...after,data:{...after.data,closed_at:undefined}}]).kpis.has_base,false);
assert.equal(buildConsumption([before,legacy('after','2026-12-01',[group(95)])]).kpis.has_base,false);

// Unknown/missing physical counts or flow timestamps are not interpreted as zero.
const notLocated={...after,data:{...after.data,summary:{...after.data.summary,missing_boxes:1,missing_by_warehouse:[{warehouse:G1,boxes:1}]}}};
c=buildConsumption([before,notLocated]);assert.equal(c.kpis.has_base,false);assert.equal(c.meta.excluded_intervals[0].reason,'unresolved_missing_boxes');
c=buildConsumption([before,{...after,data:{...after.data,summary:{total_sheets:95}}}]);assert.equal(c.kpis.has_base,false);assert.equal(c.meta.excluded_intervals[0].reason,'missing_quantitative_snapshot');
c=buildConsumption([before,after,{...manual,created_at:undefined}]);assert.equal(c.kpis.has_base,false);assert.equal(c.meta.excluded_intervals[0].reason,'missing_movement_timestamp');
c=buildConsumption([before,after,{...receipt('no-time',20),created_at:undefined}]);assert.equal(c.kpis.has_base,false);assert.equal(c.meta.excluded_intervals[0].reason,'missing_receipt_timestamp');
c=buildConsumption([before,after,receipt('changed',2),move('changed-transfer','transfer',20,G1,G2,{source:'box',box_id:'changed'})]);assert.equal(c.kpis.has_base,false);assert.equal(c.meta.excluded_intervals[0].reason,'missing_original_receipt_metadata');

// Several SKUs in one warehouse/day count as one local-day denominator.
const alt={type:'Laminado',color:'Verde',thickness_mm:8,width_mm:3000,height_mm:2000};
const multiBefore=legacy('b','2026-12-01',[group(100),group(20,G1,alt),group(15,G2)],[G1,G2]);
const multiAfter=legacy('a','2026-12-02',[group(95),group(20,G1,alt),group(10,G2)],[G1,G2]);
c=buildConsumption([multiBefore,multiAfter]);assert.equal(c.intervals.length,3);assert.equal(c.kpis.observed_sheets,10);assert.equal(c.kpis.warehouse_days,2);assert.equal(c.kpis.average_daily_sheets,5);assert.equal(c.groups.length,2);assert.equal(c.groups.find(g=>g.type==='Comum').average_daily_sheets,5);assert.equal(c.groups.find(g=>g.type==='Laminado').average_daily_sheets,0);assert.equal(c.groups.find(g=>g.type==='Laminado').frequency_percent,0);assert.equal(c.rankings.least[0].type,'Laminado');assert.equal(c.rankings.most[0].type,'Comum');assert.equal(c.charts.by_type.find(x=>x.label==='Comum').warehouse_days,2);
const source=[multiBefore,multiAfter],frozen=JSON.stringify(source);
c=buildConsumption(source,{warehouse:[' G1 ','g2','G1'],type:['Comum','Laminado'],color:['Incolor','Verde'],thickness_mm:[6,'8,0']});assert.equal(c.kpis.observed_sheets,10);assert.equal(c.kpis.warehouse_days,2);assert.equal(JSON.stringify(source),frozen,'BI never changes source rows or filters');
c=buildConsumption(source,{warehouse:[G1],type:['Laminado'],color:['Verde'],thickness_mm:['08.00']});assert.equal(c.kpis.observed_sheets,0);assert.equal(c.kpis.has_base,true);assert.equal(c.groups.length,1);assert.equal(c.groups[0].type,'Laminado');
assert.equal(buildConsumption(source,{type:['Espelho']}).kpis.has_base,false,'unknown selection does not manufacture a zero baseline');
assert.equal(buildConsumption(source,{from:'2026-12-03'}).intervals.length,0);assert.equal(buildConsumption(source,{to:'2026-12-01'}).intervals.length,0);
console.log('PASS: observed sheet consumption by immutable SKU/local counts, opening-neutral 100→95 example, preserved original receipts, neutral transfers/repacking, manual outflow counted once, signed adjustments, genuine daily coverage/frequency and gaps, missing-base exclusions, multi-filters and rankings without duplicate denominators.');
