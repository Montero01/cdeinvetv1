/** Compact native multi-value filters, shared by stock and comparison views. */
import {catalogKey,catalogText} from './utils.js?v=20261127-avulsas-export';

const node=(tag,cls,text)=>{
 const element=document.createElement(tag);
 if(cls)element.className=cls;
 if(text!==undefined)element.textContent=String(text);
 return element;
};

/** Empty selection means all values; the returned value is always an array. */
export function createMultiFilter({name,label,values=[],selected=[]}){
 const thickness=name==='thickness'||name==='thickness_mm';
 const keyOf=value=>{
  const text=catalogText(value);
  const number=Number(text.replace(',','.'));
  return thickness&&text&&Number.isFinite(number)?String(number):catalogKey(text);
 };
 const existing=Array.isArray(selected)?selected:selected===undefined||selected===null||selected===''?[]:[selected];
 const selectedKeys=new Set(existing.filter(value=>value!==undefined&&value!==null&&value!=='').map(keyOf));
 const options=[],seen=new Set();
 for(const raw of values){
  const pair=Array.isArray(raw)?raw:[raw,raw],value=catalogText(pair[0]),text=catalogText(pair[1]),key=keyOf(value);
  if(!value||seen.has(key))continue;
  seen.add(key);options.push({value,text,key});
 }
 const element=node('div','field multi-filter-field');
 const labelNode=node('span','multi-filter-label',label);
 const details=node('details','multi-filter'),summary=node('summary'),caption=node('span','multi-filter-caption');
 const uid='multi-filter-'+String(name).replace(/[^a-zA-Z0-9_-]/g,'')+'-'+Math.random().toString(36).slice(2,9);
 labelNode.id=uid+'-label';details.dataset.filter=String(name);details.setAttribute('aria-labelledby',labelNode.id);
 summary.id=uid;summary.append(caption);details.append(summary);
 const body=node('div','multi-filter-body'),actions=node('div','multi-filter-actions'),list=node('div','multi-filter-options');
 const all=node('button','button small secondary','Todos'),clear=node('button','button small secondary','Limpar');
 all.type=clear.type='button';all.setAttribute('aria-label','Selecionar todos: '+label);clear.setAttribute('aria-label','Limpar seleção: '+label);
 actions.append(all,clear);body.append(actions,list);details.append(body);element.append(labelNode,details);
 const controls=[];
 for(const option of options){
  const row=node('label','checkbox-label'),input=node('input'),text=node('span','',option.text);
  input.type='checkbox';input.name=String(name);input.value=option.value;input.checked=selectedKeys.has(option.key);
  row.append(input,text);list.append(row);controls.push({input,text:option.text});
 }
 if(!controls.length){list.append(node('p','muted multi-filter-empty','Nenhuma opção cadastrada.'));all.disabled=clear.disabled=true;}
 const value=()=>controls.filter(({input})=>input.checked).map(({input})=>input.value);
 function update(){
  const checked=controls.filter(({input})=>input.checked),labels=checked.map(option=>option.text);
  caption.textContent=!checked.length||checked.length===controls.length?'Todos':checked.length<=2?labels.join(', '):checked.length+' selecionados';
  summary.setAttribute('aria-label',label+': '+caption.textContent);
  summary.title=labels.length?labels.join(', '):'Todos';
  details.dataset.selectedCount=String(checked.length);
 }
 for(const {input}of controls)input.addEventListener('change',update);
 function notify(){const ChangeEvent=document.defaultView?.Event??Event;element.dispatchEvent(new ChangeEvent('change',{bubbles:true}));}
 all.addEventListener('click',()=>{for(const {input}of controls)input.checked=true;update();notify();});
 clear.addEventListener('click',()=>{for(const {input}of controls)input.checked=false;update();notify();});
 details.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&details.open){details.open=false;event.stopPropagation();summary.focus();}
 });
 details.addEventListener('toggle',()=>{
  if(!details.open)return;
  const host=element.closest('form')||element.parentElement;
  for(const other of host?.querySelectorAll('details.multi-filter')||[])if(other!==details)other.open=false;
 });
 update();
 return{element,value};
}
