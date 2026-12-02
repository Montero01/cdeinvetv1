import * as U from './utils.js?v=20261127-avulsas-export';
import {buildAnalytics,validateRule,currentStock,stockItemRows,stockSummaryRows,matchesStockFilters} from './analytics.js?v=20261201-lotes-filtros';
import {renderInventoryChart} from './charts.js?v=20261202-rotina';
import {photoSource,formatEntryDate} from './photos.js?v=20261126-photo';
import {createMultiFilter} from './filters.js?v=20261201-lotes-filtros';
import {buildConsumption} from './consumption.js?v=20261202-rotina';
import {createInventoryWorkbook,inventoryRows} from './inventory-export.js?v=20261202-rotina';

const $=id=>document.getElementById(id);
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
const append=(n,...children)=>{children.filter(Boolean).forEach(c=>n.append(c));return n;};
const btn=(text,fn,cls='')=>{const b=el('button','button '+cls,text);b.type='button';b.addEventListener('click',fn);return b;};
const num=(x,d=2)=>Number(x||0).toLocaleString('pt-BR',{maximumFractionDigits:d});
const dateText=x=>x?new Date(String(x).length===10?x+'T12:00:00':x).toLocaleDateString('pt-BR'):'—';
const nowDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Manaus',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const unique=xs=>[...new Set(xs.filter(x=>x!==undefined&&x!==null&&x!==''))];
let db,context,rows=[],currentPage='overview',toastTimer,modalCleanup,loading=false,labelObserver,stockExportPending=false;
let refreshSequence=0,inventoryClock=null,consumptionGrouping='type',consumptionOpen=false;
let dashboardFilters={warehouse:'',type:'',color:'',thickness_mm:'',from:'',to:''};
const chartOpen={type:true,warehouse:true,condition:true,evolution:true,purchase:true,distribution:true,variation:true};
const chartMetrics={type:'sheets',warehouse:'sheets',evolution:'sheets',distribution:'sheets'};
const chartGrouping={type:'type',distribution:'color'};
const navs=[['overview','◫','Visão geral'],['entries','↓','Entradas'],['daily','▦','Inventário diário'],['items','▣','Itens'],['movements','⇄','Movimentações'],['catalog','≡','Cadastros'],['history','↺','Histórico']];
const kinds=kind=>rows.filter(r=>r.kind===kind);
const active=()=>kinds('inventory').find(r=>r.data.status==='active');
function inventoryLocations(inv){return (inv?.data?.warehouses||[]).map(U.catalogText);}
function locationCaption(inv){return inventoryLocations(inv).join(' · ')||'Locais não informados';}
function inventoryBoxes(inv){const source=Array.isArray(inv?.data?.box_snapshot)?inv.data.box_snapshot:kinds('box'),byId=new Map(source.map(row=>[row.id,row]));return (inv?.data?.expected||[]).map(id=>byId.get(id)).filter(Boolean);}
function warehouseLocked(name){return inventoryLocations(active()).some(value=>U.catalogKey(value)===U.catalogKey(name));}
function availableEntryWarehouses(){return catalogValues('warehouse').filter(name=>!warehouseLocked(name));}
const boxName=b=>{const d=b.data||b;return `${U.catalogText(d.type)} · ${U.catalogText(d.color)} · ${num(d.thickness_mm)} mm · ${num(d.width_mm,0)} × ${num(d.height_mm,0)} mm`;};
function codeNode(tag,cls,code,prefix=''){const node=el(tag,cls,prefix+U.shortCode(code));node.title=String(code||'');return node;}
function stockExports(){
 const wrap=el('div','stock-export-actions toolbar');
 function control(label,mode){const button=btn(label,async()=>{
  if(stockExportPending)return;const owner=context;if(!owner)return;stockExportPending=true;document.querySelectorAll('.stock-export-actions button').forEach(n=>n.disabled=true);
  try{const updated=await refresh(owner);if(context!==owner)return;if(!updated){toast('Os dados foram atualizados durante a preparação. Tente exportar novamente.',true);return;}const matrix=mode==='summary'?stockSummaryRows(rows):stockItemRows(rows);downloadCSV(matrix,`estoque-${mode==='summary'?'resumo':'itens'}-todos-locais-${nowDate()}.csv`);toast('Estoque atual exportado para CSV.');}
  catch(error){if(context===owner)toast(error.message,true);}finally{stockExportPending=false;document.querySelectorAll('.stock-export-actions button').forEach(n=>n.disabled=false);}
 },'export');button.title='Estoque físico atual · todos os locais autorizados';return button;}
 wrap.append(control('Exportar resumo CSV','summary'),control('Exportar itens CSV','items'),el('small','muted','Estoque atual · todos os locais'));return wrap;
}
function toast(message,error=false){clearTimeout(toastTimer);$('toast').textContent=message;$('toast').className='toast'+(error?' error':'');$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,6000);}
function notice(text,kind=''){return el('p','notice '+kind,text);}
function empty(text){return el('p','empty-state',text);}
function card(title){const n=el('section','card');if(title)n.append(el('h2','',title));return n;}
function title(text,caption,actions=[]){const h=el('div','view-heading');append(h,append(el('div'),el('span','eyebrow','CDE · INVENTÁRIO DIÁRIO'),el('h1','',text),caption?el('p','muted',caption):null),append(el('div','toolbar'),...actions));return h;}
function setMenu(open){document.body.classList.toggle('menu-open',open);$('nav-backdrop').hidden=!open;$('menu-toggle').textContent=open?'× Fechar':'☰ Menu';$('menu-toggle').setAttribute('aria-expanded',String(open));}
function renderNav(){const nav=$('sidebar-nav');nav.replaceChildren();navs.forEach(([key,icon,label])=>{const b=btn(icon+'  '+label,()=>navigate(key),'nav-button'+(currentPage===key?' active':''));b.setAttribute('aria-current',currentPage===key?'page':'false');nav.append(b);});}
function navigate(key){location.hash=key;setMenu(false);if(location.hash.slice(1)===key)render();}
function showError(host,e){host.replaceChildren(notice(e?.message||'Não foi possível concluir. Tente novamente.','error'));host.hidden=false;}
function readableError(e){const m=e?.message||String(e);if(/jwt|session|token.*expired/i.test(m))return 'Sua sessão expirou. Saia e entre novamente com o acesso do PDI.';return m;}
async function rpc(name,args){const {data,error}=await db.rpc(name,args);if(error)throw new Error(readableError(error));return data;}
function sender(){const ids=new Map();return async(action,payload)=>{const key=action+JSON.stringify(payload);if(!ids.has(key))ids.set(key,crypto.randomUUID());return rpc('invd_command',{p_action:action,p_request_id:ids.get(key),p_payload:payload});};}
async function refresh(expectedContext=context){if(context!==expectedContext)return false;const sequence=++refreshSequence;let out=[],offset=0;while(true){const page=await rpc('invd_list',{p_offset:offset,p_limit:500});if(context!==expectedContext||sequence!==refreshSequence)return false;const list=Array.isArray(page)?page:page?.rows||[];out.push(...list);if(list.length<500)break;offset+=500;if(offset>100000)throw new Error('Base muito extensa. Contate a gestão para revisar a consulta.');}if(context!==expectedContext||sequence!==refreshSequence)return false;rows=out;return true;}
async function refreshRender(){await refresh();render();}
function field(form,label,name,type='text',value='',required=false){const box=el('div','field');const id='f-'+name+'-'+crypto.randomUUID().slice(0,6);const l=el('label','',label);l.htmlFor=id;let control;if(type==='select'){control=el('select');}else if(type==='textarea'){control=el('textarea');}else{control=el('input');control.type=type;}if(type==='textarea')control.maxLength=2000;if(type==='url')control.maxLength=2000;control.id=id;control.name=name;control.value=value??'';control.required=required;box.append(l,control);form.append(box);return control;}
function options(control,values,placeholder='Selecione…'){control.replaceChildren();if(placeholder!==null){const o=el('option','',placeholder);o.value='';control.append(o);}for(const value of values){const pair=Array.isArray(value)?value:[value,value];const o=el('option','',pair[1]);o.value=pair[0];control.append(o);}}
function catalogValueKey(category,value){const text=U.catalogText(value);return category==='thickness'&&text&&Number.isFinite(Number(text.replace(',','.')))?String(Number(text.replace(',','.'))):U.catalogKey(text);}
function catalogEntries(category){
 const found=new Map();for(const row of kinds('catalog').filter(r=>r.data.category===category)){const key=catalogValueKey(category,row.data.value),value=category==='thickness'?key:U.catalogText(row.data.value);if(value&&!found.has(key))found.set(key,{row,key,value,category});}return [...found.values()];
}
function catalogValues(category){return catalogEntries(category).map(entry=>entry.value);}
function catalogUsedKeys(){
 const used={type:new Set(),color:new Set(),thickness:new Set(),warehouse:new Set()};
 function add(spec){if(!spec||typeof spec!=='object')return;for(const category of ['type','color','thickness']){const value=category==='thickness'?spec.thickness_mm:spec[category];if(value!==undefined&&value!==null&&U.catalogText(value))used[category].add(catalogValueKey(category,value));}for(const key of ['warehouse','received_warehouse','from_warehouse','to_warehouse'])if(U.catalogText(spec[key]))used.warehouse.add(catalogValueKey('warehouse',spec[key]));}
 for(const row of rows){if(['box','loose','reorder_rule','stock_move'].includes(row.kind)){add(row.data);if(row.kind==='stock_move')add(row.data.spec);}if(row.kind==='inventory'){for(const value of Array.isArray(row.data.warehouses)?row.data.warehouses:[])used.warehouse.add(catalogValueKey('warehouse',value));for(const snapshot of Array.isArray(row.data.box_snapshot)?row.data.box_snapshot:[])add(snapshot.data);for(const group of Array.isArray(row.data.summary?.groups)?row.data.summary.groups:[])add(group);}}
 return used;
}
function glassFields(form,{box=false}={}){const fields={};for(const [key,label,cat]of [['type','Tipo de vidro','type'],['color','Cor do vidro','color'],['thickness_mm','Espessura · mm','thickness'],['warehouse','Galpão / local','warehouse']]){const input=field(form,label,key,'select','',true);options(input,catalogValues(cat));fields[key]=input;}for(const[key,label]of [['width_mm','Largura da chapa · mm'],['height_mm','Altura da chapa · mm'],[box?'sheets':'quantity',box?'Chapas por caixa':'Quantidade de chapas avulsas'],['damaged','Chapas avariadas · incluídas no total']]){const input=field(form,label,key,'number',key==='damaged'?0:'',key!=='damaged');const dimension=key==='width_mm'||key==='height_mm';input.min=key==='damaged'?'0':dimension?'0.001':'1';input.step=dimension?'0.001':'1';input.max=dimension?'20000':'100000';fields[key]=input;}return fields;}
const values=fields=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]));
function openModal(name,build){closeModal();const overlay=el('div','modal-overlay');const dialog=el('section','app-modal');dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');const heading=el('h2','',name);heading.id='modal-title';dialog.setAttribute('aria-labelledby',heading.id);const close=btn('Fechar',closeModal,'small');const header=append(el('header','dialog-header'),heading,close);const body=el('div','dialog-body');append(dialog,header,body);overlay.append(dialog);$('modal-root').append(overlay);const previous=document.activeElement;const key=e=>{if(e.key==='Escape')closeModal();if(e.key==='Tab'){const focusable=[...dialog.querySelectorAll('button,input,select,textarea,a[href]')].filter(n=>!n.disabled&&n.getClientRects().length);if(!focusable.length)return;const first=focusable[0],last=focusable.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};document.addEventListener('keydown',key);modalCleanup=()=>{document.removeEventListener('keydown',key);if(previous?.isConnected)previous.focus();};document.body.classList.add('modal-open');build(body,dialog);setTimeout(()=>dialog.querySelector('input,select,textarea,button')?.focus(),0);return body;}
function closeModal(){modalCleanup?.();modalCleanup=null;$('modal-root').replaceChildren();document.body.classList.remove('modal-open');}
function modalForm(name,build,action,after){const send=sender();openModal(name,body=>{const form=el('form','form-grid');const get=build(form);const errors=el('div','form-error');errors.hidden=true;errors.setAttribute('role','alert');const submit=el('button','button primary','Salvar');submit.type='submit';form.append(errors,append(el('div','form-actions'),btn('Cancelar',closeModal,'secondary'),submit));form.addEventListener('submit',async e=>{e.preventDefault();if(submit.disabled)return;submit.disabled=true;errors.hidden=true;try{const payload=get();const result=await send(action,payload);await refresh();closeModal();render();toast('Registro salvo.');after?.(result);}catch(error){showError(errors,error);}finally{submit.disabled=false;}});body.append(form);});}
function deleteRecord(kind,row){
 const owner=context;if(!owner?.can_manage)return;if(kind==='box'){deleteBoxRecord(row);return;}if(kind!=='inventory')return;const send=sender();
 openModal('Excluir inventário',body=>{
  const form=el('form','form-grid');form.append(notice('A exclusão remove a conferência do dia, suas leituras, contagens avulsas e validações. As caixas ainda cadastradas retornam à situação anterior; itens já excluídos permanecem encerrados. As entradas e os logs são preservados. Só é possível excluir a conferência mais recente dos locais envolvidos, sem movimentações posteriores dependentes.','warning'),el('p','full-width','Inventário de '+dateText(row.work_date)));
  const reason=field(form,'Motivo da exclusão','reason','textarea','',true);reason.minLength=3;reason.maxLength=2000;const consent=el('input');consent.type='checkbox';consent.name='confirm_delete';consent.required=true;form.append(append(el('label','checkbox-label full-width'),consent,el('span','','Confirmo a exclusão deste inventário e dos registros indicados acima.')));
  const errors=el('div','form-error');errors.hidden=true;errors.setAttribute('role','alert');const cancel=btn('Cancelar',closeModal,'secondary'),submit=el('button','button danger small','× Excluir inventário');submit.type='submit';form.append(errors,append(el('div','form-actions'),cancel,submit));body.append(form);
  form.addEventListener('submit',async event=>{event.preventDefault();if(submit.disabled||context!==owner)return;errors.hidden=true;const text=reason.value.trim();if(text.length<3||text.length>2000||!consent.checked){showError(errors,new Error('Informe um motivo com pelo menos três caracteres e confirme a exclusão.'));return;}submit.disabled=true;cancel.disabled=true;
   try{await send('inventory_delete',{id:row.id,reason:text});if(context!==owner)return;const updated=await refresh(owner);if(context!==owner)return;if(body.isConnected)closeModal();if(updated)navigate('history');toast('Inventário excluído. O estado anterior das caixas foi restaurado.');}catch(error){if(context===owner&&body.isConnected)showError(errors,error);}finally{submit.disabled=false;cancel.disabled=false;}
  });
 });
}

function deleteBoxRecord(row){
 const owner=context;if(!owner?.can_manage||row.data.status==='deleted')return;const send=sender(),quantity=row.data.status==='sealed'?Number(row.data.sheets)||0:0,damaged=quantity?Number(row.data.damaged)||0:0;
 const label=U.shortCode(row.data.code)+' · '+boxName(row),snapshot={id:row.id,updated_at:row.updated_at||row.created_at};
 function summary(form){const identity=el('p','full-width',label);identity.title=row.data.code;form.append(identity,el('p','full-width',`Saldo a retirar: ${num(quantity,0)} chapas · ${num(damaged,0)} avariadas incluídas · ${U.catalogText(row.data.warehouse)}.`),notice(quantity?'O saldo restante desta caixa será baixado. O cadastro será encerrado e as movimentações e conferências permanecerão no histórico.':'O cadastro desta caixa será encerrado. As chapas avulsas e as outras caixas permanecem conforme as contagens e movimentações registradas.'));}
 function first(initial=''){
  openModal('Excluir item',body=>{const form=el('form','form-grid');summary(form);
   const reason=field(form,'Motivo da exclusão','reason','textarea',initial,true);reason.minLength=3;reason.maxLength=2000;
   const consent=el('input');consent.type='checkbox';consent.name='confirm_delete';consent.required=true;
   form.append(append(el('label','checkbox-label full-width'),consent,el('span','','Conferi o item e o saldo que será retirado.')));
   const errors=el('div','form-error');errors.hidden=true;errors.setAttribute('role','alert');const next=el('button','button','Continuar');next.type='submit';form.append(errors,append(el('div','form-actions'),btn('Cancelar',closeModal,'secondary'),next));body.append(form);
   form.addEventListener('submit',event=>{event.preventDefault();if(context!==owner)return;const text=reason.value.trim();if(text.length<3||text.length>2000||!consent.checked){showError(errors,new Error('Informe um motivo com pelo menos três caracteres e confirme o saldo da exclusão.'));return;}second(text);});
  });
 }
 function second(reason){
  openModal('Confirmar exclusão do item',body=>{const form=el('form','form-grid');summary(form);form.append(el('p','full-width','Motivo: '+reason));
   const typed=field(form,'Digite EXCLUIR para confirmar','confirmation_text','text','',true);typed.autocomplete='off';typed.maxLength=20;
   const errors=el('div','form-error');errors.hidden=true;errors.setAttribute('role','alert');const cancel=btn('Cancelar',closeModal,'secondary'),back=btn('Voltar',()=>first(reason),'secondary'),remove=el('button','button danger small','× Excluir item');remove.type='submit';form.append(errors,append(el('div','form-actions'),cancel,back,remove));body.append(form);
   form.addEventListener('submit',async event=>{event.preventDefault();if(remove.disabled||context!==owner)return;errors.hidden=true;if(typed.value.trim().toUpperCase()!=='EXCLUIR'){showError(errors,new Error('Digite EXCLUIR para concluir a segunda confirmação.'));return;}remove.disabled=true;cancel.disabled=true;back.disabled=true;
    try{await send('box_delete',{...snapshot,reason,confirm_delete:true,confirmation_text:'EXCLUIR'});if(context!==owner)return;const updated=await refresh(owner);if(context!==owner)return;if(body.isConnected)closeModal();if(updated)navigate('items');toast('Item excluído. O histórico foi preservado.'+(updated?'':' Atualize os dados para conferir a lista.'));}catch(error){if(context===owner&&body.isConnected)showError(errors,error);}finally{remove.disabled=false;cancel.disabled=false;back.disabled=false;}
   });
  });
 }
 first();
}

function table(headers,bodyRows,options={}){
 const wrap=el('div','table-scroll'),t=el('table','data-table'+(options.className?' '+options.className:'')),head=el('thead'),tr=el('tr'),body=el('tbody');
 wrap.dataset.columns=String(headers.length);wrap.setAttribute('tabindex','0');wrap.setAttribute('role','region');wrap.setAttribute('aria-label',options.label||'Tabela de dados');
 const forcedNumbers=new Set(options.numericColumns||[]);
 function kind(value,index){
  if(forcedNumbers.has(index))return 'number';
  if(value instanceof Node){
   if(value.matches?.('input[type=checkbox]')||value.querySelector?.('input[type=checkbox]'))return 'select';
   if(value.matches?.('button,.button,.toolbar')||value.querySelector?.('button,.button'))return 'actions';
   if(value.matches?.('.badge'))return 'status';
   if(value.matches?.('.compact-code,.item-link,code'))return 'code';
  }
  const label=String(headers[index]).toLocaleLowerCase('pt-BR');
  if(/^(data|quando|de|até|duração)$/.test(label))return 'date';
  const textual=/código|identifica|nota fiscal|vidro|galpão|origem|destino|situação|responsável|motivo|relato|referência/.test(label);
  if(!textual&&(typeof value==='number'&&Number.isFinite(value)||typeof value==='string'&&/^[+−-]?\d[\d.,]*(?:\s*%)?$/.test(value.trim())))return 'number';
  return 'text';
 }
 const types=headers.map((_,index)=>{const found=[...new Set(bodyRows.map(cells=>kind(cells[index],index)))];return forcedNumbers.has(index)?'number':found.length===1?found[0]:'text';});
 headers.forEach((label,index)=>{const th=el('th','table-cell-'+types[index],label);th.setAttribute('scope','col');th.dataset.column=String(index);if(options.headerTitles?.[index])th.title=options.headerTitles[index];tr.append(th);});head.append(tr);
 bodyRows.forEach(cells=>{const row=el('tr');cells.forEach((value,index)=>{const cell=el('td','table-cell-'+kind(value,index));cell.dataset.label=String(headers[index]??'');if(value instanceof Node)cell.append(value);else cell.textContent=value??'—';row.append(cell);});body.append(row);});
 append(t,head,body);wrap.append(t);return wrap;
}
function stat(label,value,detail){return append(el('article','stat-card'),el('span','stat-label',label),el('strong','stat-value',value),el('small','muted',detail||''));}
function statsSummary(boxes,loose=[]){const s=U.summarize(boxes,loose);return {sheets:s.sheets_box,m2:s.m2_box,damaged:s.sheets_damaged,looseSheets:s.sheets_loose,looseM2:s.m2_loose,good:s.sheets_good,goodM2:s.m2_good};}
function overview(main){
 const current=active(),analytics=buildAnalytics(rows,dashboardFilters),globalAnalytics=buildAnalytics(rows,{}),consumption=buildConsumption(rows,dashboardFilters),k=analytics.kpis,meta=analytics.meta;const hasReorderRules=analytics.replenishment.some(r=>r.enabled);
 const completed=kinds('inventory').filter(r=>r.data.status==='closed').sort((a,b)=>b.work_date.localeCompare(a.work_date)||b.created_at.localeCompare(a.created_at))[0];
 const matches=row=>matchesStockFilters(row,dashboardFilters);
 const stock=currentStock(rows),boxes=stock.boxes.filter(matches),loose=stock.loose.filter(matches);
 main.append(title('Visão geral','Estoque útil e acompanhamento das conferências.',[btn('Atualizar dados',async()=>{try{await refreshRender();toast('Dados atualizados.');}catch(e){toast(e.message,true);}},'secondary')]));
 main.append(stockExports());
 const banner=card('Vidros a repor');banner.classList.add('replenishment-banner');const byType=globalAnalytics.charts.replenishment_by_type||[];const anyRule=globalAnalytics.replenishment.some(r=>r.enabled);
 if(globalAnalytics.meta.provisional)banner.append(el('small','muted','Base de contagem parcial · sugestão provisória.'));
 banner.append(byType.length?table(['Tipo de vidro','Chapas a repor'],byType.map(r=>[r.label,num(r.needed_sheets,0)])):empty(anyRule?'Nenhum vidro precisa de reposição conforme os parâmetros atuais.':'Parâmetros de reposição ainda não configurados.'));main.append(banner);
 const filters=card('Filtros do estoque');const form=el('form','overview-filters form-grid'),controls={};
 for(const[name,label,category]of [['warehouse','Galpão','warehouse'],['type','Tipo de vidro','type'],['color','Cor de vidro','color'],['thickness_mm','Espessura · mm','thickness']]){const control=createMultiFilter({name,label,values:catalogValues(category),selected:dashboardFilters[name]});form.append(control.element);controls[name]=control;}
 const from=field(form,'Conferências · de','from','date',dashboardFilters.from),to=field(form,'Conferências · até','to','date',dashboardFilters.to);from.max=nowDate();to.max=nowDate();controls.from=from;controls.to=to;
 const error=el('div','form-error');error.hidden=true;error.setAttribute('role','alert');const apply=el('button','button','Aplicar filtros');apply.type='submit';form.append(error,append(el('div','form-actions'),apply,btn('Limpar filtros',()=>{dashboardFilters={warehouse:'',type:'',color:'',thickness_mm:'',from:'',to:''};render();},'secondary')));
 form.addEventListener('submit',e=>{e.preventDefault();const next=Object.fromEntries(Object.entries(controls).map(([name,control])=>[name,typeof control.value==='function'?control.value():control.value]));if(next.from&&next.to&&next.from>next.to){showError(error,new Error('A data inicial deve ser anterior ou igual à data final.'));return;}dashboardFilters=next;render();});filters.append(form,el('p','muted','As datas filtram a evolução das conferências. Os indicadores de estoque mostram a posição atual.'));main.append(filters);
 const grid=el('div','stats-grid overview-stats');append(grid,stat('Chapas úteis',num(k.useful_sheets,0),num(k.useful_m2)+' m² sem avarias'),stat('Área útil em caixa',num(k.sealed_useful_m2)+' m²',num(k.sealed_useful_sheets,0)+' chapas úteis · '+num(boxes.length,0)+' caixa(s)'),stat('Área útil avulsa',num(k.loose_useful_m2)+' m²',num(k.loose_useful_sheets,0)+' chapas úteis avulsas'),stat('Chapas avariadas',num(k.damaged_percent)+'%',num(k.damaged_sheets,0)+' de '+num(k.physical_sheets,0)+' chapas físicas'),stat('Reposição sugerida',hasReorderRules?num(k.replenishment_sheets,0)+' chapas':'Não configurada',hasReorderRules?num(k.replenishment_m2)+' m² · '+num(k.replenishment_count,0)+' vidro(s) · todos os galpões':context.can_manage?'Defina mínimo e alvo em Cadastros':'Mínimo e alvo aguardando definição pela gestão'),stat('Consumo médio observado',consumption.kpis.average_daily_sheets===null?'Sem base':num(consumption.kpis.average_daily_sheets)+' chapas','Por local/dia · entre contagens'),stat('Consumo observado',consumption.kpis.has_base?num(consumption.kpis.observed_sheets,0)+' chapas':'Sem base','Período das conferências selecionadas'),stat('Frequência de saída',consumption.kpis.frequency_percent===null?'Sem base':num(consumption.kpis.frequency_percent)+'%','Comparações com redução'));main.append(grid);
 const missing=kinds('box').filter(r=>r.data.status==='missing');if(missing.length)main.append(notice(`${missing.length} caixa(s) não localizada(s). Essas quantidades não entram no estoque físico confirmado.`,'warning'));
 if(meta.provisional)main.append(notice(meta.has_active?'Conferência em andamento: os indicadores e a reposição sugerida são provisórios.':completed?'Há locais sem base de contagem completa. Revise as referências antes de usar a reposição sugerida.':'Ainda não há conferência concluída. As chapas avulsas não foram validadas; a reposição sugerida é provisória.','warning'));
 const session=card('Conferência diária');session.append(completed?el('p','',`Último inventário concluído: ${dateText(completed.work_date)} · ${locationCaption(completed)}.`):empty('Ainda não há inventário concluído.'));session.append(btn(current?'Continuar conferência':'Iniciar inventário diário',()=>current?navigate('daily'):startInventory()));main.append(session);
 const charts=el('div','chart-grid');for(const[kind,label,fixedData]of [['type','Estoque útil por grupo',null],['warehouse','Estoque útil por galpão',analytics.charts.by_warehouse],['condition','Chapas úteis e avariadas',analytics.charts.condition],['evolution','Evolução do estoque útil',analytics.charts.evolution],['purchase','Chapas a comprar por tipo',analytics.charts.replenishment_by_type],['distribution','Distribuição do estoque útil',null],['variation','Dispersão da variação do estoque',analytics.charts.variation]]){
  const detail=el('details','card chart-panel');detail.dataset.chart=kind;detail.open=chartOpen[kind];detail.append(el('summary','',label));const body=el('div','chart-body'),plot=el('div','chart-plot');
  const selectedData=()=>fixedData??(chartGrouping[kind]==='color'?analytics.charts.by_color:chartGrouping[kind]==='thickness'?analytics.charts.by_thickness:analytics.charts.by_type);
  const draw=()=>plot.replaceChildren(renderInventoryChart(kind,selectedData(),{metric:chartMetrics[kind],grouping:chartGrouping[kind]}));
  if(chartGrouping[kind]){const control=el('div','chart-group-control'),id='chart-group-'+kind,label=el('label','','Agrupar por'),selector=el('select');label.htmlFor=id;selector.id=id;selector.name='group_'+kind;options(selector,[['type','Tipo de vidro'],['color','Cor'],['thickness','Espessura']],null);selector.value=chartGrouping[kind];selector.addEventListener('change',()=>{chartGrouping[kind]=selector.value;draw();});control.append(label,selector);body.append(control);}
  if(chartMetrics[kind]){const control=el('div','chart-metric-control'),name='metric_'+kind,id='chart-'+name,label=el('label','','Representação'),selector=el('select');label.htmlFor=id;selector.id=id;selector.name=name;options(selector,[['m2','m² úteis'],['sheets','Chapas úteis']],null);selector.value=chartMetrics[kind];selector.addEventListener('change',()=>{chartMetrics[kind]=selector.value;draw();});control.append(label,selector);body.append(control);}
  draw();body.append(plot);if(kind==='purchase')body.append(el('p','muted','Sugestão de compra pelos mínimos e alvos, considerando todos os galpões.'));
  if(kind==='variation'){const stats=el('div','variation-stat');for(const[label,value]of [['Baixa manual média',k.manual_average_daily_writeoff],['Baixa aparente média',k.apparent_average_daily_reduction],['Total das médias',k.total_average_daily_reduction]])stats.append(el('p','',label+': '+(Number.isFinite(value)?num(value)+' chapas/local/dia':'Sem base comparável')));body.append(stats,el('p','muted','A baixa aparente compara conferências do mesmo local e desconta entradas, transferências e baixas já registradas. Não representa consumo confirmado.'));}
  detail.append(body);detail.addEventListener('toggle',()=>{chartOpen[kind]=detail.open;});charts.append(detail);
 }main.append(charts);
 const reorder=card('Reposição · todos os galpões');reorder.classList.add('reorder-panel','replenishment-table');reorder.append(el('p','muted','Os parâmetros consideram a soma de todos os galpões. O filtro de galpão não altera esta sugestão.'));const rules=analytics.replenishment.filter(r=>r.enabled);reorder.append(rules.length?table(['Vidro','Chapas úteis','Mínimo','Alvo','Reposição · chapas','Reposição · m²','Situação'],rules.map(r=>[boxName(r.spec),num(r.useful_sheets,0),num(r.minimum_sheets,0),num(r.target_sheets,0),num(r.needed_sheets,0),num(r.needed_m2),el('span','badge '+(r.triggered?'warning':'success'),r.triggered?'Repor':'Sem reposição necessária')])):empty('Nenhum parâmetro de reposição ativo para este recorte.'));if(context.can_manage)reorder.append(btn('Configurar reposição',()=>navigate('catalog'),'small secondary'));main.append(reorder);
 const detail=el('details','card stock-detail');detail.append(el('summary','','Detalhamento do estoque atual'));detail.append(groupTable(boxes,loose),el('p','muted','As quantidades físicas incluem as chapas avariadas. A área útil dos indicadores desconta as avarias.'));const refs=el('ul','stock-reference-list');for(const reference of stock.references)refs.append(el('li','muted',U.catalogText(reference.warehouse)+' · '+(reference.work_date?'Última conferência: '+dateText(reference.work_date):'Sem conferência concluída')));detail.append(refs);main.append(detail);
 consumptionView(main,consumption);
}
function consumptionView(main,report){
 const panel=el('details','card stock-detail consumption-panel');panel.open=consumptionOpen;panel.append(el('summary','','Consumo e variação de chapas'));panel.addEventListener('toggle',()=>consumptionOpen=panel.open);
 const body=el('div','details-body'),k=report.kpis,grid=el('div','stats-grid consumption-stat-grid');
 grid.append(stat('Consumo observado',k.has_base?num(k.observed_sheets,0)+' chapas':'Sem base','Redução entre conferências comparáveis'),stat('Média observada',k.average_daily_sheets===null?'Sem base':num(k.average_daily_sheets)+' chapas','Por local/dia'),stat('Frequência de saída',k.frequency_percent===null?'Sem base':num(k.frequency_percent)+'%','Comparações com redução'),stat('Baixas registradas',k.has_base?num(k.manual_sheets,0)+' chapas':'Sem base','Incluídas no consumo observado'));body.append(grid);
 body.append(el('p','muted','O cálculo considera entradas, transferências e baixas. Quando há dias sem contagem, mostra o intervalo e a média, sem inventar o dia da saída.'));
 const control=el('div','chart-group-control'),label=el('label','','Comparar por'),selector=el('select');selector.id='consumption-grouping';label.htmlFor=selector.id;options(selector,[['type','Tipo de vidro'],['color','Cor'],['thickness','Espessura']],null);selector.value=consumptionGrouping;control.append(label,selector);
 const plot=el('div','chart-plot');function draw(){const key={type:'by_type',color:'by_color',thickness:'by_thickness'}[selector.value]||'by_type';plot.replaceChildren(renderInventoryChart('consumption',report.charts[key],{grouping:selector.value}));}selector.addEventListener('change',()=>{consumptionGrouping=selector.value;draw();});draw();body.append(control,plot);
 const byDate=(report.daily||[]).map(row=>({...row,label:dateText(row.date)+(row.has_gap?' · intervalo':'' )}));body.append(el('h3','','Saída observada entre contagens'),renderInventoryChart('consumption',byDate,{label:'Saída observada por data de conferência'}));
 const groups=report.groups||[];body.append(el('h3','','Detalhamento por vidro'),groups.length?table(['Vidro / dimensões','Chapas observadas','Média · local/dia','Frequência de saída','Comparações'],groups.map(g=>[boxName(g),num(g.observed_sheets,0),num(g.average_daily_sheets),num(g.frequency_percent)+'%',num(g.comparable_intervals,0)])):empty('São necessárias duas conferências comparáveis para medir a saída das chapas.'));
 const rankings=el('div','group-grid');for(const[key,name]of [['most','Vidros com maior saída'],['least','Vidros com menor saída']]){const rank=card(name),list=report.rankings[key]||[];rank.append(list.length?table(['Vidro','Chapas observadas'],list.slice(0,5).map(g=>[boxName(g),num(g.observed_sheets,0)])):empty('Sem comparações suficientes.'));rankings.append(rank);}body.append(rankings);
 const detail=el('details');detail.append(el('summary','','Variação entre conferências'),append(el('div','details-body'),consumptionTable(report.intervals)));
 body.append(detail);if(report.meta.excluded_intervals.length)body.append(el('p','muted',num(report.meta.excluded_intervals.length,0)+' intervalo(s) com base incompleta foram desconsiderados.'));
 panel.append(body);main.append(panel);
}
function consumptionTable(intervals){return intervals.length?table(['De','Até','Galpão','Vidro','Dias','Anterior','Atual','Entradas','Transferências recebidas','Transferências enviadas','Baixas','Consumo observado','Variação ajustada'],intervals.map(r=>[dateText(r.from),dateText(r.to),r.warehouse,boxName(r),num(r.days,0),num(r.previous_sheets,0),num(r.current_sheets,0),num(r.entries_sheets,0),num(r.transfers_in_sheets,0),num(r.transfers_out_sheets,0),num(r.manual_sheets,0),num(r.observed_sheets,0),(r.variation_sheets>0?'+':'')+num(r.variation_sheets,0)])):empty('Sem intervalo comparável para esta conferência.');}

function groupTable(boxes,loose=[]){const groups=new Map();function add(row,isLoose){const d=row.data||row;const key=U.sku(d);if(!groups.has(key))groups.set(key,{d,boxes:0,sheets:0,loose:0,m2Box:0,m2Loose:0,damaged:0});const g=groups.get(key),quantity=Number(isLoose?d.quantity:d.sheets);g[isLoose?'loose':'sheets']+=quantity;if(!isLoose)g.boxes++;g[isLoose?'m2Loose':'m2Box']+=U.area(d,quantity);g.damaged+=Number(d.damaged||0);}boxes.forEach(b=>add(b,false));loose.forEach(b=>add(b,true));if(!groups.size)return empty('Nenhum item neste recorte.');return table(['Tipo / cor / espessura / dimensões','Caixas','Chapas em caixa','Avulsas','m² em caixa','m² avulsos','Avarias'],[...groups.values()].map(g=>[boxName(g.d),num(g.boxes,0),num(g.sheets,0),num(g.loose,0),num(g.m2Box),num(g.m2Loose),num(g.damaged,0)]));}
function entryForm(){if(!catalogValues('warehouse').length){toast('Cadastre primeiro um galpão na aba Cadastros.',true);navigate('catalog');return;}modalForm('Receber caixa de vidro',form=>{const invoice=field(form,'Número da nota fiscal','invoice','text','',true);invoice.maxLength=80;const f=glassFields(form,{box:true});options(f.warehouse,catalogValues('warehouse'));const photo=field(form,'Link da foto · opcional','photo_url','url');const notes=field(form,'Observações da entrada','notes','textarea');return ()=>({items:[{...U.validateBox({...values(f),invoice:invoice.value.trim(),photo_url:photo.value.trim()}),notes:notes.value.trim()}]});},'box_create',result=>{if(result?.id)location.hash='item='+result.id;});}
function entries(main){main.append(title('Entradas','Receba uma caixa por registro ou importe várias linhas de uma planilha.',[btn('Nova entrada',entryForm)]));if(active())main.append(notice('As entradas nos locais desta conferência também serão incluídas na lista de caixas a conferir.'));const importCard=card('Importar XLSX');importCard.append(el('p','muted','Uma linha identifica uma caixa. As entradas são acrescentadas ao estoque; revise a prévia antes de confirmar.'));const controls=el('div','toolbar');const template=btn('Baixar modelo XLSX',downloadTemplate,'export');const pick=el('input');pick.type='file';pick.accept='.xlsx';pick.id='import-file';const label=el('label','','Selecionar arquivo XLSX');label.htmlFor=pick.id;controls.append(template);importCard.append(controls,label,pick);pick.disabled=false;pick.addEventListener('change',()=>importFile(pick.files?.[0],importCard));main.append(importCard);const recent=card('Últimas entradas');const list=kinds('box').slice().sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,30);recent.append(list.length?table(['Identificação','Vidro','Nota fiscal','Galpão','Chapas','Registro'],list.map(b=>[itemLink(b),boxName(b),b.data.invoice,b.data.warehouse,num(b.data.sheets,0),dateText(b.created_at)])):empty('Nenhuma caixa recebida.'));main.append(recent);}
function downloadTemplate(){try{const headers=U.templateHeaders;const sheet=XLSX.utils.aoa_to_sheet([headers]);sheet['!cols']=headers.map(()=>({wch:23}));const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'Entradas');XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['Orientações'],['Uma linha = uma caixa. Dimensões e espessura em milímetros.'],['Avarias fazem parte do total de chapas. Não subtrair do total informado.'],['Use os tipos, cores e galpões cadastrados no sistema.'],['Não inclua fórmulas. Limite: 500 caixas por arquivo.']]),'Leia-me');XLSX.writeFile(book,'modelo-entradas-cde.xlsx');}catch(e){toast('Não foi possível gerar o modelo: '+e.message,true);}}
async function importFile(file,host){host.querySelector('.import-preview')?.remove();if(!file)return;const preview=el('div','import-preview');host.append(preview);try{if(!/\.xlsx$/i.test(file.name))throw new Error('Selecione um arquivo .xlsx.');if(file.size>10*1024*1024)throw new Error('O arquivo deve ter até 10 MB.');const wb=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:false,cellFormula:true});const sheet=wb.Sheets[wb.SheetNames[0]];if(!sheet)throw new Error('A planilha está vazia.');if(Object.values(sheet).some(c=>c&&typeof c==='object'&&c.f))throw new Error('A planilha contém fórmulas. Cole somente valores antes de importar.');const raw=XLSX.utils.sheet_to_json(sheet,{defval:'',raw:true});const parsed=U.parseImport(raw);if(parsed.errors?.length){preview.append(notice('Corrija as linhas abaixo antes de importar. Nenhuma entrada foi salva.','error'));const list=el('ul');parsed.errors.slice(0,50).forEach(e=>list.append(el('li','',typeof e==='string'?e:`Linha ${e.row||e.line||'—'}: ${e.message||e.error||JSON.stringify(e)}`)));preview.append(list);return;}const items=parsed.items;if(!items?.length)throw new Error('Nenhuma caixa válida foi encontrada.');if(items.length>500)throw new Error('Importe no máximo 500 caixas por arquivo.');preview.append(el('h3','',`${items.length} caixa(s) para conferir`));preview.append(table(['Linha','Nota fiscal','Vidro','Galpão','Chapas','Avarias'],items.slice(0,50).map((b,i)=>[i+2,b.invoice,boxName(b),b.warehouse,num(b.sheets,0),num(b.damaged,0)])));if(items.length>50)preview.append(el('p','muted','Prévia das primeiras 50 caixas; a confirmação inclui todas as linhas válidas.'));const send=sender();const confirm=btn('Confirmar '+items.length+' entrada(s)',async()=>{confirm.disabled=true;try{await send('box_create',{items});await refreshRender();toast('Importação concluída. As etiquetas estão disponíveis na página de cada item.');}catch(e){preview.append(notice(e.message,'error'));confirm.disabled=false;}});preview.append(confirm);}catch(e){preview.append(notice(e.message,'error'));}}
function itemLink(b){const link=codeNode('a','item-link compact-code',b.data.code||b.id);link.href='#item='+b.id;return link;}
function items(main){
 main.append(title('Itens','Cada caixa possui identificação única, página própria e etiqueta para leitura.'));
 main.append(movementActions(),stockExports());
 const filters=el('div','toolbar'),search=el('input'),status=el('select');
 search.type='search';search.placeholder='Buscar código, nota fiscal, vidro ou galpão';search.setAttribute('aria-label',search.placeholder);
 status.setAttribute('aria-label','Situação da caixa');options(status,[['sealed','Fechadas'],['missing','Não localizadas']],'Todas as situações');
 filters.append(search,status);main.append(filters);
 const filterGrid=el('div','items-filters form-grid'),controls={};
 for(const[name,label,category]of [['warehouse','Galpão','warehouse'],['type','Tipo de vidro','type'],['color','Cor de vidro','color'],['thickness_mm','Espessura · mm','thickness']]){
  const control=createMultiFilter({name,label,values:catalogValues(category)});controls[name]=control;filterGrid.append(control.element);control.element.addEventListener('change',()=>show());
 }
 main.append(filterGrid);
 const selected=new Set();let visible=[],preparing=false;
 const selection=el('div','items-selection'),count=el('span','items-selection-count');count.setAttribute('role','status');
 const all=el('input');all.type='checkbox';all.id='select-visible-items';all.setAttribute('aria-label','Selecionar caixas disponíveis visíveis');
 const selectAll=append(el('label','checkbox-label'),all,el('span','','Selecionar visíveis'));
 const actionButtons=[];
 for(const[action,label]of [['stock_unpack','Caixas para avulsas'],['stock_transfer','Transferir selecionadas'],['stock_writeoff','Baixar selecionadas']]){
  const button=btn(label,async()=>{if(preparing||!selected.size)return;preparing=true;updateSelection();try{await bulkBoxAction(action,[...selected]);}finally{preparing=false;updateSelection();}},'small secondary');actionButtons.push(button);
 }
 const print=btn('Imprimir etiquetas selecionadas',async()=>{if(preparing||!selected.size)return;preparing=true;updateSelection();try{await printSelectedLabels([...selected]);}finally{preparing=false;updateSelection();}},'small secondary');
 const clear=btn('Limpar seleção',()=>{selected.clear();updateSelection();},'small secondary');selection.append(selectAll,count,print,...actionButtons,clear);main.append(selection);
 const result=card('Caixas cadastradas');result.classList.add('available-items');main.append(result);
 const retired=el('details','retired-items');retired.id='retired-items';retired.append(el('summary','','Relação de Caixas/Chapas Avulsas baixadas'));
 const archive=el('div','details-body');retired.append(archive);main.append(retired);
 const archivedStatuses=new Set(['opened','depleted','written_off','deleted']);
 const eligible=b=>b.data.status==='sealed'&&Number(b.data.sheets)>0;
 function updateSelection(){
  const available=new Set(kinds('box').filter(eligible).map(b=>b.id));for(const id of selected)if(!available.has(id))selected.delete(id);
  const candidates=visible.filter(eligible),selectedVisible=candidates.filter(b=>selected.has(b.id)).length,hidden=selected.size-selectedVisible;
  count.textContent=num(selected.size,0)+' caixa(s) selecionada(s)'+(hidden?' · '+num(hidden,0)+' fora do filtro':'');
  all.checked=!!candidates.length&&selectedVisible===candidates.length;all.indeterminate=selectedVisible>0&&selectedVisible<candidates.length;all.disabled=preparing||!candidates.length;
  for(const checkbox of result.querySelectorAll('input[name=selected_box]')){const b=visible.find(row=>row.id===checkbox.value);checkbox.checked=selected.has(checkbox.value);checkbox.disabled=preparing||!b||!eligible(b);}
  const locked=[...selected].some(id=>warehouseLocked(kinds('box').find(b=>b.id===id)?.data.warehouse));
  actionButtons.forEach(button=>button.disabled=preparing||!selected.size||locked);print.disabled=preparing||!selected.size;clear.disabled=preparing||!selected.size;
 }
 all.addEventListener('change',()=>{
  const candidates=visible.filter(eligible);if(all.checked){if(new Set([...selected,...candidates.map(b=>b.id)]).size>100){toast('Selecione no máximo 100 caixas por lote. Use os filtros para reduzir a seleção.',true);updateSelection();return;}candidates.forEach(b=>selected.add(b.id));}else candidates.forEach(b=>selected.delete(b.id));updateSelection();
 });
 function show(){
  const query=search.value.trim().toLocaleLowerCase('pt-BR'),stockFilters=Object.fromEntries(Object.entries(controls).map(([name,control])=>[name,control.value()]));
  const matches=values=>!query||values.join(' ').toLocaleLowerCase('pt-BR').includes(query);
  const matchesBox=b=>matches([b.data.code,b.data.invoice,boxName(b),b.data.warehouse])&&matchesStockFilters(b,stockFilters);
  visible=kinds('box').filter(b=>['sealed','missing'].includes(b.data.status)&&(!status.value||b.data.status===status.value)&&matchesBox(b));
  result.replaceChildren(el('h2','','Caixas cadastradas'));
  result.append(visible.length?table(['Seleção','Identificação','Vidro','Nota fiscal','Galpão','Chapas','Situação'],visible.map(b=>{
   const checkbox=el('input');checkbox.type='checkbox';checkbox.name='selected_box';checkbox.value=b.id;checkbox.setAttribute('aria-label','Selecionar caixa '+(b.data.code||b.id));checkbox.disabled=!eligible(b);if(checkbox.disabled)checkbox.title='Confirme a localização desta caixa antes de movimentar.';else if(warehouseLocked(b.data.warehouse))checkbox.title='Disponível para imprimir; movimentações aguardam a conclusão da conferência.';
   checkbox.addEventListener('change',()=>{if(checkbox.disabled||!eligible(b)){checkbox.checked=false;return;}if(checkbox.checked){if(selected.size>=100&&!selected.has(b.id)){toast('Selecione no máximo 100 caixas por lote.',true);checkbox.checked=false;}else selected.add(b.id);}else selected.delete(b.id);updateSelection();});
   return[append(el('label','checkbox-label item-select-control'),checkbox,el('span','sr-only','Selecionar caixa '+(b.data.code||b.id))),itemLink(b),boxName(b),b.data.invoice,b.data.warehouse,num(b.data.sheets,0),statusBadge(b.data.status)];
  })):empty('Nenhuma caixa encontrada.'));
  const closedBoxes=kinds('box').filter(b=>archivedStatuses.has(b.data.status)&&matchesBox(b)).sort((a,b)=>String(b.updated_at||b.created_at||'').localeCompare(String(a.updated_at||a.created_at||'')));
  const looseWriteoffs=kinds('stock_move').filter(row=>row.data.action==='writeoff'&&row.data.source==='loose'&&matches([boxName(row.data),row.data.from_warehouse,row.data.reason,row.created_by_name])&&matchesStockFilters({...row.data,warehouse:row.data.from_warehouse},stockFilters)).sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
  archive.replaceChildren();
  if(closedBoxes.length)archive.append(el('h3','','Caixas encerradas'),table(['Identificação','Vidro','Nota fiscal','Galpão','Chapas na entrada','Situação'],closedBoxes.map(b=>[itemLink(b),boxName(b),b.data.invoice,b.data.warehouse,num(b.data.received_sheets??b.data.sheets,0),statusBadge(b.data.status==='written_off'?'depleted':b.data.status)])));
  if(looseWriteoffs.length)archive.append(el('h3','','Chapas avulsas baixadas'),table(['Data','Vidro','Galpão','Chapas baixadas','Avariadas','Motivo','Responsável'],looseWriteoffs.map(row=>[dateText(row.created_at),boxName(row.data),row.data.from_warehouse,num(row.data.quantity,0),num(row.data.damaged,0),row.data.reason||'—',row.created_by_name||'—'])));
  if(!closedBoxes.length&&!looseWriteoffs.length)archive.append(empty('Nenhuma caixa encerrada ou baixa de avulsas neste recorte.'));
  updateSelection();
 }
 search.addEventListener('input',show);status.addEventListener('change',show);show();
}
async function bulkBoxAction(action,ids){
 const owner=context,route=location.hash;if(!owner||currentPage!=='items'||route!=='#items'||$('modal-root').childNodes.length)return;
 try{
  const updated=await refresh(owner);if(context!==owner||currentPage!=='items'||location.hash!==route||$('modal-root').childNodes.length)return;if(!updated)throw new Error('Os dados foram atualizados. Confira a seleção e tente novamente.');
  const boxes=ids.map(id=>kinds('box').find(row=>row.id===id));
  if(!boxes.length||boxes.length>100||boxes.some(b=>!b||b.data.status!=='sealed'||Number(b.data.sheets)<=0||warehouseLocked(b.data.warehouse)))throw new Error('Há caixas indisponíveis ou em local de conferência. Atualize a seleção antes de continuar.');
  const destinations=availableEntryWarehouses().filter(name=>!boxes.some(b=>U.catalogKey(b.data.warehouse)===U.catalogKey(name)));
  if(action==='stock_transfer'&&!destinations.length)throw new Error('Não há local de destino disponível fora das origens selecionadas. Ajuste a seleção.');
  const transfer=action==='stock_transfer',writeoff=action==='stock_writeoff';
  const snapshots=boxes.map(b=>({box_id:b.id,updated_at:b.updated_at||b.created_at}));
  const name=transfer?'Transferir caixas em lote':writeoff?'Baixar caixas em lote':'Caixas para avulsas em lote';
  const send=sender();
  openModal(name,body=>{
   const form=el('form','form-grid bulk-form'),quantity=boxes.reduce((total,b)=>total+Number(b.data.sheets),0),damaged=boxes.reduce((total,b)=>total+Number(b.data.damaged||0),0);
   form.append(el('p','bulk-summary',`${num(boxes.length,0)} caixa(s) · ${num(quantity,0)} chapas · ${num(damaged,0)} avariadas incluídas.`));
   form.append(table(['Identificação','Vidro','Origem','Chapas','Avariadas'],boxes.map(b=>[itemLink(b),boxName(b),b.data.warehouse,num(b.data.sheets,0),num(b.data.damaged||0,0)])));
   form.append(notice(writeoff?'A baixa retira integralmente as chapas destas caixas do estoque.':transfer?'Todas as caixas serão movimentadas inteiras para o destino selecionado.':'Todas as caixas serão abertas. As chapas e avarias passam para avulsas nos respectivos locais.'));
   let to;if(transfer){to=field(form,'Local de destino','to_warehouse','select','',true);options(to,destinations);}
   const reason=field(form,'Motivo / observação do lote','reason','textarea','',true);reason.minLength=3;reason.maxLength=2000;
   const consent=el('input');consent.type='checkbox';consent.name='confirm_batch';consent.required=true;
   form.append(append(el('label','checkbox-label full-width'),consent,el('span','',writeoff?'Confirmo a baixa integral das chapas das caixas listadas.':'Confirmo a operação em todas as caixas listadas.')));
   const errors=el('div','form-error');errors.hidden=true;errors.setAttribute('role','alert');
   const submit=el('button','button','Confirmar lote');submit.type='submit';
   const cancel=btn('Cancelar',closeModal,'secondary');form.append(errors,append(el('div','form-actions'),cancel,submit));body.append(form);
   form.addEventListener('submit',async event=>{
    event.preventDefault();if(submit.disabled||context!==owner)return;errors.hidden=true;
    const text=reason.value.trim();if(text.length<3||text.length>2000||!consent.checked){showError(errors,new Error('Informe um motivo com pelo menos três caracteres e confirme o lote.'));return;}
    if(transfer&&(!destinations.includes(to.value)||warehouseLocked(to.value))){showError(errors,new Error('Selecione um local de destino disponível.'));return;}
    submit.disabled=true;cancel.disabled=true;
    try{
     const payload={action,items:snapshots,reason:text,...(transfer?{to_warehouse:to.value}:{})};
     await send('stock_batch',payload);if(context!==owner)return;
     const refreshed=await refresh(owner);if(context!==owner)return;
     if(body.isConnected)closeModal();if(refreshed)render();toast('Lote concluído: '+num(boxes.length,0)+' caixa(s).'+(refreshed?'':' Atualize os dados para conferir o saldo.'));
    }catch(error){if(context===owner&&body.isConnected)showError(errors,error);}finally{submit.disabled=false;cancel.disabled=false;}
   });
  });
 }catch(error){if(context===owner&&location.hash===route&&!$('modal-root').childNodes.length){toast(error.message,true);render();}}
}
const statusLabel=s=>({sealed:'Fechada',opened:'Aberta',missing:'Não localizada',depleted:'Sem saldo',deleted:'Excluída',active:'Em andamento',closed:'Concluído'})[s]||s;
function statusBadge(s){return el('span','badge '+(s==='sealed'?'success':s==='missing'?'warning':''),statusLabel(s));}
function itemPage(main,id){
 const b=kinds('box').find(r=>r.id===id);main.append(title('Página do item','Identificação e rastreabilidade da caixa.',[btn('Voltar aos itens',()=>navigate('items'),'secondary')]));if(!b){main.append(notice('Item não encontrado ou não autorizado.','error'));return;}
 const d=b.data,deleted=d.status==='deleted',c=card(U.shortCode(d.code));c.querySelector('h2').title=d.code;c.querySelector('h2').classList.add('compact-code');c.append(el('p','',boxName(b)),statusBadge(d.status));const fullCode=el('details','code-full');fullCode.append(el('summary','','Código completo'),el('code','',d.code));c.append(fullCode);
 if(deleted)c.append(notice('Item excluído · etiqueta inativa. O cadastro e as movimentações permanecem disponíveis para auditoria.'),el('p','muted',`Exclusão: ${d.deleted_at?new Date(d.deleted_at).toLocaleString('pt-BR'):'—'} · ${d.deleted_by_name||'—'}`),el('p','muted','Motivo: '+(d.delete_reason||'—')));
 else if(d.status==='opened')c.append(el('p','muted','Caixa aberta · fora do saldo de caixas fechadas.'));
 const specs=el('dl','item-specs');for(const[k,v]of [['Nota fiscal',d.invoice],['Galpão / local',d.warehouse],[deleted?'Chapas na entrada':'Quantidade total',num(deleted?(d.received_sheets??d.sheets):d.sheets,0)+' chapas'],['Avarias na entrada',num(d.received_damaged??d.damaged,0)+' chapas'],[deleted?'Área registrada':'Área total',num(Number(d.width_mm)*Number(d.height_mm)/1e6*Number(deleted?(d.received_sheets??d.sheets):d.sheets))+' m²'],['Recebimento',formatEntryDate(b.created_at)],['Observações',d.notes||'—']])append(specs,el('dt','',k),el('dd','',v));c.append(specs);
 if(d.source==='repack')c.append(el('p','muted','Origem: agrupamento de avulsas · nota fiscal não identificada.'));
 if(d.status==='sealed'&&Number(d.sheets)>0)c.append(append(el('div','stock-movement-actions toolbar'),btn('Caixa para avulsas',()=>unpackBox(b),'small secondary'),btn('Baixa manual',()=>stockOperation('stock_writeoff',b),'small secondary'),btn('Transferir',()=>stockOperation('stock_transfer',b),'small secondary')));
 if(d.photo_url)c.append(btn('Visualizar foto',()=>viewPhoto(b),'secondary'));
 if(!deleted){const labels=el('div','label-sheet item-label'),{label,qr,barcode}=itemLabel(b);labels.append(label);c.append(labels,btn('Imprimir etiqueta',()=>printLabel(b),'secondary'));main.append(c);fitItemLabel(labels);try{new QRCode(qr,{text:new URL('#item='+b.id,location.href).href,width:164,height:164,correctLevel:QRCode.CorrectLevel.M});JsBarcode(barcode,d.code,{format:'CODE128',width:1.5,height:42,displayValue:true,fontSize:11,margin:16});}catch(e){labels.append(notice('Não foi possível montar a etiqueta neste navegador. O código continua disponível para digitação.','warning'));}}else main.append(c);
 if(context.can_manage&&!deleted)c.append(btn('× Excluir item',()=>deleteRecord('box',b),'danger small'));
 const history=card('Histórico da caixa'),logs=kinds('log').filter(r=>r.data.entity_id===id||r.data.box_id===id||JSON.stringify(r.data).includes(id)).sort((a,b)=>b.created_at.localeCompare(a.created_at));history.append(logs.length?table(['Quando','Ação','Responsável'],logs.map(r=>[new Date(r.created_at).toLocaleString('pt-BR'),r.data.action||r.data.event||'Alteração',r.created_by_name||r.data.actor_name||r.data.actor||r.created_by])):empty('Nenhuma alteração adicional registrada.'));main.append(history);
}
function fitItemLabel(sheet){
 labelObserver?.disconnect();
 const update=()=>{const width=sheet.clientWidth;if(width>0)sheet.style.setProperty('--label-scale',String(Math.min(1,width/(100*96/25.4))));};
 update();if(typeof ResizeObserver!=='undefined'){labelObserver=new ResizeObserver(update);labelObserver.observe(sheet);}
}
function viewPhoto(box){
 let source;try{source=photoSource(box.data.photo_url);if(!source?.src||!source?.original||!['image','drive'].includes(source.kind))throw new Error('Link de foto inválido.');}catch(error){toast(error.message||'Este item não possui um link de foto válido.',true);return;}
 openModal('Visualizar foto', (body,dialog)=>{
  dialog.classList.add('photo-modal');const viewer=el('div','photo-viewer'),feedback=el('div','photo-feedback');feedback.setAttribute('role','status');
  const original=el('a','button export','Abrir original ↗');original.href=source.original;original.target='_blank';original.rel='noopener noreferrer';original.referrerPolicy='no-referrer';
  let image,frame,onLoad,onError;let disposed=false;
  if(source.kind==='drive'){
   feedback.append(notice('A visualização depende das permissões do link no Google Drive. Se o arquivo não aparecer, use Abrir original para verificar o acesso.'));
   frame=el('iframe','photo-frame');frame.title='Foto do item '+box.data.code+' · Google Drive';frame.referrerPolicy='no-referrer';frame.setAttribute('sandbox','allow-scripts allow-same-origin');frame.allowFullscreen=true;frame.setAttribute('allow','fullscreen');viewer.append(frame);frame.src=source.src;
  }else{
   feedback.append(el('p','muted','Carregando foto…'));image=el('img','item-photo photo-image');image.alt='Foto do item '+box.data.code;image.referrerPolicy='no-referrer';image.decoding='async';
   onLoad=()=>{if(!disposed)feedback.replaceChildren();};onError=()=>{if(disposed)return;image.hidden=true;feedback.replaceChildren(notice('Não foi possível exibir este arquivo como imagem. O link pode exigir permissão ou não apontar diretamente para uma foto. Use Abrir original para consultar o arquivo.','warning'));};
   image.addEventListener('load',onLoad);image.addEventListener('error',onError);viewer.append(image);image.src=source.src;
  }
  body.append(viewer,feedback,append(el('div','form-actions'),original));const previous=modalCleanup;modalCleanup=()=>{disposed=true;if(image){image.removeEventListener('load',onLoad);image.removeEventListener('error',onError);image.removeAttribute('src');}if(frame)frame.src='about:blank';previous?.();};
 });
}
function itemLabel(b){
 const d=b.data,label=el('article','label-panel');
 const heading=append(el('header','label-heading'),append(el('div','label-heading-text'),el('h3','','CDE · INVENTÁRIO'),el('p','',`${U.catalogText(d.type)} · ${U.catalogText(d.color)} · ${num(d.thickness_mm)} mm`)));
 const logo=el('img','label-brand-logo');logo.alt='CDE · Blindex';logo.src=new URL('assets/logo.png',location.href).href;heading.append(logo);label.append(heading);
 const qr=el('div','label-qr qr-code');
 const meta=append(el('div','label-meta'),el('p','','NF '+d.invoice),el('p','',`${num(d.width_mm,0)} × ${num(d.height_mm,0)} mm`),el('p','',d.warehouse),el('p','',`${num(d.sheets,0)} chapas · ${num(d.damaged||0,0)} avarias`),el('p','label-entry-date','Entrada: '+formatEntryDate(b.created_at)));
 label.append(append(el('div','label-main'),qr,meta));
 const barcode=document.createElementNS('http://www.w3.org/2000/svg','svg');barcode.setAttribute('role','img');barcode.setAttribute('preserveAspectRatio','none');barcode.setAttribute('aria-label','Código de barras '+d.code);
 label.append(append(el('div','label-barcode'),barcode));return {label,qr,barcode};
}
function printLabel(b){
 const source=document.querySelector('.label-sheet .label-panel');if(!source){toast('A etiqueta ainda não está disponível. Atualize a página do item.',true);return;}
 const win=window.open('','_blank');if(!win){toast('Permita a abertura de janelas para imprimir a etiqueta.',true);return;}
 win.document.title='Etiqueta '+b.data.code;win.document.documentElement.lang='pt-BR';win.document.documentElement.dataset.theme='light';win.document.body.className='label-print';
 const label=source.cloneNode(true),canvas=source.querySelector('canvas'),sourceImage=source.querySelector('.label-qr img');
 if(canvas||sourceImage){const img=win.document.createElement('img');img.src=canvas?canvas.toDataURL():sourceImage.src;img.alt='QR Code '+b.data.code;label.querySelector('.label-qr').replaceChildren(img);}
 win.document.body.append(label);
 const css=win.document.createElement('link');css.rel='stylesheet';css.href=new URL('style.css?v=20261202-cadastros-exclusao',location.href).href;
 css.onload=async()=>{const images=[...label.querySelectorAll('img')];await Promise.all(images.map(img=>img.complete?Promise.resolve():new Promise(resolve=>{img.onload=resolve;img.onerror=resolve;})));if(!win.closed){win.focus();win.print();}};
 css.onerror=()=>{toast('Não foi possível carregar o formato de impressão. Atualize a página e tente novamente.',true);};win.document.head.append(css);
}
async function printSelectedLabels(ids){
 const owner=context,route=location.hash;if(!owner||route!=='#items'||!ids.length||ids.length>100)return;
 const win=window.open('','_blank');if(!win){toast('Permita a abertura de janelas para imprimir as etiquetas.',true);return;}
 win.document.title='Etiquetas CDE';win.document.documentElement.lang='pt-BR';win.document.documentElement.dataset.theme='light';win.document.body.textContent='Preparando etiquetas…';
 try{
  const updated=await refresh(owner);if(context!==owner||location.hash!==route||win.closed){win.close?.();return;}if(!updated)throw new Error('Os dados foram atualizados. Confira a seleção e tente novamente.');
  const boxes=ids.map(id=>kinds('box').find(row=>row.id===id));if(boxes.some(b=>!b||b.data.status!=='sealed'||Number(b.data.sheets)<=0))throw new Error('Há caixas sem etiqueta ativa na seleção. Atualize os itens.');
  win.document.body.replaceChildren();win.document.body.className='label-print label-batch-print';
  for(const b of boxes){
   const {label,qr,barcode}=itemLabel(b);new QRCode(qr,{text:new URL('#item='+b.id,location.href).href,width:164,height:164,correctLevel:QRCode.CorrectLevel.M});JsBarcode(barcode,b.data.code,{format:'CODE128',width:1.5,height:42,displayValue:true,fontSize:11,margin:16});
   const canvas=qr.querySelector('canvas'),sourceImage=qr.querySelector('img');if(canvas||sourceImage){const img=win.document.createElement('img');img.src=canvas?canvas.toDataURL():sourceImage.src;img.alt='QR Code '+b.data.code;qr.replaceChildren(img);}win.document.body.append(label);
  }
  const css=win.document.createElement('link');css.rel='stylesheet';css.href=new URL('style.css?v=20261202-cadastros-exclusao',location.href).href;
  css.onload=async()=>{const images=[...win.document.querySelectorAll('img')];await Promise.all(images.map(img=>img.complete?Promise.resolve():new Promise(resolve=>{img.onload=resolve;img.onerror=resolve;})));if(context===owner&&!win.closed){win.focus();win.print();}};
  css.onerror=()=>{if(context===owner)toast('Não foi possível carregar o formato de impressão. Tente novamente.',true);win.close?.();};win.document.head.append(css);
 }catch(error){win.close?.();if(context===owner)toast(error.message,true);}
}

function movementActions(){return append(el('div','stock-movement-actions toolbar'),btn('Caixa para avulsas',()=>unpackBox()),btn('Agrupar avulsas',()=>stockOperation('stock_repack')),btn('Baixa manual',()=>stockOperation('stock_writeoff'),'secondary'),btn('Transferir',()=>stockOperation('stock_transfer'),'secondary'));}
function movements(main){
 main.append(title('Movimentações','Agrupamentos, baixas e transferências de chapas.'));main.append(movementActions(),stockExports());
 if(active())main.append(notice('Locais em conferência: '+locationCaption(active())+'. As movimentações continuam disponíveis nos demais locais.','warning'));
 const stock=currentStock(rows),balance=card('Saldo de chapas avulsas');if(stock.issues.length)balance.append(notice('Há locais com saldo pendente de revisão. Confira as referências de contagem antes de movimentar.','warning'));balance.append(groupTable([],stock.loose));main.append(balance);
 const c=card('Últimas movimentações');c.classList.add('stock-movement-list');const history=kinds('stock_move').slice().sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,50);
 const names={stock_repack:'Agrupamento de avulsas',repack:'Agrupamento de avulsas',stock_writeoff:'Baixa manual',writeoff:'Baixa manual',stock_transfer:'Transferência',transfer:'Transferência',stock_unpack:'Caixa para avulsas',unpack:'Caixa para avulsas'};
 c.append(history.length?table(['Quando','Operação','Vidro','Origem','Destino','Chapas','Avariadas','Responsável','Motivo'],history.map(row=>{const d=row.data,spec=d.spec||d,operation=d.action||d.operation||d.move_type||'Movimentação';return[new Date(row.created_at).toLocaleString('pt-BR'),names[operation]||operation,spec.type?boxName(spec):'—',U.catalogText(d.from_warehouse||d.warehouse)||'—',U.catalogText(d.to_warehouse)||'—',Number.isFinite(Number(d.quantity))?num(d.quantity,0):'—',Number.isFinite(Number(d.damaged))?num(d.damaged,0):'—',row.created_by_name||'—',d.reason||'—'];})):empty('Nenhuma movimentação registrada.'));main.append(c);
}
function unpackBox(preselectedBox){
 if(preselectedBox&&warehouseLocked(preselectedBox.data.warehouse)){toast('Esta caixa está em um local em conferência. Conclua a conferência antes de abri-la.',true);return;}
 const eligible=currentStock(rows).boxes.filter(row=>row.data.status==='sealed'&&Number(row.data.sheets)>0&&!warehouseLocked(row.data.warehouse));
 if(!eligible.length){toast('Não há caixas fechadas disponíveis fora dos locais em conferência.',true);return;}
 modalForm('Caixa para avulsas',form=>{
  form.classList.add('unpack-form');const box=field(form,'Caixa fechada','box_id','select','',true);options(box,eligible.map(row=>[row.id,`${U.shortCode(row.data.code)} · ${boxName(row)} · ${U.catalogText(row.data.warehouse)}`]));for(const option of box.options||[]){const row=eligible.find(r=>r.id===option.value);if(row)option.title=row.data.code;}
  const quantity=field(form,'Chapas que ficarão avulsas','quantity','number','',false),damaged=field(form,'Avariadas · incluídas no total','damaged','number','',false);quantity.readOnly=true;damaged.readOnly=true;
  const balance=el('p','stock-balance-hint notice full-width');form.append(balance,notice('Toda a caixa será aberta. As chapas e avarias passam para o saldo avulso no mesmo local, sem alterar o estoque total.'));
  const reason=field(form,'Motivo / observação da abertura','reason','textarea','',true);reason.minLength=3;reason.maxLength=2000;
  function update(){const row=eligible.find(item=>item.id===box.value);quantity.value=row?row.data.sheets:'';damaged.value=row?row.data.damaged||0:'';balance.textContent=row?U.catalogText(row.data.warehouse)+' · '+num(row.data.sheets,0)+' chapas, sendo '+num(row.data.damaged||0,0)+' avariadas.':'Selecione a caixa que será aberta.';}
  box.addEventListener('change',update);if(preselectedBox&&eligible.some(row=>row.id===preselectedBox.id))box.value=preselectedBox.id;update();
  return()=>{const row=eligible.find(item=>item.id===box.value);if(!row)throw new Error('Selecione uma caixa fechada com saldo disponível.');if(warehouseLocked(row.data.warehouse))throw new Error('Este local está em conferência.');const text=reason.value.trim();if(text.length<3)throw new Error('Informe um motivo com pelo menos três caracteres.');return {box_id:row.id,reason:text};};
 },'stock_unpack');
}
function stockOperation(action,preselectedBox){
 if(preselectedBox&&warehouseLocked(preselectedBox.data.warehouse)){toast('Esta caixa está em um local em conferência. Conclua a conferência antes de movimentá-la.',true);return;}
 const repack=action==='stock_repack',transfer=action==='stock_transfer',stock=currentStock(rows);
 const boxes=stock.boxes.filter(row=>row.data.status==='sealed'&&Number(row.data.sheets)>0&&!warehouseLocked(row.data.warehouse));
 const loose=stock.loose.filter(row=>Number(row.data.quantity)>0&&!warehouseLocked(row.data.warehouse));
 if(repack&&!loose.length){toast('Não há chapas avulsas disponíveis fora dos locais em conferência.',true);return;}
 if(!repack&&!boxes.length&&!loose.length){toast('Não há saldo disponível fora dos locais em conferência.',true);return;}
 const name=repack?'Agrupar avulsas':transfer?'Transferir estoque':'Baixa manual';
 modalForm(name,form=>{
  form.classList.add('stock-movement-form');
  const source=field(form,'Origem do saldo','source','select','',true);options(source,repack?[['loose','Chapas avulsas']]:[['box','Caixa fechada'],['loose','Chapas avulsas']],null);source.value=repack?'loose':preselectedBox&&boxes.some(row=>row.id===preselectedBox.id)?'box':boxes.length?'box':'loose';
  if(repack)source.disabled=true;
  const selected=field(form,'Item / local de origem','stock_item','select','',true),hint=el('p','stock-balance-hint notice full-width');form.append(hint);
  const quantity=field(form,'Quantidade de chapas','quantity','number','',true);quantity.min='1';quantity.max='100000';quantity.step='1';
  const damaged=field(form,'Chapas avariadas · incluídas na quantidade','damaged','number',0,true);damaged.min='0';damaged.max='100000';damaged.step='1';
  let code,to;
  if(repack){code=field(form,'Código da nova caixa','code','text','',true);code.minLength=3;code.maxLength=40;code.pattern='[A-Z0-9][A-Z0-9_-]{2,39}';code.autocomplete='off';code.addEventListener('input',()=>{code.value=code.value.toUpperCase();});form.append(notice('O agrupamento reduz o saldo avulso e cria uma caixa fechada, com o código informado. A nota fiscal de origem não será presumida.'));}
  if(transfer){to=field(form,'Local de destino','to_warehouse','select','',true);form.append(notice('A transferência de caixa movimenta a caixa inteira, mantendo o código. Para avulsas, informe a quantidade e as avarias transportadas.'));}
  const reason=field(form,'Motivo / observação da movimentação','reason','textarea','',true);reason.minLength=3;reason.maxLength=2000;
  let candidates=[];
  function candidate(){return candidates.find(row=>String(row.id)===selected.value);}
  function updateBounds(initialize=false){
   const item=candidate(),d=item?.data;if(!d){hint.textContent='Selecione um item e o local de origem.';quantity.value='';quantity.readOnly=false;damaged.readOnly=false;if(to)options(to,availableEntryWarehouses());return;}
   const physical=Number(source.value==='box'?d.sheets:d.quantity),bad=Number(d.damaged||0),good=physical-bad;
   hint.textContent=`${U.catalogText(d.warehouse)} · Saldo: ${num(physical,0)} chapas · ${num(bad,0)} avariadas · ${num(good,0)} sem avarias.`;
   quantity.max=String(Math.min(physical,100000));quantity.readOnly=transfer&&source.value==='box';damaged.readOnly=transfer&&source.value==='box';
   if(quantity.readOnly){quantity.value=physical;damaged.value=bad;}else if(initialize===true)quantity.value='1';
   const q=Math.max(0,Math.min(physical,Number(quantity.value)||0)),minimum=Math.max(0,q-good),maximum=Math.min(q,bad);damaged.min=String(Math.max(0,minimum));damaged.max=String(Math.max(0,maximum));if(!Number.isFinite(Number(damaged.value))||Number(damaged.value)<minimum)damaged.value=minimum;else if(Number(damaged.value)>maximum)damaged.value=maximum;
   if(to){const old=to.value;options(to,availableEntryWarehouses().filter(name=>U.catalogKey(name)!==U.catalogKey(d.warehouse)));if([...to.options].some(option=>option.value===old))to.value=old;}
  }
  function updateChoices(){candidates=source.value==='box'?boxes:loose;options(selected,candidates.map(row=>[row.id,`${source.value==='box'?U.shortCode(row.data.code)+' · ':''}${boxName(row)} · ${U.catalogText(row.data.warehouse)}`]));if(preselectedBox&&source.value==='box'&&boxes.some(row=>row.id===preselectedBox.id))selected.value=preselectedBox.id;for(const option of selected.options||[]){const item=candidates.find(row=>row.id===option.value);if(item&&source.value==='box')option.title=item.data.code;}quantity.value='';damaged.value='0';updateBounds(true);}
  source.addEventListener('change',updateChoices);selected.addEventListener('change',()=>{for(const option of selected.options||[]){const item=candidates.find(row=>row.id===option.value);if(item&&source.value==='box')option.title=item.data.code;}quantity.value='';damaged.value='0';updateBounds(true);});quantity.addEventListener('input',updateBounds);updateChoices();
  return()=>{
   const item=candidate();if(!item)throw new Error('Selecione um item com saldo disponível.');const d=item.data,physical=Number(source.value==='box'?d.sheets:d.quantity),bad=Number(d.damaged||0),q=Number(quantity.value),b=Number(damaged.value),text=reason.value.trim();
   if(q>100000)throw new Error('Movimente no máximo 100.000 chapas por lançamento.');if(!Number.isSafeInteger(q)||q<1||q>physical)throw new Error('A quantidade deve ser inteira e não pode superar o saldo disponível.');
   if(!Number.isSafeInteger(b)||b<0||b>q||b>bad||q-b>physical-bad)throw new Error('As avarias e as chapas sem avaria informadas devem respeitar o saldo de origem.');
   if(text.length<3)throw new Error('Informe um motivo com pelo menos três caracteres.');if(warehouseLocked(d.warehouse))throw new Error('O local de origem está em conferência.');
   const spec={type:d.type,color:d.color,thickness_mm:Number(d.thickness_mm),width_mm:Number(d.width_mm),height_mm:Number(d.height_mm),warehouse:d.warehouse};
   const payload={...(source.value==='box'?{source:'box',box_id:item.id}:{...(repack?{}:{source:'loose'}),...spec}),quantity:q,damaged:b,reason:text};
   if(repack){const entered=code.value.trim().toUpperCase();if(!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(entered))throw new Error('Use um código de 3 a 40 caracteres, começando por letra ou número. Depois, use letras, números, hífen ou sublinhado.');payload.code=entered;}
   if(transfer){if(!to.value||U.catalogKey(to.value)===U.catalogKey(d.warehouse))throw new Error('Selecione um local de destino diferente da origem.');if(warehouseLocked(to.value))throw new Error('O local de destino está em conferência.');payload.to_warehouse=to.value;if(source.value==='box'&&(q!==physical||b!==bad))throw new Error('A transferência de caixa deve movimentar todo o seu saldo.');}
   return payload;
  };
 },action,result=>{if(repack&&result?.box_id)location.hash='item='+result.box_id;});
}
function catalog(main){
 main.append(title('Cadastros','Mantenha os seletores usados nas entradas e na contagem diária.'));
 const c=card('Adicionar opção'),form=el('form','form-grid'),category=field(form,'Cadastro','category','select','',true);options(category,[['type','Tipo de vidro'],['color','Cor de vidro'],['thickness','Espessura · mm'],['warehouse','Galpão / local']]);
 const value=field(form,'Nome / valor','value','text','',true);value.maxLength=120;const error=el('div','form-error');error.hidden=true;const save=el('button','button','Adicionar');save.type='submit';form.append(error,append(el('div','form-actions'),save));let send=sender();form.addEventListener('submit',async event=>{event.preventDefault();if(save.disabled)return;save.disabled=true;try{await send('catalog_add',{category:category.value,value:U.catalogText(value.value)});await refreshRender();toast('Opção cadastrada.');send=sender();}catch(ex){showError(error,ex);}finally{save.disabled=false;}});c.append(form);main.append(c);
 const used=catalogUsedKeys(),grid=el('div','group-grid');for(const[key,label]of [['warehouse','Galpões / locais'],['type','Tipos de vidro'],['color','Cores'],['thickness','Espessuras · mm']]){const group=card(label),list=el('ul','catalog-list record-list');for(const entry of catalogEntries(key)){const item=el('li','record-row catalog-option-row'),name=el('span','catalog-option-name',entry.value);item.append(name);if(context.can_manage){const actions=el('div','catalog-option-actions'),inUse=used[key].has(entry.key),remove=btn('× Excluir opção',()=>deleteCatalogOption(entry),'danger small');remove.setAttribute('aria-label','Excluir opção '+entry.value+' de '+label);if(inUse){remove.disabled=true;remove.title='Opção em uso por itens, regras ou conferências.';actions.append(el('span','badge','Em uso'));}actions.append(remove);item.append(actions);}list.append(item);}group.append(list.childNodes.length?list:empty('Nenhuma opção cadastrada.'));grid.append(group);}main.append(grid);reorderCatalog(main);
}
function deleteCatalogOption(entry){
 const owner=context;if(!owner?.can_manage)return;const send=sender();
 openModal('Excluir opção do cadastro',body=>{const form=el('form','form-grid');form.append(el('p','full-width',entry.value),notice('A opção será removida dos seletores. Opções vinculadas a itens, regras ou conferências não podem ser excluídas.'));
  const reason=field(form,'Motivo da exclusão','reason','textarea','',true);reason.minLength=3;reason.maxLength=2000;const consent=el('input');consent.type='checkbox';consent.name='confirm_catalog_delete';consent.required=true;form.append(append(el('label','checkbox-label full-width'),consent,el('span','','Confirmo a exclusão desta opção do cadastro.')));
  const errors=el('div','form-error');errors.hidden=true;errors.setAttribute('role','alert');const cancel=btn('Cancelar',closeModal,'secondary'),remove=el('button','button danger small','× Excluir opção');remove.type='submit';form.append(errors,append(el('div','form-actions'),cancel,remove));body.append(form);
  form.addEventListener('submit',async event=>{event.preventDefault();if(remove.disabled||context!==owner)return;errors.hidden=true;const text=reason.value.trim();if(text.length<3||text.length>2000||!consent.checked){showError(errors,new Error('Informe um motivo com pelo menos três caracteres e confirme a exclusão.'));return;}remove.disabled=true;cancel.disabled=true;
   try{await send('catalog_delete',{id:entry.row.id,updated_at:entry.row.updated_at||entry.row.created_at,reason:text});if(context!==owner)return;const key=entry.category==='thickness'?'thickness_mm':entry.category,current=dashboardFilters[key];dashboardFilters[key]=Array.isArray(current)?current.filter(v=>catalogValueKey(entry.category,v)!==entry.key):catalogValueKey(entry.category,current)===entry.key?'':current;const updated=await refresh(owner);if(context!==owner)return;if(body.isConnected)closeModal();if(updated)render();toast('Opção excluída do cadastro.'+(updated?'':' Atualize os dados para conferir os seletores.'));}catch(error){if(context===owner&&body.isConnected)showError(errors,error);}finally{remove.disabled=false;cancel.disabled=false;}
  });
 });
}
function reorderCatalog(main){
 const section=card('Parâmetros de reposição');section.classList.add('replenishment-table');section.append(el('p','muted','Defina o ponto mínimo e o estoque alvo em chapas úteis para cada vidro. A regra vale para todos os galpões.'));
 if(context.can_manage)section.append(btn('Nova regra de reposição',()=>reorderEditor(), 'small'));
 const rules=kinds('reorder_rule').slice().sort((a,b)=>boxName(a).localeCompare(boxName(b),'pt-BR'));
 section.append(rules.length?table(['Vidro','Mínimo · chapas','Alvo · chapas','Situação',...(context.can_manage?['Ações']:[])],rules.map(row=>{const d=row.data,cells=[boxName(d),num(d.minimum_sheets,0),num(d.target_sheets,0),el('span','badge '+(d.enabled?'success':''),d.enabled?'Ativa':'Inativa')];if(context.can_manage)cells.push(append(el('div','toolbar'),btn('Editar',()=>reorderEditor(row),'small secondary'),btn(d.enabled?'Desativar':'Ativar',()=>toggleRule(row),'small secondary'),btn('× Excluir',()=>deleteRule(row),'danger small')));return cells;})):empty('Nenhum parâmetro de reposição cadastrado.'));main.append(section);
}
function reorderEditor(row){
 if(!context.can_manage)return;
 modalForm(row?'Editar regra de reposição':'Nova regra de reposição',form=>{
  form.classList.add('rule-form');const d=row?.data||{},fields={};
  for(const[key,label,category]of [['type','Tipo de vidro','type'],['color','Cor de vidro','color'],['thickness_mm','Espessura · mm','thickness']]){const input=field(form,label,key,'select','',true);options(input,catalogValues(category));input.value=U.catalogText(d[key]??'');fields[key]=input;}
  for(const[key,label]of [['width_mm','Largura da chapa · mm'],['height_mm','Altura da chapa · mm'],['minimum_sheets','Ponto mínimo · chapas úteis'],['target_sheets','Estoque alvo · chapas úteis']]){const input=field(form,label,key,'number',d[key]??'',true),dimension=key==='width_mm'||key==='height_mm';input.min=dimension?'0.001':'0';input.max=dimension?'20000':'1000000';input.step=dimension?'0.001':'1';fields[key]=input;}
  const enabled=el('input');enabled.type='checkbox';enabled.name='enabled';enabled.checked=d.enabled!==false;form.append(append(el('label','checkbox-label full-width'),enabled,el('span','','Regra ativa')),notice('O mínimo aciona a sugestão de reposição até o estoque alvo. Nenhuma entrada ou compra é criada automaticamente.'));
  return()=>({...validateRule({...values(fields),enabled:enabled.checked}),...(row?{id:row.id}:{})});
 },'reorder_rule_save');
}
function toggleRule(row){
 if(!context.can_manage)return;const next=row.data.enabled===false;const send=sender();
 openModal(next?'Ativar regra de reposição':'Desativar regra de reposição',body=>{body.append(el('p','',boxName(row)),notice(next?'Esta regra voltará a participar da sugestão de reposição.':'Esta regra deixará de participar da sugestão de reposição. O estoque e o histórico serão preservados.'));const errors=el('div');errors.hidden=true;errors.setAttribute('role','alert');const save=btn(next?'Ativar regra':'Desativar regra',async()=>{if(save.disabled)return;save.disabled=true;try{const payload={id:row.id,...validateRule({...row.data,enabled:next})};await send('reorder_rule_save',payload);await refresh();closeModal();render();toast(next?'Regra ativada.':'Regra desativada.');}catch(e){showError(errors,e);}finally{save.disabled=false;}});body.append(errors,append(el('div','form-actions'),btn('Cancelar',closeModal,'secondary'),save));});
}
function deleteRule(row){
 const owner=context;if(!owner?.can_manage)return;const send=sender();
 openModal('Excluir regra de reposição',body=>{
  const form=el('form','form-grid');
  form.append(el('p','full-width',boxName(row)),el('p','muted full-width',`Mínimo: ${num(row.data.minimum_sheets,0)} chapas · Alvo: ${num(row.data.target_sheets,0)} chapas.`),notice('Esta regra será removida dos parâmetros de reposição. O estoque e o histórico de alterações serão preservados.'));
  const reason=field(form,'Motivo da exclusão','reason','textarea','',true);reason.minLength=3;reason.maxLength=2000;
  const consent=el('input');consent.type='checkbox';consent.name='confirm_delete_rule';consent.required=true;
  form.append(append(el('label','checkbox-label full-width'),consent,el('span','','Confirmo a exclusão desta regra de reposição.')));
  const errors=el('div','form-error');errors.hidden=true;errors.setAttribute('role','alert');
  const cancel=btn('Cancelar',closeModal,'secondary'),submit=el('button','button danger small','× Excluir regra');submit.type='submit';
  form.append(errors,append(el('div','form-actions'),cancel,submit));body.append(form);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(submit.disabled||context!==owner)return;errors.hidden=true;
   const text=reason.value.trim();if(text.length<3||text.length>2000||!consent.checked){showError(errors,new Error('Informe um motivo com pelo menos três caracteres e confirme a exclusão.'));return;}
   submit.disabled=true;cancel.disabled=true;
   try{
    await send('reorder_rule_delete',{id:row.id,updated_at:row.updated_at||row.created_at,reason:text});if(context!==owner)return;
    const updated=await refresh(owner);if(context!==owner)return;
    if(body.isConnected)closeModal();if(updated)render();toast('Regra de reposição excluída.'+(updated?'':' Atualize os dados para conferir a lista.'));
   }catch(error){if(context===owner&&body.isConnected)showError(errors,error);}finally{submit.disabled=false;cancel.disabled=false;}
  });
 });
}

function elapsedSeconds(inv,now=Date.now()){
 if(inv.data.status==='closed'&&Number.isFinite(inv.data.duration_seconds)&&inv.data.duration_seconds>=0)return inv.data.duration_seconds;
 const start=Date.parse(inv.data.started_at||inv.created_at),end=inv.data.status==='closed'?Date.parse(inv.data.closed_at):now;
 return Number.isFinite(start)&&Number.isFinite(end)&&end>=start?Math.floor((end-start)/1000):null;
}
function durationText(seconds){if(!Number.isFinite(seconds))return 'Sem registro';const whole=Math.max(0,Math.floor(seconds)),hours=Math.floor(whole/3600),minutes=Math.floor(whole%3600/60),remaining=whole%60;return [hours,minutes,remaining].map(n=>String(n).padStart(2,'0')).join(':');}
function stopInventoryClock(){if(inventoryClock!==null){clearInterval(inventoryClock);inventoryClock=null;}}
function durationCard(inv,live=false){
 const element=stat('Tempo da conferência',durationText(elapsedSeconds(inv)),live?'Tempo decorrido desde o início':'Duração registrada');element.classList.add('inventory-duration-card');
 const value=element.querySelector('strong');value.classList.add('inventory-duration-value');if(live){value.id='inventory-elapsed';value.setAttribute('aria-live','off');const owner=context;inventoryClock=setInterval(()=>{if(context!==owner||!value.isConnected){stopInventoryClock();return;}value.textContent=durationText(elapsedSeconds(inv));},1000);}return element;
}
function knownLooseSpecs(inv){
 const unique=new Map();for(const row of [...kinds('box'),...inventoryBoxes(inv),...kinds('loose'),...kinds('reorder_rule')]){
  const d=row.data,w=Number(d.width_mm),h=Number(d.height_mm),thick=Number(d.thickness_mm);if(!d.type||!d.color||!Number.isFinite(w)||w<=0||!Number.isFinite(h)||h<=0||!Number.isFinite(thick)||thick<=0)continue;
  const spec={type:U.catalogText(d.type),color:U.catalogText(d.color),thickness_mm:thick,width_mm:w,height_mm:h};unique.set(U.sku(spec),spec);
 }return [...unique.values()];
}

function startInventory(){
 if(active()){navigate('daily');return;}if(!catalogValues('warehouse').length){toast('Cadastre pelo menos um local antes de iniciar.',true);navigate('catalog');return;}
 modalForm('Iniciar inventário diário',form=>{
  const date=field(form,'Dia da conferência','date','date',nowDate(),true);date.max=nowDate();
  const group=el('fieldset','location-selection full-width');group.setAttribute('aria-required','true');group.append(el('legend','','Locais desta conferência · escolha um ou mais'));const list=el('div','warehouse-select-list'),inputs=[];
  for(const name of catalogValues('warehouse')){const label=el('label','checkbox-label'),input=el('input'),text=el('span','',name);input.type='checkbox';input.name='warehouses';input.value=name;label.append(input,text);list.append(label);inputs.push({input,text,name});}
  function updateOptions(){for(const item of inputs){const done=kinds('inventory').some(inv=>inv.work_date===date.value&&inv.data.status==='closed'&&inventoryLocations(inv).some(name=>U.catalogKey(name)===U.catalogKey(item.name)));item.input.disabled=done;if(done)item.input.checked=false;item.text.textContent=item.name+(done?' · já conferido nesta data':'');}}
  date.addEventListener('change',updateOptions);updateOptions();
  group.append(append(el('div','location-selection-actions toolbar'),btn('Selecionar todos',()=>inputs.forEach(({input})=>{if(!input.disabled)input.checked=true;}),'small secondary'),btn('Limpar locais',()=>inputs.forEach(({input})=>input.checked=false),'small secondary')),list);form.append(group,notice('Somente os locais selecionados entram nesta conferência. Novas caixas recebidas nesses locais também serão incluídas para leitura.'));
  return()=>{const warehouses=inputs.filter(({input})=>input.checked&&!input.disabled).map(({name})=>name);if(!warehouses.length)throw new Error('Selecione pelo menos um local para iniciar o inventário.');return {date:date.value,warehouses};};
 },'inventory_start',()=>navigate('daily'));
}
function normalizeCode(raw){const text=String(raw).trim();try{const url=new URL(text);const item=new URLSearchParams(url.hash.replace(/^#/,''));if(item.has('item'))return item.get('item');}catch{}return text.replace(/^#?item=/,'');}
function daily(main){
 const inv=active();main.append(title('Inventário diário',inv?`Conferência de ${dateText(inv.work_date)} · ${locationCaption(inv)} · caixas e avulsas em qualquer ordem.`:'Inicie uma conferência para registrar as caixas fechadas e as chapas avulsas.'));
 if(!inv){const c=card('Pronto para conferir');c.append(el('p','','Escaneie as caixas fechadas e conte as avulsas nos locais selecionados.'),btn('Iniciar inventário diário',startInventory));main.append(c);return;}
 const scans=kinds('scan').filter(r=>r.parent_id===inv.id),loose=kinds('loose').filter(r=>r.parent_id===inv.id),decisions=kinds('decision').filter(r=>r.parent_id===inv.id),expected=inv.data.expected||[];
 const pending=expected.filter(id=>!scans.some(r=>r.data.box_id===id)&&!decisions.some(r=>r.data.box_id===id));
 const progress=el('div','stats-grid');append(progress,stat('Caixas esperadas',num(expected.length,0),'Caixas incluídas nesta conferência'),stat('Caixas escaneadas',num(scans.length,0),'Leituras únicas confirmadas'),stat('Caixas sem leitura',num(pending.length,0),'Aberturas para confirmar no encerramento'),stat('Chapas avulsas',num(loose.reduce((n,r)=>n+Number(r.data.quantity),0),0),'Contagem desta conferência'),durationCard(inv,true));main.append(progress);
 const entry=card('1. Conferir no galpão'),form=el('form','scan-form'),label=el('label','','Código da caixa · leitor ou digitação');label.htmlFor='scan-code';
 const input=el('input');input.id='scan-code';input.autocomplete='off';input.placeholder='Escaneie ou informe o código CDE';input.required=true;
 const submit=el('button','button','Confirmar leitura');submit.type='submit';append(form,label,input,submit);
 const feedback=el('div');feedback.setAttribute('role','status');const scanSend=sender();let scanBusy=false;
 async function confirmCode(code){if(scanBusy)return;scanBusy=true;submit.disabled=true;try{await scanSend('inventory_scan',{inventory_id:inv.id,code:normalizeCode(code)});await refreshRender();document.getElementById('scan-code')?.focus();toast('Caixa conferida.');}catch(e){feedback.replaceChildren(notice(e.message,'error'));throw e;}finally{scanBusy=false;submit.disabled=false;}}
 form.addEventListener('submit',async e=>{e.preventDefault();try{await confirmCode(input.value);}catch{}});
 const cameraButton=btn('Abrir câmera',()=>scanCamera(inv));cameraButton.id='camera-scan-open';entry.append(form,feedback,append(el('div','toolbar'),cameraButton,btn('Lançar chapa avulsa',()=>looseForm(inv),'secondary'),btn('Receber novas caixas',()=>navigate('entries'),'secondary')));main.append(entry);
 const counted=card('Chapas avulsas registradas');counted.append(loose.length?table(['Vidro','Galpão','Chapas','Avarias','Observações','Ação'],loose.map(r=>[boxName(r),r.data.warehouse,num(r.data.quantity,0),num(r.data.damaged,0),r.data.notes||'—',btn('×',()=>removeLoose(r),'danger small')])):empty('Nenhuma chapa avulsa registrada nesta conferência.'));main.append(counted);
 const check=card('2. Conferir caixas sem leitura');check.append(el('p','muted','As caixas sem leitura podem ser confirmadas como abertas no encerramento. Revise as exceções que continuam fechadas ou não foram localizadas.'));
 const unscanned=inventoryBoxes(inv).filter(box=>!scans.some(scan=>scan.data.box_id===box.id));if(!unscanned.length)check.append(empty('Todas as caixas esperadas foram escaneadas.'));
 else for(const box of unscanned){const decision=decisions.find(r=>r.data.box_id===box.id),row=el('div','reconcile-row');append(row,append(el('div'),itemLink(box),el('p','',boxName(box)),el('small','muted',`${box.data.warehouse} · ${num(box.data.sheets,0)} chapas · NF ${box.data.invoice}`)),append(el('div','toolbar'),decision?statusBadge(decision.data.outcome):el('span','badge','Abertura sugerida'),btn(decision?'Revisar':'Validar',()=>decisionForm(inv,box,decision),'small')));check.append(row);}main.append(check);
 const review=card('3. Comparar caixas abertas e avulsas');review.append(reconciliation(inv));main.append(review);
 const finish=card('4. Encerrar a conferência'),finishForm=el('form'),checks=[];
 for(const name of inv.data.warehouses||[]){const l=el('label','checkbox-label'),input=el('input');input.type='checkbox';input.required=true;input.value=name;checks.push(input);append(l,input,el('span','',name+' · caixas e avulsas conferidas'));finishForm.append(l);}
 let confirmOpened;if(pending.length){confirmOpened=el('input');confirmOpened.type='checkbox';confirmOpened.name='confirm_unscanned_opened';confirmOpened.required=true;finishForm.append(append(el('label','checkbox-label'),confirmOpened,el('span','',`Confirmo que as ${num(pending.length,0)} caixa(s) sem leitura foram abertas e que as avulsas foram contadas.`)));}
 const errors=el('div');errors.hidden=true;const button=el('button','button','Concluir inventário');button.type='submit';finishForm.append(errors,button);
 const send=sender(),owner=context;finishForm.addEventListener('submit',async e=>{e.preventDefault();if(button.disabled||context!==owner)return;errors.hidden=true;
  if(checks.some(input=>!input.checked)||confirmOpened&&!confirmOpened.checked){showError(errors,new Error('Confirme todos os locais e as aberturas das caixas sem leitura antes de concluir.'));return;}
  button.disabled=true;try{await send('inventory_finish',{inventory_id:inv.id,confirmed_warehouses:checks.filter(i=>i.checked).map(i=>i.value),...(pending.length?{opened_box_ids:pending}:{})});if(context!==owner)return;await refresh(owner);if(context!==owner)return;stopInventoryClock();location.hash='inventory='+inv.id;render();toast('Inventário concluído e registrado.');}catch(ex){if(context===owner&&finishForm.isConnected)showError(errors,ex);button.disabled=false;}
 });finish.append(finishForm);main.append(finish);if(context.can_manage)main.append(btn('× Excluir inventário',()=>deleteRecord('inventory',inv),'danger small'));
}
function looseForm(inv){
 const specs=knownLooseSpecs(inv);if(!specs.length){toast('Cadastre uma caixa deste vidro antes de lançar avulsas.',true);return;}
 modalForm('Lançar chapa avulsa',form=>{
  const type=field(form,'Tipo de vidro','type','select','',true),color=field(form,'Cor do vidro','color','select','',true),thickness=field(form,'Espessura · mm','thickness_mm','select','',true),size=field(form,'Tamanho da chapa cadastrado','size_key','select','',true),warehouse=field(form,'Galpão / local','warehouse','select','',true);
  options(warehouse,inventoryLocations(inv));if(inventoryLocations(inv).length===1)warehouse.value=inventoryLocations(inv)[0];
  const quantity=field(form,'Quantidade de chapas avulsas','quantity','number','',true),damaged=field(form,'Chapas avariadas · incluídas no total','damaged','number',0,true);quantity.min='1';quantity.max='100000';quantity.step='1';damaged.min='0';damaged.max='100000';damaged.step='1';
  const notes=field(form,'Observações · lista / localização das chapas','notes','textarea');
  function fill(control,choices){const previous=control.value;options(control,choices);if(choices.some(choice=>(Array.isArray(choice)?choice[0]:choice)===previous))control.value=previous;else control.value=choices.length===1?(Array.isArray(choices[0])?choices[0][0]:choices[0]):'';}
  function labels(values){return [...new Map(values.map(value=>[U.catalogKey(value),U.catalogText(value)])).values()];}
  const matchType=()=>specs.filter(spec=>U.catalogKey(spec.type)===U.catalogKey(type.value));
  const matchColor=()=>matchType().filter(spec=>U.catalogKey(spec.color)===U.catalogKey(color.value));
  const matchThickness=()=>matchColor().filter(spec=>spec.thickness_mm===Number(thickness.value));
  function sizes(){const dims=new Map(matchThickness().map(spec=>[spec.width_mm+'x'+spec.height_mm,`${num(spec.width_mm,0)} × ${num(spec.height_mm,0)} mm`]));fill(size,[...dims]);}
  function thicknesses(){fill(thickness,[...new Set(matchColor().map(spec=>String(spec.thickness_mm)))].sort((a,b)=>Number(a)-Number(b)));sizes();}
  function colors(){fill(color,labels(matchType().map(spec=>spec.color)));thicknesses();}
  fill(type,labels(specs.map(spec=>spec.type)));colors();type.addEventListener('change',colors);color.addEventListener('change',thicknesses);thickness.addEventListener('change',sizes);
  return()=>{const spec=matchThickness().find(spec=>spec.width_mm+'x'+spec.height_mm===size.value);if(!spec)throw new Error('Selecione o vidro, a cor, a espessura e o tamanho cadastrado.');const q=Number(quantity.value),bad=Number(damaged.value);if(!Number.isSafeInteger(q)||q<1||q>100000||!Number.isSafeInteger(bad)||bad<0||bad>q)throw new Error('Informe quantidades inteiras e avarias dentro do total.');if(!inventoryLocations(inv).some(name=>U.catalogKey(name)===U.catalogKey(warehouse.value)))throw new Error('Selecione um local desta conferência.');return {inventory_id:inv.id,...spec,warehouse:warehouse.value,quantity:q,damaged:bad,notes:notes.value.trim()};};
 },'inventory_loose');
}
function removeLoose(row){const send=sender();openModal('Remover contagem avulsa',body=>{body.append(el('p','','Remover este lançamento da conferência atual? A alteração ficará no histórico.'));const error=el('div');const remove=btn('× Remover',async()=>{remove.disabled=true;try{await send('inventory_loose_remove',{id:row.id});await refresh();closeModal();render();toast('Contagem removida.');}catch(e){showError(error,e);remove.disabled=false;}},'danger');body.append(error,append(el('div','form-actions'),btn('Cancelar',closeModal,'secondary'),remove));});}
function decisionForm(inv,box,existing){modalForm('Validar caixa '+U.shortCode(box.data.code),form=>{form.append(el('p','full-width',boxName(box)),el('p','muted full-width',`${num(box.data.sheets,0)} chapas · ${box.data.warehouse} · NF ${box.data.invoice}`));const outcome=field(form,'Situação encontrada','outcome','select','',true);options(outcome,[['opened','Confirmo que foi aberta'],['sealed','Continua fechada · conferência manual'],['missing','Não localizada · registrar ocorrência']]);outcome.value=existing?.data.outcome||'';const notes=field(form,'Observação / ocorrência','notes','textarea',existing?.data.notes||'');outcome.addEventListener('change',()=>{notes.required=outcome.value!=='opened';});notes.required=existing?.data.outcome&&existing.data.outcome!=='opened';form.append(notice('Chapas avulsas ficam agrupadas por tipo, cor, espessura e dimensões. Havendo mais de uma caixa compatível, a nota fiscal de origem não é presumida.'));return()=>({inventory_id:inv.id,box_id:box.id,outcome:outcome.value,notes:notes.value.trim()});},'inventory_decide');}
function reconciliation(inv){
 const boxes=inventoryBoxes(inv),scans=kinds('scan').filter(r=>r.parent_id===inv.id),loose=kinds('loose').filter(r=>r.parent_id===inv.id),decisions=kinds('decision').filter(r=>r.parent_id===inv.id);
 const opened=boxes.filter(b=>decisions.some(d=>d.data.box_id===b.id&&d.data.outcome==='opened')||inv.data.status==='active'&&!scans.some(r=>r.data.box_id===b.id)&&!decisions.some(r=>r.data.box_id===b.id));
 const groups=new Map();for(const b of [...opened,...loose]){const d=b.data,key=U.sku(d);if(!groups.has(key))groups.set(key,{data:d,boxes:[],loose:0,damaged:0});const g=groups.get(key);if(b.kind==='box')g.boxes.push(b);else{g.loose+=Number(d.quantity);g.damaged+=Number(d.damaged||0);}}
 const wrap=el('div','reconciliation-block');if(!groups.size){wrap.append(empty('Confirme as aberturas e registre as chapas avulsas para comparar.'));return wrap;}
 const headers=['Vidro',inv.data.status==='active'?'Caixas abertas / a confirmar':'Caixas abertas','Chapas em caixas','Avulsas','Diferença (chapas)'];
 const titles=['Tipo, cor, espessura e dimensões da chapa',inv.data.status==='active'?'Caixas abertas ou com abertura a confirmar nesta conferência':'Caixas abertas nesta conferência','Quantidade de chapas nas caixas abertas nesta conferência','Chapas avulsas contadas nesta conferência','Avulsas contadas menos a quantidade nas caixas abertas nesta conferência'];
 wrap.append(table(headers,[...groups.values()].map(g=>{const expected=g.boxes.reduce((sum,b)=>sum+Number(b.data.sheets),0);return [boxName(g.data),num(g.boxes.length,0),num(expected,0),num(g.loose,0),num(g.loose-expected,0)];}),{className:'reconciliation-table',label:'Comparação de caixas abertas e chapas avulsas',numericColumns:[1,2,3,4],headerTitles:titles}));
 wrap.append(notice('Avulsas podem incluir saldos anteriores. A diferença compara as avulsas contadas com as chapas nas caixas abertas nesta conferência; não representa, sozinha, consumo ou quebra. A origem por nota fiscal não é presumida.'));
 return wrap;
}
function scanCamera(inv){
 const owner=context;
 openModal('Escanear QR Code ou código de barras',body=>{
  const video=el('video','scan-video');video.autoplay=true;video.muted=true;video.setAttribute('playsinline','');
  const feedback=el('div','scan-feedback');feedback.setAttribute('role','status');feedback.append(el('p','muted','Pronto para o próximo QR Code.'));
  const count=el('p','scan-session-count','Caixas conferidas nesta sessão: 0'),errors=el('div','scan-errors');
  body.append(el('p','muted','Aponte a câmera para cada caixa. A leitura permanece aberta para continuar a conferência.'),video,feedback,count,errors);
  let controls,stopped=false,busy=false,needsRefresh=false,confirmed=0;const successful=new Set(),previouslyConfirmed=new Set(kinds('scan').filter(row=>row.parent_id===inv.id).map(row=>row.data.box_id)),alreadyNotified=new Set(),failed=new Map(),stoppedControls=new Set(),stoppedTracks=new Set(),send=sender();
  function stopControl(control){if(!control||stoppedControls.has(control))return;stoppedControls.add(control);try{control.stop();}catch{}}
  function stopVideo(){stopControl(controls);video.srcObject?.getTracks?.().forEach(track=>{if(stoppedTracks.has(track))return;stoppedTracks.add(track);try{track.stop();}catch{}});}
  async function refreshAfterClose(){if(context!==owner)return;try{const updated=await refresh(owner);if(context!==owner||!updated)return;if(!$('modal-root').childNodes.length){render();if(currentPage==='daily')$('camera-scan-open')?.focus();}}catch(e){if(context===owner&&!$('modal-root').childNodes.length)toast('Leitura enviada. Atualize os dados para conferir o resultado.',true);}}
  const previous=modalCleanup;modalCleanup=()=>{stopped=true;stopVideo();previous?.();if(needsRefresh&&context===owner)void refreshAfterClose();};
  const keyFor=code=>{const box=kinds('box').find(row=>row.id.toLowerCase()===code.toLowerCase()||String(row.data.code).toUpperCase()===code.toUpperCase());return {box,key:box?.id||code.toUpperCase()};};
  async function register(code,key,box){
   if(stopped||context!==owner||busy||successful.has(key))return;busy=true;needsRefresh=true;
   try{
    const result=await send('inventory_scan',{inventory_id:inv.id,code});
    if(stopped||context!==owner){if(stopped&&context===owner)void refreshAfterClose();return;}
    const actualId=String(result?.box_id||key),isRepeated=successful.has(actualId)||previouslyConfirmed.has(actualId);successful.add(key);successful.add(actualId);const failure=failed.get(key);failure?.row.remove();failed.delete(key);if(!isRepeated)confirmed++;
    feedback.className='scan-feedback success';feedback.replaceChildren(codeNode('strong','compact-code',box?.data.code||code,isRepeated?'Item já conferido: ':'Item registrado: '),el('p','','Pronto para o próximo QR Code.'));count.textContent='Caixas conferidas nesta sessão: '+confirmed;navigator.vibrate?.(70);
   }catch(e){
    if(stopped||context!==owner)return;
    feedback.className='scan-feedback error';
    if(/sessão expirou|jwt|not authenticated|session expired|não autenticad/i.test(e.message)){stopped=true;stopVideo();feedback.replaceChildren(notice('Sua sessão expirou. Feche a leitura e entre novamente com seu acesso do PDI.','error'));return;}
    feedback.replaceChildren(notice('Não foi possível registrar este código. Confira o aviso abaixo ou continue com outra caixa.','warning'));
    failed.get(key)?.row.remove();const row=el('div','scan-error-row'),retry=btn('Tentar leitura novamente',()=>{if(!busy&&!stopped){void register(code,key,box);}},'small');row.append(notice(e.message,'error'),retry);errors.append(row);failed.set(key,{row,retry});
   }finally{busy=false;}
  }
  if(!window.ZXingBrowser?.BrowserMultiFormatReader){feedback.replaceChildren(notice('Leitor de câmera indisponível. Feche e use o campo de código ou um leitor físico.','warning'));return;}
  const reader=new ZXingBrowser.BrowserMultiFormatReader();
  reader.decodeFromVideoDevice(undefined,video,async(result,error,control)=>{if(control)controls=control;if(stopped||context!==owner){stopControl(control);return;}if(!result||busy)return;const code=normalizeCode(result.getText()),{box,key}=keyFor(code);if(!code||successful.has(key)||failed.has(key))return;if(previouslyConfirmed.has(key)){if(!alreadyNotified.has(key)){alreadyNotified.add(key);feedback.className='scan-feedback success';feedback.replaceChildren(codeNode('strong','compact-code',box?.data.code||code,'Item já conferido: '),el('p','','Pronto para o próximo QR Code.'));}return;}await register(code,key,box);if(stopped||context!==owner)return;}).then(control=>{controls=control;if(stopped||context!==owner)stopControl(control);}).catch(e=>{if(stopped||context!==owner)return;feedback.replaceChildren(notice('Não foi possível abrir a câmera. Confira a permissão do navegador e use uma conexão HTTPS. Você também pode digitar o código ou usar um leitor físico.','warning'));});
 });
}
function history(main){main.append(title('Histórico','Consulte conferências concluídas e os registros de cada operação.'));const invs=kinds('inventory').slice().sort((a,b)=>b.work_date.localeCompare(a.work_date)||b.created_at.localeCompare(a.created_at));const c=card('Inventários');c.append(invs.length?table(['Data','Locais','Situação','Caixas esperadas','Duração','Registro'],invs.map(r=>{const a=el('a','text-link','Ver conferência');a.href='#inventory='+r.id;const actions=append(el('div','toolbar'),a);if(context.can_manage)actions.append(btn('× Excluir inventário',()=>deleteRecord('inventory',r),'danger small'));return[dateText(r.work_date),el('span','history-location-badges',locationCaption(r)),statusBadge(r.data.status),num(r.data.expected?.length||0,0),durationText(elapsedSeconds(r)),actions];})):empty('Nenhum inventário registrado.'));main.append(c);if(!context.can_manage)return;const logs=card('Log de operações');const entries=kinds('log').sort((a,b)=>b.created_at.localeCompare(a.created_at));logs.append(entries.length?table(['Quando','Responsável','Ação','Referência'],entries.slice(0,250).map(r=>[new Date(r.created_at).toLocaleString('pt-BR'),r.created_by_name||r.data.actor_name||r.created_by,r.data.action||r.data.event||'Operação',r.data.entity_id||r.data.result?.id||r.parent_id||'—'])):empty('Nenhuma operação registrada.'));if(entries.length>250)logs.append(el('p','muted','Exibindo as 250 operações mais recentes.'));main.append(logs);}
function inventoryPage(main,id){
 const inv=kinds('inventory').find(r=>r.id===id);if(!inv){main.append(title('Conferência'),notice('Inventário não encontrado.','error'));return;}if(inv.data.status==='active'){navigate('daily');return;}
 main.append(title('Conferência de '+dateText(inv.work_date),locationCaption(inv)+' · Registro concluído e preservado para consulta.',[btn('Voltar ao histórico',()=>navigate('history'),'secondary')]));
 const evidence=inventoryRows(inv,rows),totals=evidence.totals,consumption=buildConsumption(rows,{warehouse:inventoryLocations(inv),from:inv.work_date,to:inv.work_date}),intervals=consumption.intervals.filter(r=>r.inventory_id===inv.id);
 const stats=el('div','stats-grid');stats.append(durationCard(inv),stat('Chapas conferidas',num(totals.reduce((sum,g)=>sum+g.total_sheets,0),0),'Quantidade física no encerramento'),stat('Consumo observado',intervals.length?num(intervals.reduce((sum,r)=>sum+r.observed_sheets,0),0)+' chapas':'Sem base','Comparação com a contagem anterior'));main.append(stats);
 const c=card('Quantidades conferidas');c.append(totals.length?table(['Vidro','Galpão','Caixas','Chapas em caixa','Avulsas','Total','Avarias','m²'],totals.map(g=>[boxName(g),g.warehouse,g.boxes===null?'—':num(g.boxes,0),g.sealed_sheets===null?'—':num(g.sealed_sheets,0),g.loose_sheets===null?'—':num(g.loose_sheets,0),num(g.total_sheets,0),num(g.damaged,0),num(g.m2)])):empty('Sem detalhes quantitativos disponíveis.'));if(evidence.issues.length)c.append(notice('Este histórico tem detalhes incompletos. Os totais gravados no encerramento foram preservados.'));main.append(c);
 const rec=card('Reconciliação registrada');rec.append(reconciliation(inv));main.append(rec);
 const variation=el('details','card stock-detail');variation.append(el('summary','','Consumo e variação nesta conferência'),append(el('div','details-body'),consumptionTable(intervals)));main.append(variation);
 const occurrences=evidence.decisions.filter(d=>d.notes||d.outcome==='missing');if(occurrences.length){const c=card('Observações e ocorrências');c.append(table(['Caixa','Situação','Relato'],occurrences.map(d=>[d.code,statusLabel(d.outcome),d.notes||'—'])));main.append(c);}
 const exportRows=[['Código','Tipo','Cor','Espessura mm','Largura mm','Altura mm','Galpão','Situação','Chapas','Avarias'],...evidence.boxes.map(b=>[b.code,b.type,b.color,b.thickness_mm,b.width_mm,b.height_mm,b.warehouse,'Caixa fechada',b.sheets,b.damaged]),...evidence.loose.map(b=>['Avulso',b.type,b.color,b.thickness_mm,b.width_mm,b.height_mm,b.warehouse,'Avulsas',b.quantity,b.damaged])];
 const controls=el('div','toolbar');controls.append(btn('Exportar conferência CSV',()=>downloadCSV(exportRows,'inventario-'+inv.work_date+'.csv'),'export'));
 const xlsx=btn('Exportar conferência XLSX',async()=>{if(xlsx.disabled)return;const owner=context,route=location.hash;xlsx.disabled=true;try{const updated=await refresh(owner);if(context!==owner||location.hash!==route)return;if(!updated)throw new Error('Atualize os dados e tente exportar novamente.');const current=kinds('inventory').find(r=>r.id===id);if(!current||current.data.status!=='closed')throw new Error('Conferência não encontrada ou ainda não concluída.');const analysis=buildConsumption(rows,{warehouse:inventoryLocations(current),from:current.work_date,to:current.work_date});const book=createInventoryWorkbook(current,rows,XLSX,{consumption:analysis.intervals.filter(r=>r.inventory_id===id)});XLSX.writeFile(book,'inventario-'+current.work_date+'-'+id.slice(0,8)+'.xlsx');toast('Inventário exportado em XLSX.');}catch(error){if(context===owner)toast(error.message,true);}finally{xlsx.disabled=false;}},'export');controls.append(xlsx);main.append(controls);if(context.can_manage)main.append(btn('× Excluir inventário',()=>deleteRecord('inventory',inv),'danger small'));
}
function downloadCSV(data,filename){const text=U.csv(data);const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8;'}));const a=el('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function render(){stopInventoryClock();labelObserver?.disconnect();if(!context)return;let hash;try{hash=decodeURIComponent(location.hash.slice(1)||'overview');}catch{hash='overview';}currentPage=hash.startsWith('item=')?'items':hash.startsWith('inventory=')?'history':navs.some(n=>n[0]===hash)?hash:'overview';renderNav();$('breadcrumb-page').textContent=navs.find(n=>n[0]===currentPage)?.[2]||'Inventário';const main=$('main-content');main.replaceChildren();try{if(hash.startsWith('item='))itemPage(main,hash.slice(5));else if(hash.startsWith('inventory='))inventoryPage(main,hash.slice(10));else({overview,entries,daily,items,movements,catalog,history}[currentPage])(main);}catch(e){main.append(notice('Não foi possível montar esta tela: '+e.message,'error'));}}
async function enter(){if(loading)return;loading=true;try{const {data:{user},error}=await db.auth.getUser();if(error||!user){$('login-screen').hidden=false;$('app-screen').hidden=true;return;}context=await rpc('invd_context',{});if(!context?.allowed){context=null;$('login-screen').hidden=false;$('app-screen').hidden=true;$('login-error').textContent='Seu perfil do PDI ainda não possui autorização para este inventário. Solicite o acesso à gestão.';$('login-error').hidden=false;return;}await refresh();$('viewer-name').textContent=context.profile.full_name;$('viewer-meta').textContent=[context.profile.sector,context.profile.position].filter(Boolean).join(' · ');$('viewer-avatar').textContent=context.profile.full_name.split(/\s+/).map(x=>x[0]).slice(0,2).join('');$('login-screen').hidden=true;$('app-screen').hidden=false;$('today-label').textContent=new Date().toLocaleDateString('pt-BR',{day:'numeric',month:'long',year:'numeric'});render();}catch(e){$('login-screen').hidden=false;$('app-screen').hidden=true;$('login-error').textContent=readableError(e);$('login-error').hidden=false;}finally{loading=false;}}
async function boot(){try{const config=window.INV_CONFIG;if(!config?.url||!config?.key||!window.supabase?.createClient)throw new Error('Configuração de acesso indisponível. Atualize a página ou contate a gestão.');db=supabase.createClient(config.url,config.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,storageKey:'cde-inventory-auth'}});if(config.pdiUrl){$('return-pdi').href=config.pdiUrl;$('login-pdi').href=config.pdiUrl;}$('login-form').addEventListener('submit',async e=>{e.preventDefault();const submit=e.currentTarget.querySelector('button[type=submit]');submit.disabled=true;$('login-error').hidden=true;try{const{error}=await db.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error)throw new Error(/invalid login/i.test(error.message)?'E-mail ou senha inválidos. Use o mesmo acesso do PDI.':readableError(error));$('password').value='';await enter();}catch(error){$('login-error').textContent=error.message;$('login-error').hidden=false;}finally{submit.disabled=false;}});$('logout-button').addEventListener('click',async()=>{try{await db.auth.signOut({scope:'local'});context=null;rows=[];stopInventoryClock();labelObserver?.disconnect();closeModal();setMenu(false);$('app-screen').hidden=true;$('login-screen').hidden=false;$('password').value='';}catch(e){toast(e.message,true);}});$('theme-button').addEventListener('click',()=>{const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme;try{localStorage.setItem('cde-inventory-theme',theme);}catch{}});$('menu-toggle').addEventListener('click',()=>setMenu(!document.body.classList.contains('menu-open')));$('nav-backdrop').addEventListener('click',()=>setMenu(false));document.addEventListener('keydown',e=>{if(e.key==='Escape')setMenu(false);});window.addEventListener('hashchange',render);db.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT'){context=null;rows=[];stopInventoryClock();labelObserver?.disconnect();closeModal();setMenu(false);$('app-screen').hidden=true;$('login-screen').hidden=false;}});await enter();}catch(e){$('login-error').textContent=e.message;$('login-error').hidden=false;}}
boot();
