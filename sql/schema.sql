-- CDE Inventário Diário. Uma tabela de domínio, sem alterar profiles/PDI.
begin;
create schema if not exists invd_private;
revoke all on schema invd_private from public,anon;
grant usage on schema invd_private to authenticated;
create table public.inventarydaily_table (
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in('access','catalog','box','inventory','scan','loose','decision','log','reorder_rule','stock_move')),
 parent_id uuid references public.inventarydaily_table(id),
 work_date date not null default (now() at time zone 'America/Manaus')::date,
 data jsonb not null default '{}' check(jsonb_typeof(data)='object'),
 created_by uuid references public.profiles(id), created_by_name text not null default '',
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index invd_rule_sku on public.inventarydaily_table(lower(data->>'type'),lower(data->>'color'),((data->>'thickness_mm')::numeric),((data->>'width_mm')::numeric),((data->>'height_mm')::numeric)) where kind='reorder_rule';
create index invd_created_by on public.inventarydaily_table(created_by);
create index invd_parent on public.inventarydaily_table(parent_id,kind);
create index invd_kind_time on public.inventarydaily_table(kind,created_at,id);
create unique index invd_code on public.inventarydaily_table((data->>'code')) where kind='box';
create index invd_session_day on public.inventarydaily_table(work_date) where kind='inventory';
create unique index invd_one_active on public.inventarydaily_table((kind)) where kind='inventory' and data->>'status'='active';
create unique index invd_scan_once on public.inventarydaily_table(parent_id,(data->>'box_id')) where kind='scan';
create unique index invd_decision_once on public.inventarydaily_table(parent_id,(data->>'box_id')) where kind='decision';
create unique index invd_request on public.inventarydaily_table((data->>'request_id')) where kind='log';
create unique index invd_catalog on public.inventarydaily_table((data->>'category'),lower(data->>'value')) where kind='catalog';
create unique index invd_access on public.inventarydaily_table((data->>'user_id')) where kind='access';
alter table public.inventarydaily_table enable row level security;
revoke all on public.inventarydaily_table from anon,authenticated;

create function invd_private.manager() returns boolean language sql stable security definer set search_path='' as $$
select exists(
 select 1 from public.profiles p where p.id=(select auth.uid()) and (
  p.is_master is true
  or lower(p.role)in('gerente','gerencia','manager','diretor','diretoria','director','master','admin')
  or lower(regexp_replace(trim(coalesce(p.position,'')),'\s+',' ','g'))in('coordenador de estoque','coordenadora de estoque','coordenador(a) de estoque')
  or exists(select 1 from public.inventarydaily_table a where a.kind='access'and a.data->>'user_id'=p.id::text and a.data->>'enabled'='true'and a.data->>'permission'='manager')
 ))
$$;
create function invd_private.allowed() returns boolean language sql stable security definer set search_path='' as $$
select (select auth.uid()) is not null and (invd_private.manager() or exists(select 1 from public.inventarydaily_table a join public.profiles p on p.id=(select auth.uid()) where a.kind='access' and a.data->>'user_id'=p.id::text and a.data->>'enabled'='true'))
$$;
revoke all on function invd_private.manager(),invd_private.allowed() from public,anon;
grant execute on function invd_private.manager(),invd_private.allowed() to authenticated;
grant select on public.inventarydaily_table to authenticated;
create policy invd_read on public.inventarydaily_table for select to authenticated using ((select invd_private.allowed()) and kind<>'access' and (kind<>'log' or (select invd_private.manager())));

insert into public.inventarydaily_table(kind,data,created_by_name)
 select 'access',jsonb_build_object('user_id',id,'enabled',true),'Configuração inicial' from public.profiles where full_name='Vitor Amaral';
insert into public.inventarydaily_table(kind,data,created_by_name)
select 'catalog',jsonb_build_object('category',category,'value',value),'Configuração inicial' from (values
('type','Comum'),('type','Laminado'),('type','Espelho'),('type','Habitat'),('type','Outro'),
('color','Verde'),('color','Incolor'),('color','Fumê'),('color','Cinza'),('color','Reflexivo'),('color','Âmbar'),
('thickness','4'),('thickness','6'),('thickness','8'),('thickness','10'),('thickness','12'))v(category,value);

create function invd_private.context() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.profiles;begin
select * into p from public.profiles where id=auth.uid();
if p.id is null then raise exception 'Entre com seu acesso do PDI.' using errcode='42501';end if;
return jsonb_build_object('profile',jsonb_build_object('id',p.id,'full_name',p.full_name,'role',p.role,'sector',p.sector,'position',p.position),'allowed',invd_private.allowed(),'can_manage',invd_private.manager());end$$;
create function public.invd_context() returns jsonb language sql stable security invoker set search_path='' as $$select invd_private.context()$$;

create function invd_private.list(p_offset integer,p_limit integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
if not invd_private.allowed() then raise exception 'Seu perfil não tem acesso ao inventário.' using errcode='42501';end if;
return (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at,t.id),'[]') from (select * from public.inventarydaily_table where kind<>'access' and (kind<>'log' or invd_private.manager()) order by created_at,id offset greatest(0,p_offset) limit least(greatest(1,p_limit),1000))t);
end$$;
create function public.invd_list(p_offset integer default 0,p_limit integer default 500) returns jsonb language sql stable security invoker set search_path='' as $$select invd_private.list(p_offset,p_limit)$$;

-- Comparação de rótulos sem espaços repetidos/invisíveis, preservando acentos e palavras.
create function invd_private.catalog_text(p text)returns text language sql immutable set search_path=''as $$
select btrim(regexp_replace(translate(replace(replace(normalize(coalesce(p,''),NFC),chr(8203),''),chr(65279),''),U&'\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000',repeat(' ',19)),'[[:space:]]+',' ','g'))
$$;
create function invd_private.catalog_key(category text,p text)returns text language sql immutable set search_path=''as $$
select case when category='thickness'and replace(invd_private.catalog_text(p),',','.')~'^[0-9]+([.][0-9]+)?$' then trim_scale(replace(invd_private.catalog_text(p),',','.')::numeric)::text else lower(invd_private.catalog_text(p))end
$$;
create function invd_private.catalog_value(category text,p text)returns text language sql stable set search_path=''as $$
select case when category='thickness' then invd_private.catalog_key(category,data->>'value')else invd_private.catalog_text(data->>'value')end from public.inventarydaily_table where kind='catalog'and data->>'category'=category and invd_private.catalog_key(category,data->>'value')=invd_private.catalog_key(category,p)order by created_at,id limit 1
$$;
revoke all on function invd_private.catalog_text(text),invd_private.catalog_key(text,text),invd_private.catalog_value(text,text) from public,anon,authenticated;
create index invd_catalog_normalized on public.inventarydaily_table((data->>'category'),invd_private.catalog_key(data->>'category',data->>'value'))where kind='catalog';

-- Referências de domínio mantêm os rótulos do cadastro disponíveis no histórico.
create function invd_private.catalog_in_use(category text,label text)returns boolean language sql stable set search_path=''as $$
with source as(
 select kind,data from public.inventarydaily_table where kind in('box','loose','reorder_rule','stock_move','inventory')
),documents as(
 select data as spec from source where kind in('box','loose','reorder_rule','stock_move')
 union all select data->'spec'from source where kind='stock_move'and jsonb_typeof(data->'spec')='object'
 union all select snapshot.value->'data'from source s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.data->'box_snapshot')='array'then s.data->'box_snapshot'else'[]'::jsonb end)snapshot where s.kind='inventory'and jsonb_typeof(snapshot.value->'data')='object'
 union all select summary.value from source s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.data->'summary'->'groups')='array'then s.data->'summary'->'groups'else'[]'::jsonb end)summary where s.kind='inventory'
)
select exists(select 1 from documents d where case
 when category in('type','color')then invd_private.catalog_key(category,d.spec->>category)=invd_private.catalog_key(category,label)
 when category='thickness'then invd_private.catalog_key(category,d.spec->>'thickness_mm')=invd_private.catalog_key(category,label)
 when category='warehouse'then exists(select 1 from(values(d.spec->>'warehouse'),(d.spec->>'received_warehouse'),(d.spec->>'from_warehouse'),(d.spec->>'to_warehouse'))w(value)where invd_private.catalog_key(category,w.value)=invd_private.catalog_key(category,label))
 else false end)
 or(category='warehouse'and exists(select 1 from source s cross join lateral jsonb_array_elements_text(case when jsonb_typeof(s.data->'warehouses')='array'then s.data->'warehouses'else'[]'::jsonb end)w(value)where s.kind='inventory'and invd_private.catalog_key(category,w.value)=invd_private.catalog_key(category,label)))
$$;
revoke all on function invd_private.catalog_in_use(text,text)from public,anon,authenticated;

create function invd_private.scope_has(locals jsonb,loc text)returns boolean language sql immutable set search_path=''as $$
select exists(select 1 from jsonb_array_elements_text(coalesce(locals,'[]'))w where invd_private.catalog_key('warehouse',w.value)=invd_private.catalog_key('warehouse',loc))
$$;
create function invd_private.scopes_overlap(a jsonb,b jsonb)returns boolean language sql immutable set search_path=''as $$
select exists(select 1 from jsonb_array_elements_text(coalesce(a,'[]'))w where invd_private.scope_has(b,w.value))
$$;
create function invd_private.sku_key(p jsonb)returns jsonb language sql immutable set search_path=''as $$
select jsonb_build_array(invd_private.catalog_key('type',p->>'type'),invd_private.catalog_key('color',p->>'color'),(p->>'thickness_mm')::numeric,(p->>'width_mm')::numeric,(p->>'height_mm')::numeric)
$$;
create function invd_private.loose_balance(p jsonb)returns jsonb language sql stable set search_path=''as $$
with base as(select *from public.inventarydaily_table where kind='inventory'and data->>'status'='closed'and invd_private.scope_has(data->'warehouses',p->>'warehouse')order by work_date desc,created_at desc,id desc limit 1),
lines as(select coalesce(sum((x.data->>'quantity')::bigint),0)q,coalesce(sum((x.data->>'damaged')::bigint),0)d from public.inventarydaily_table x where x.kind='loose'and x.parent_id=(select id from base)and invd_private.catalog_key('warehouse',x.data->>'warehouse')=invd_private.catalog_key('warehouse',p->>'warehouse')and invd_private.sku_key(x.data)=invd_private.sku_key(p)),
flows as(select data,case when data->>'action'='unpack'then(case when invd_private.catalog_key('warehouse',data->>'from_warehouse')=invd_private.catalog_key('warehouse',p->>'warehouse')then 1 else 0 end)else(case when invd_private.catalog_key('warehouse',data->>'to_warehouse')=invd_private.catalog_key('warehouse',p->>'warehouse')then 1 else 0 end-case when invd_private.catalog_key('warehouse',data->>'from_warehouse')=invd_private.catalog_key('warehouse',p->>'warehouse')then 1 else 0 end)end as sign from public.inventarydaily_table where kind='stock_move'and(data->>'source'='loose'or data->>'action'='unpack')and created_at>coalesce((select(data->>'closed_at')::timestamptz from base),(select updated_at from base),'-infinity'::timestamptz)and invd_private.sku_key(data)=invd_private.sku_key(p)),
moves as(select coalesce(sum((data->>'quantity')::bigint*sign),0)q,coalesce(sum((data->>'damaged')::bigint*sign),0)d from flows)
select jsonb_build_object('quantity',lines.q+moves.q,'damaged',lines.d+moves.d,'baseline_id',(select id from base))from lines,moves
$$;
revoke all on function invd_private.scope_has(jsonb,text),invd_private.scopes_overlap(jsonb,jsonb),invd_private.sku_key(jsonb),invd_private.loose_balance(jsonb)from public,anon,authenticated;

create function invd_private.spec(p jsonb,loose boolean default false) returns jsonb language plpgsql stable set search_path='' as $$
declare k text;v numeric;r jsonb:='{}';q bigint;d bigint;
begin
foreach k in array array['type','color','warehouse'] loop
 if length(invd_private.catalog_text(p->>k)) not between 1 and 120 then raise exception 'Informe tipo, cor e galpão (até 120 caracteres).';end if;
 r:=r||jsonb_build_object(k,invd_private.catalog_text(p->>k));
end loop;
foreach k in array array['thickness_mm','width_mm','height_mm'] loop
 begin v:=(p->>k)::numeric;exception when others then raise exception 'Dimensão ou espessura inválida.';end;
 if v is null or v<=0 or v>20000 or v<>round(v,3) then raise exception 'Dimensão ou espessura inválida.';end if;
 if k='thickness_mm' and v>100 then raise exception 'Espessura acima de 100 mm.';end if;
 r:=r||jsonb_build_object(k,trim_scale(v));
end loop;
begin q:=(p->>(case when loose then 'quantity' else 'sheets' end))::numeric;d:=coalesce((p->>'damaged')::numeric,0);
exception when others then raise exception 'Quantidade e avarias devem ser inteiras.';end;
if q is null or q<1 or q>100000 or d<0 or d>q or (p->>(case when loose then 'quantity' else 'sheets' end))::numeric<>q or coalesce((p->>'damaged')::numeric,0)<>d then raise exception 'Quantidade inválida ou avarias acima do total de chapas.';end if;
r:=r||jsonb_build_object(case when loose then 'quantity' else 'sheets' end,q,'damaged',d);
if not loose then
 if length(trim(coalesce(p->>'invoice',''))) not between 1 and 80 then raise exception 'Informe a nota fiscal (até 80 caracteres).';end if;
 r:=r||jsonb_build_object('invoice',trim(p->>'invoice'),'status','sealed');
 if coalesce(p->>'photo_url','')<>'' then
 if length(p->>'photo_url')>2000 or (p->>'photo_url') !~ '^https://[^[:space:]]+$' then raise exception 'Use um link HTTPS para a foto.';end if;
 r:=r||jsonb_build_object('photo_url',p->>'photo_url');end if;
end if;
return r||jsonb_build_object('notes',left(coalesce(p->>'notes',''),2000));
end$$;

create function invd_private.summary(sid uuid) returns jsonb language sql stable set search_path='' as $$
with inv as(select * from public.inventarydaily_table where id=sid),
b as(select b.* from inv i cross join lateral jsonb_array_elements_text(i.data->'expected')e join public.inventarydaily_table b on b.id=e.value::uuid),
sealed as(select b.* from b where exists(select 1 from public.inventarydaily_table x where x.parent_id=sid and x.data->>'box_id'=b.id::text and (x.kind='scan' or (x.kind='decision' and x.data->>'outcome'='sealed')))),
phys as(select data,(data->>'sheets')::numeric as q,'sealed' as src from sealed union all select data,(data->>'quantity')::numeric,'loose' from public.inventarydaily_table where parent_id=sid and kind='loose'),
g as(select data->>'type' as type,data->>'color' as color,(data->>'thickness_mm')::numeric as thickness_mm,(data->>'width_mm')::numeric as width_mm,(data->>'height_mm')::numeric as height_mm,data->>'warehouse' as warehouse,sum(q) as sheets,sum((data->>'damaged')::numeric) as damaged,sum(q*(data->>'width_mm')::numeric*(data->>'height_mm')::numeric/1000000) as m2,sum(q)filter(where src='sealed') as sealed_sheets,sum(q)filter(where src='loose') as loose_sheets from phys group by 1,2,3,4,5,6)
select jsonb_build_object(
'sealed_boxes',(select count(*) from sealed),
'sealed_sheets',coalesce((select sum(q) from phys where src='sealed'),0),
'sealed_damaged',coalesce((select sum((data->>'damaged')::numeric)from phys where src='sealed'),0),
'sealed_m2',coalesce((select sum(q*(data->>'width_mm')::numeric*(data->>'height_mm')::numeric/1000000)from phys where src='sealed'),0),
'loose_sheets',coalesce((select sum(q)from phys where src='loose'),0),
'loose_damaged',coalesce((select sum((data->>'damaged')::numeric)from phys where src='loose'),0),
'loose_m2',coalesce((select sum(q*(data->>'width_mm')::numeric*(data->>'height_mm')::numeric/1000000)from phys where src='loose'),0),
 'total_sheets',coalesce((select sum(q)from phys),0),
 'total_m2',coalesce((select sum(q*(data->>'width_mm')::numeric*(data->>'height_mm')::numeric/1000000)from phys),0),
 'missing_boxes',(select count(*)from public.inventarydaily_table where parent_id=sid and kind='decision' and data->>'outcome'='missing'),
 'opened_boxes',(select count(*)from public.inventarydaily_table where parent_id=sid and kind='decision' and data->>'outcome'='opened'),
 'scope_warehouses',(select data->'warehouses'from inv),
 'missing_by_warehouse',coalesce((select jsonb_agg(to_jsonb(m))from(select b.data->>'warehouse'as warehouse,count(*)as boxes from b join public.inventarydaily_table x on x.parent_id=sid and x.kind='decision'and x.data->>'box_id'=b.id::text and x.data->>'outcome'='missing'group by 1)m),'[]'),
 'groups',coalesce((select jsonb_agg(to_jsonb(g))from g),'[]'))
$$;

create function invd_private.command(p_action text,p_request_id uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profiles;session public.inventarydaily_table;box public.inventarydaily_table;prev public.inventarydaily_table;row_id uuid;sid uuid;out jsonb;v jsonb;x jsonb;ids jsonb:='[]';d date;cat text;val text;n integer;qty numeric;existing_id uuid;canonical text;source_kind text;balance jsonb;available_q bigint;available_d bigint;move_q bigint;move_d bigint;from_loc text;to_loc text;new_box_id uuid;event_time timestamptz;batch_action text;batch_results jsonb;batch_quantity bigint;batch_damaged bigint;batch_box_ids jsonb;added_box_ids jsonb;added_box_states jsonb;added_box_snapshot jsonb;pending_box_ids jsonb;opening_box_ids jsonb;started_time timestamptz;elapsed_seconds bigint;
begin
if not invd_private.allowed() then raise exception 'Seu perfil não tem acesso ao inventário.' using errcode='42501';end if;
if p_action in('inventory_delete','box_delete','reorder_rule_save','reorder_rule_delete','catalog_delete') and not invd_private.manager() then raise exception 'Somente gerência, diretoria e master podem excluir ou gerenciar parâmetros de reposição.' using errcode='42501';end if;
if p_request_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>1000000 then raise exception 'Requisição inválida ou muito grande.';end if;
select * into actor from public.profiles where id=auth.uid();
perform pg_advisory_xact_lock(763126,1);
select * into prev from public.inventarydaily_table where kind='log' and data->>'request_id'=p_request_id::text;
if prev.id is not null then
 if prev.created_by<>actor.id or prev.data->>'action'<>p_action or prev.data->'payload'<>p_payload then raise exception 'Identificador de requisição já utilizado.';end if;
 return prev.data->'result';end if;
if p_action='stock_batch'then
-- Uma requisição = uma transação. Validação/falha em qualquer caixa desfaz todo o lote.
batch_action:=p_payload->>'action';
if batch_action is null or batch_action not in('stock_unpack','stock_transfer','stock_writeoff')then raise exception 'Selecione uma ação em lote válida.';end if;
if length(trim(coalesce(p_payload->>'reason','')))not between 3 and 2000 then raise exception 'Informe o motivo da movimentação (de 3 a 2000 caracteres).';end if;
if coalesce(jsonb_typeof(p_payload->'items'),'null')<>'array'then raise exception 'Selecione de 1 a 100 caixas para a ação em lote.';end if;
n:=jsonb_array_length(p_payload->'items');
if n not between 1 and 100 then raise exception 'Selecione de 1 a 100 caixas para a ação em lote.';end if;
batch_box_ids:='[]';
for x in select value from jsonb_array_elements(p_payload->'items')loop
 if jsonb_typeof(x)<>'object' or coalesce(jsonb_typeof(x->'box_id'),'null')<>'string' or coalesce(jsonb_typeof(x->'updated_at'),'null')<>'string' or nullif(trim(x->>'updated_at'),'')is null then raise exception 'Atualize os itens e selecione as caixas novamente.';end if;
 begin existing_id:=(x->>'box_id')::uuid;event_time:=(x->>'updated_at')::timestamptz;exception when others then raise exception 'Identificação ou versão da caixa inválida. Atualize os itens.';end;
 if existing_id is null or event_time is null or not isfinite(event_time)then raise exception 'Identificação ou versão da caixa inválida. Atualize os itens.';end if;
 if batch_box_ids@>jsonb_build_array(existing_id)then raise exception 'Uma caixa não pode aparecer duas vezes no mesmo lote.';end if;
 batch_box_ids:=batch_box_ids||jsonb_build_array(existing_id);
end loop;
-- Ordem estável e versões verificadas antes de modificar a primeira caixa.
for x in select value from jsonb_array_elements(p_payload->'items')order by(value->>'box_id')::uuid loop
 select *into box from public.inventarydaily_table where id=(x->>'box_id')::uuid and kind='box'for update;
 if box.id is null or box.data->>'status'<>'sealed' or coalesce((box.data->>'sheets')::bigint,0)<1 then raise exception 'Todas as caixas do lote devem estar fechadas e com saldo disponível.';end if;
 if box.updated_at is distinct from (x->>'updated_at')::timestamptz then raise exception 'Uma caixa foi alterada desde a seleção. Atualize os itens e confira o lote novamente.';end if;
end loop;
batch_results:='[]';ids:='[]';batch_quantity:=0;batch_damaged:=0;
for x in select value from jsonb_array_elements(p_payload->'items')loop
 select *into box from public.inventarydaily_table where id=(x->>'box_id')::uuid and kind='box';
 v:=jsonb_build_object('source','box','box_id',box.id,'quantity',(box.data->>'sheets')::bigint,'damaged',(box.data->>'damaged')::bigint,'reason',trim(p_payload->>'reason'),'batch_request_id',p_request_id);
 if batch_action='stock_transfer'then v:=v||jsonb_build_object('to_warehouse',p_payload->>'to_warehouse');end if;
 out:=invd_private.command(batch_action,gen_random_uuid(),v);
 batch_results:=batch_results||jsonb_build_array(out);ids:=ids||jsonb_build_array(out->>'id');
 batch_quantity:=batch_quantity+(out->>'quantity')::bigint;batch_damaged:=batch_damaged+(out->>'damaged')::bigint;
end loop;
out:=jsonb_build_object('action',batch_action,'count',n,'ids',ids,'box_ids',batch_box_ids,'quantity',batch_quantity,'damaged',batch_damaged,'results',batch_results);
elsif p_action in('stock_repack','stock_writeoff','stock_transfer','stock_unpack')then
if length(trim(coalesce(p_payload->>'reason','')))not between 3 and 2000 then raise exception 'Informe o motivo da movimentação (de 3 a 2000 caracteres).';end if;
source_kind:=case when p_action='stock_repack'then'loose'when p_action='stock_unpack'then'box'else p_payload->>'source'end;
if source_kind is null or source_kind not in('box','loose')then raise exception 'Selecione caixa ou chapas avulsas.';end if;
box.id:=null;
if source_kind='box'then
 select *into box from public.inventarydaily_table where id=(p_payload->>'box_id')::uuid and kind='box'for update;
 if box.id is null or box.data->>'status'<>'sealed'then raise exception 'Selecione uma caixa fechada com saldo disponível.';end if;
 v:=invd_private.spec(box.data||jsonb_build_object('quantity',case when p_action='stock_unpack'then box.data->'sheets'else coalesce(p_payload->'quantity',box.data->'sheets')end,'damaged',case when p_action in('stock_transfer','stock_unpack')then box.data->'damaged'else coalesce(p_payload->'damaged','0'::jsonb)end),true);
 available_q:=(box.data->>'sheets')::bigint;available_d:=(box.data->>'damaged')::bigint;
else
 v:=invd_private.spec(p_payload,true);
 foreach cat in array array['type','color','thickness','warehouse']loop
  val:=case when cat='thickness'then v->>'thickness_mm'else v->>cat end;canonical:=invd_private.catalog_value(cat,val);
  if canonical is null then raise exception 'Cadastre antes a característica do vidro: %.',val;end if;
  v:=v||jsonb_build_object(case when cat='thickness'then'thickness_mm'else cat end,case when cat='thickness'then to_jsonb(canonical::numeric)else to_jsonb(canonical)end);
 end loop;
 balance:=invd_private.loose_balance(v);available_q:=(balance->>'quantity')::bigint;available_d:=(balance->>'damaged')::bigint;
end if;
move_q:=(v->>'quantity')::bigint;move_d:=(v->>'damaged')::bigint;from_loc:=v->>'warehouse';to_loc:=case when p_action='stock_unpack'then from_loc else null end;
if p_action='stock_transfer'then
 to_loc:=invd_private.catalog_value('warehouse',p_payload->>'to_warehouse');
 if to_loc is null then raise exception 'Selecione um local de destino cadastrado.';end if;
 if invd_private.catalog_key('warehouse',to_loc)=invd_private.catalog_key('warehouse',from_loc)then raise exception 'A origem e o destino devem ser locais diferentes.';end if;
 if source_kind='box'and(move_q<>available_q or move_d<>available_d)then raise exception 'A transferência de caixa deve incluir todo o seu saldo e avarias.';end if;
end if;
if exists(select 1 from public.inventarydaily_table where kind='inventory'and data->>'status'='active'and(invd_private.scope_has(data->'warehouses',from_loc)or(to_loc is not null and invd_private.scope_has(data->'warehouses',to_loc))))then raise exception 'Conclua o inventário em andamento na origem ou destino antes de movimentar o estoque.';end if;
if move_q>available_q or move_d>available_d or move_q-move_d>available_q-available_d then raise exception 'Saldo insuficiente. Disponível: % chapas, sendo % avariadas.',available_q,available_d;end if;
-- Metadados da entrada original ficam imutáveis mesmo após baixas e transferências.
if source_kind='box'then
 box.data:=box.data||jsonb_build_object('received_at',coalesce(box.data->'received_at',to_jsonb(box.created_at)),'received_warehouse',coalesce(box.data->'received_warehouse',box.data->'warehouse'),'received_sheets',coalesce(box.data->'received_sheets',box.data->'sheets'),'received_damaged',coalesce(box.data->'received_damaged',box.data->'damaged'));
 update public.inventarydaily_table set data=box.data||case when p_action='stock_transfer'then jsonb_build_object('warehouse',to_loc)when p_action='stock_unpack'then jsonb_build_object('status','opened','opened_on',(now()at time zone'America/Manaus')::date,'opened_at',clock_timestamp())else jsonb_build_object('sheets',available_q-move_q,'damaged',available_d-move_d,'status',case when available_q=move_q then'depleted'else'sealed'end)end,updated_at=clock_timestamp()where id=box.id;
end if;
new_box_id:=null;
if p_action='stock_repack'then
 val:=upper(trim(coalesce(p_payload->>'code','')));
 if val!~'^[A-Z0-9][A-Z0-9_-]{2,39}$'then raise exception 'Código: use de 3 a 40 letras, números, hífen ou sublinhado.';end if;
 if exists(select 1 from public.inventarydaily_table where(kind='box'and upper(data->>'code')=val)or(kind='log'and data->>'action'='box_delete'and upper(data->'result'->'previous'->'data'->>'code')=val))then raise exception 'Este código já foi utilizado. Escolha outro código para a caixa.';end if;
 new_box_id:=gen_random_uuid();event_time:=clock_timestamp();
 insert into public.inventarydaily_table(id,kind,data,created_by,created_by_name,created_at,updated_at)values(new_box_id,'box',(v-'quantity')||jsonb_build_object('code',val,'invoice','Sem NF identificada','source','repack','status','sealed','sheets',move_q,'damaged',move_d,'received_at',event_time,'received_warehouse',from_loc,'received_sheets',move_q,'received_damaged',move_d),actor.id,actor.full_name,event_time,event_time);
end if;
v:=v-'quantity'-'warehouse'-'notes';
v:=v||jsonb_build_object('action',case p_action when'stock_repack'then'repack'when'stock_transfer'then'transfer'when'stock_unpack'then'unpack'else'writeoff'end,'source',source_kind,'from_warehouse',from_loc,'to_warehouse',to_loc,'quantity',move_q,'damaged',move_d,'box_id',box.id,'created_box_id',new_box_id,'reason',trim(p_payload->>'reason'));
insert into public.inventarydaily_table(kind,data,created_by,created_by_name,created_at,updated_at)values('stock_move',v,actor.id,actor.full_name,clock_timestamp(),clock_timestamp())returning id into row_id;
if p_action='stock_unpack'then update public.inventarydaily_table set data=data||jsonb_build_object('opened_by_move',row_id)where id=box.id;end if;
out:=jsonb_build_object('id',row_id,'box_id',coalesce(new_box_id,box.id),'quantity',move_q,'damaged',move_d);
elsif p_action='reorder_rule_save'then

v:='{}';
foreach cat in array array['type','color']loop
 val:=invd_private.catalog_text(p_payload->>cat);
 if val is null or length(val)not between 1 and 120 then raise exception 'Informe o tipo e a cor do vidro.';end if;
 val:=invd_private.catalog_value(cat,val);
 if val is null then raise exception 'Cadastre o tipo e a cor antes de criar a regra.';end if;
 v:=v||jsonb_build_object(cat,val);
end loop;
foreach cat in array array['thickness_mm','width_mm','height_mm']loop
 begin qty:=(p_payload->>cat)::numeric;exception when others then raise exception 'Espessura ou dimensão inválida.';end;
 if qty is null or qty<=0 or qty<>round(qty,3)or qty>(case when cat='thickness_mm'then 100 else 20000 end) then raise exception 'Espessura ou dimensão fora do limite.';end if;
 v:=v||jsonb_build_object(cat,trim_scale(qty));
end loop;
foreach cat in array array['minimum_sheets','target_sheets']loop
 begin qty:=(p_payload->>cat)::numeric;exception when others then raise exception 'Mínimo e alvo devem ser quantidades inteiras de chapas.';end;
 if qty is null or qty<0 or qty>1000000 or qty<>trunc(qty)then raise exception 'Mínimo e alvo devem ser inteiros entre 0 e 1000000.';end if;
 v:=v||jsonb_build_object(cat,qty::bigint);
end loop;
if(v->>'target_sheets')::bigint<(v->>'minimum_sheets')::bigint then raise exception 'O estoque alvo não pode ser menor que o mínimo.';end if;
if p_payload?'enabled' and jsonb_typeof(p_payload->'enabled')<>'boolean' then raise exception 'Situação da regra inválida.';end if;
v:=v||jsonb_build_object('enabled',coalesce((p_payload->>'enabled')::boolean,true));
row_id:=null;
if nullif(p_payload->>'id','')is not null then
 select * into prev from public.inventarydaily_table where id=(p_payload->>'id')::uuid and kind='reorder_rule'for update;
 if prev.id is null then raise exception 'Regra não encontrada. Atualize os dados.';end if;
 row_id:=prev.id;
end if;
select id into existing_id from public.inventarydaily_table where kind='reorder_rule' and invd_private.catalog_key('type',data->>'type')=invd_private.catalog_key('type',v->>'type') and invd_private.catalog_key('color',data->>'color')=invd_private.catalog_key('color',v->>'color')and(data->>'thickness_mm')::numeric=(v->>'thickness_mm')::numeric and(data->>'width_mm')::numeric=(v->>'width_mm')::numeric and(data->>'height_mm')::numeric=(v->>'height_mm')::numeric;
if existing_id is not null and row_id is not null and existing_id<>row_id then raise exception 'Já existe uma regra para este vidro e estas dimensões. Edite a regra existente.';end if;
if row_id is null and existing_id is not null then row_id:=existing_id;select * into prev from public.inventarydaily_table where id=row_id;end if;
if row_id is null then
 insert into public.inventarydaily_table(kind,data,created_by,created_by_name)values('reorder_rule',v,actor.id,actor.full_name)returning id into row_id;
 out:=jsonb_build_object('id',row_id);
else
 update public.inventarydaily_table set data=v,updated_at=now()where id=row_id;
 out:=jsonb_build_object('id',row_id,'previous',to_jsonb(prev));
end if;
elsif p_action='reorder_rule_delete'then
if length(trim(coalesce(p_payload->>'reason','')))not between 3 and 2000 then raise exception 'Informe o motivo da exclusão (de 3 a 2000 caracteres).';end if;
if coalesce(jsonb_typeof(p_payload->'id'),'null')<>'string' or coalesce(jsonb_typeof(p_payload->'updated_at'),'null')<>'string' or nullif(trim(p_payload->>'updated_at'),'')is null then raise exception 'Atualize as regras e selecione novamente a regra que deseja excluir.';end if;
begin existing_id:=(p_payload->>'id')::uuid;event_time:=(p_payload->>'updated_at')::timestamptz;exception when others then raise exception 'Identificação ou versão da regra inválida. Atualize os dados.';end;
if existing_id is null or event_time is null or not isfinite(event_time)then raise exception 'Identificação ou versão da regra inválida. Atualize os dados.';end if;
select *into prev from public.inventarydaily_table where id=existing_id and kind='reorder_rule'for update;
if prev.id is null then raise exception 'Regra não encontrada. Atualize os dados antes de tentar novamente.';end if;
if prev.updated_at is distinct from event_time then raise exception 'Esta regra foi alterada desde a seleção. Atualize os dados e confira a regra antes de excluí-la.';end if;
delete from public.inventarydaily_table where id=prev.id and kind='reorder_rule';
out:=jsonb_build_object('id',prev.id,'deleted',true,'previous',to_jsonb(prev));
elsif p_action in('inventory_delete','box_delete') then
if length(trim(coalesce(p_payload->>'reason',''))) not between 3 and 2000 then raise exception 'Informe o motivo da exclusão (de 3 a 2000 caracteres).';end if;
select * into prev from public.inventarydaily_table where id=(p_payload->>'id')::uuid and kind=case when p_action='inventory_delete' then 'inventory' else 'box' end for update;
if prev.id is null then raise exception 'Registro não encontrado. Atualize os dados antes de tentar novamente.';end if;
if p_action='inventory_delete' then
session:=prev;sid:=session.id;
if exists(select 1 from public.inventarydaily_table i where i.kind='inventory' and i.work_date>session.work_date and invd_private.scopes_overlap(i.data->'warehouses',session.data->'warehouses'))then raise exception 'Existe um inventário posterior. Exclua primeiro o inventário mais recente para preservar a sequência do estoque.';end if;
if session.data->>'status'='closed'and exists(select 1 from public.inventarydaily_table m where m.kind='stock_move'and m.created_at>coalesce((session.data->>'closed_at')::timestamptz,session.updated_at)and(invd_private.scope_has(session.data->'warehouses',m.data->>'from_warehouse')or invd_private.scope_has(session.data->'warehouses',m.data->>'to_warehouse')))then raise exception 'Há movimentações de estoque posteriores nos locais desta contagem. Preserve este inventário para manter os saldos e a auditoria.';end if;
if session.data->>'status'='closed' then
for box in select * from public.inventarydaily_table b where b.kind='box' and coalesce(b.data->>'status','')<>'deleted' and (session.data->'expected') @> jsonb_build_array(b.id)loop
 val:=session.data->'before_states'->box.id::text->>'status';
 if val is null then
  -- Inventários do piloto anteriores à captura do estado: reconstituir pelo histórico preservado.
  select case when x.kind='scan' then 'sealed' when x.data->>'outcome'='missing' then 'missing' when x.data->>'outcome'='opened' then 'opened' else 'sealed' end into val
  from public.inventarydaily_table i join public.inventarydaily_table x on x.parent_id=i.id and x.kind in('scan','decision')
  where i.kind='inventory' and i.data->>'status'='closed' and i.work_date<session.work_date and x.data->>'box_id'=box.id::text order by i.work_date desc limit 1;
 end if;
 val:=coalesce(val,'sealed');
 v:=box.data||jsonb_build_object('status',val);
 if box.data->>'opened_inventory_id'=sid::text then v:=v-'opened_inventory_id'-'opened_on';end if;
 update public.inventarydaily_table set data=v,updated_at=now()where id=box.id;
end loop;
end if;
select coalesce(jsonb_agg(to_jsonb(t)order by t.created_at,t.id),'[]')into v from public.inventarydaily_table t where parent_id=sid and kind in('scan','loose','decision');
out:=jsonb_build_object('id',sid,'deleted',true,'deleted_kind','inventory','previous',to_jsonb(session),'children',v);
-- Logs sobrevivem à exclusão sem uma chave estrangeira bloqueando o registro removido.
update public.inventarydaily_table set parent_id=null,data=data||jsonb_build_object('deleted_parent_id',sid)where parent_id=sid and kind='log';
delete from public.inventarydaily_table where parent_id=sid and kind in('scan','loose','decision');
delete from public.inventarydaily_table where id=sid;
sid:=null;
else
if p_payload->'confirm_delete' is distinct from 'true'::jsonb or upper(trim(coalesce(p_payload->>'confirmation_text','')))<>'EXCLUIR'then raise exception 'Conclua as duas confirmações para excluir o item.';end if;
if coalesce(jsonb_typeof(p_payload->'reason'),'null')<>'string'or coalesce(jsonb_typeof(p_payload->'updated_at'),'null')<>'string'then raise exception 'Atualize o item e informe o motivo da exclusão.';end if;
begin event_time:=(p_payload->>'updated_at')::timestamptz;exception when others then raise exception 'Versão do item inválida. Atualize os dados.';end;
if event_time is null or not isfinite(event_time)or prev.updated_at is distinct from event_time then raise exception 'Este item foi alterado desde a seleção. Atualize os dados antes de excluí-lo.';end if;
if prev.data->>'status'='deleted'then raise exception 'Este item já foi excluído. Consulte o histórico.';end if;
if exists(select 1 from public.inventarydaily_table i where i.kind='inventory'and i.data->>'status'='active'and(i.data->'expected'@>jsonb_build_array(prev.id)or invd_private.scope_has(i.data->'warehouses',prev.data->>'warehouse')))then raise exception 'Conclua o inventário em andamento no local antes de excluir este item.';end if;
move_q:=case when prev.data->>'status'='sealed'then coalesce((prev.data->>'sheets')::bigint,0)else 0 end;
move_d:=case when move_q>0 then coalesce((prev.data->>'damaged')::bigint,0)else 0 end;row_id:=null;
if move_q>0 then
 out:=invd_private.command('stock_writeoff',gen_random_uuid(),jsonb_build_object('source','box','box_id',prev.id,'quantity',move_q,'damaged',move_d,'reason',trim(p_payload->>'reason'),'deletion_request_id',p_request_id));
 row_id:=(out->>'id')::uuid;
end if;
-- Mantém a identidade, as entradas originais e todos os vínculos históricos.
select *into box from public.inventarydaily_table where id=prev.id;
event_time:=clock_timestamp();
update public.inventarydaily_table set data=box.data||jsonb_build_object('status','deleted','deleted_at',event_time,'deleted_by',actor.id,'deleted_by_name',actor.full_name,'delete_reason',trim(p_payload->>'reason'),'deleted_previous_status',prev.data->>'status','deleted_quantity',move_q,'deleted_damaged',move_d,'deletion_writeoff_id',row_id),updated_at=event_time where id=prev.id;
out:=jsonb_build_object('id',prev.id,'deleted',true,'archived',true,'deleted_kind','box','previous',to_jsonb(prev),'removed_quantity',move_q,'removed_damaged',move_d,'writeoff_id',row_id);

end if;
elsif p_action='catalog_delete'then
if coalesce(jsonb_typeof(p_payload->'reason'),'null')<>'string'or length(trim(p_payload->>'reason'))not between 3 and 2000 then raise exception 'Informe o motivo da exclusão (de 3 a 2000 caracteres).';end if;
if coalesce(jsonb_typeof(p_payload->'id'),'null')<>'string'or coalesce(jsonb_typeof(p_payload->'updated_at'),'null')<>'string'or nullif(trim(p_payload->>'updated_at'),'')is null then raise exception 'Atualize os cadastros e selecione novamente a opção que deseja excluir.';end if;
begin existing_id:=(p_payload->>'id')::uuid;event_time:=(p_payload->>'updated_at')::timestamptz;exception when others then raise exception 'Identificação ou versão da opção inválida. Atualize os dados.';end;
if existing_id is null or event_time is null or not isfinite(event_time)then raise exception 'Identificação ou versão da opção inválida. Atualize os dados.';end if;
select *into prev from public.inventarydaily_table where id=existing_id and kind='catalog'for update;
if prev.id is null then raise exception 'Opção não encontrada. Atualize os cadastros antes de tentar novamente.';end if;
if prev.updated_at is distinct from event_time then raise exception 'Esta opção foi alterada desde a seleção. Atualize os cadastros antes de excluí-la.';end if;
cat:=prev.data->>'category';val:=invd_private.catalog_text(prev.data->>'value');
if cat is null or cat not in('type','color','thickness','warehouse')or val is null or val=''then raise exception 'Opção de cadastro inválida.';end if;
if invd_private.catalog_in_use(cat,val)then raise exception 'Não é possível excluir "%": esta opção está vinculada a itens, parâmetros ou conferências.',val;end if;
-- Remove rótulos equivalentes de cadastros antigos, sem reaparecer por duplicidade.
select coalesce(jsonb_agg(to_jsonb(c)order by c.created_at,c.id),'[]'),coalesce(jsonb_agg(c.id order by c.created_at,c.id),'[]')into v,ids from(select *from public.inventarydaily_table where kind='catalog'and data->>'category'=cat and invd_private.catalog_key(cat,data->>'value')=invd_private.catalog_key(cat,val)order by created_at,id for update)c;
update public.inventarydaily_table set parent_id=null,data=data||jsonb_build_object('deleted_parent_id',parent_id)where kind='log'and parent_id in(select value::uuid from jsonb_array_elements_text(ids));
delete from public.inventarydaily_table where kind='catalog'and id in(select value::uuid from jsonb_array_elements_text(ids));
out:=jsonb_build_object('id',prev.id,'deleted',true,'deleted_kind','catalog','category',cat,'value',val,'ids',ids,'previous',v);
elsif p_action='catalog_add' then
cat:=p_payload->>'category';val:=invd_private.catalog_text(p_payload->>'value');
if cat not in('type','color','thickness','warehouse') or cat is null or val is null or length(val) not between 1 and 120 then raise exception 'Categoria ou valor inválido.';end if;
if cat='thickness' then val:=replace(val,',','.');if val !~ '^[0-9]+([.][0-9]{1,3})?$' or val::numeric<=0 or val::numeric>100 then raise exception 'Espessura inválida.';end if;val:=trim(trailing '.' from trim(trailing '0' from to_char(val::numeric,'FM99990.000')));end if;
select id into row_id from public.inventarydaily_table where kind='catalog'and data->>'category'=cat and invd_private.catalog_key(cat,data->>'value')=invd_private.catalog_key(cat,val)order by created_at,id limit 1;
if row_id is null then insert into public.inventarydaily_table(kind,data,created_by,created_by_name) values('catalog',jsonb_build_object('category',cat,'value',val),actor.id,actor.full_name)returning id into row_id;end if;out:=jsonb_build_object('id',row_id);
elsif p_action='box_create' then

if coalesce(jsonb_typeof(p_payload->'items'),'null')<>'array' or coalesce(jsonb_array_length(p_payload->'items'),0) not between 1 and 500 then raise exception 'Envie de 1 a 500 caixas por importação.';end if;
-- O mutex mantém recebimento, escopo e encerramento consistentes na mesma transação.
select *into session from public.inventarydaily_table where kind='inventory'and data->>'status'='active'for update;
n:=0;for x in select * from jsonb_array_elements(p_payload->'items') loop n:=n+1;
v:=invd_private.spec(x);row_id:=gen_random_uuid();
-- Catálogos controlados, inclusive via importação.
foreach cat in array array['type','color','thickness','warehouse'] loop
 val:=case cat when 'thickness' then v->>'thickness_mm' else v->>cat end;
 canonical:=invd_private.catalog_value(cat,val);
 if canonical is null then raise exception 'Registro %: % "%" não encontrado no cadastro. Confira a aba Cadastros.',n,case cat when 'type'then'Tipo de vidro'when'color'then'Cor'when'thickness'then'Espessura (mm)'else'Galpão/local'end,val;end if;
 v:=v||jsonb_build_object(case when cat='thickness'then'thickness_mm'else cat end,case when cat='thickness'then to_jsonb(canonical::numeric)else to_jsonb(canonical)end);
end loop;
event_time:=clock_timestamp();v:=v||jsonb_build_object('code','CDE-'||upper(replace(row_id::text,'-','')),'source','receipt','received_at',event_time,'received_warehouse',v->>'warehouse','received_sheets',v->'sheets','received_damaged',v->'damaged');
insert into public.inventarydaily_table(id,kind,data,created_by,created_by_name,created_at,updated_at)values(row_id,'box',v,actor.id,actor.full_name,event_time,event_time);ids:=ids||to_jsonb(row_id);end loop;
out:=jsonb_build_object('ids',ids,'id',ids->>0);
if session.id is not null then
 select coalesce(jsonb_agg(b.id order by b.created_at,b.id),'[]'),coalesce(jsonb_object_agg(b.id::text,jsonb_build_object('status','sealed')),'{}'),coalesce(jsonb_agg(to_jsonb(b)order by b.created_at,b.id),'[]')into added_box_ids,added_box_states,added_box_snapshot
 from public.inventarydaily_table b where b.kind='box'and b.id in(select value::uuid from jsonb_array_elements_text(ids))and invd_private.scope_has(session.data->'warehouses',b.data->>'warehouse');
 if jsonb_array_length(added_box_ids)>0 then
  -- Em contagens legadas sem snapshot, reconstrói apenas a base anterior antes de anexar as entradas.
  v:=case when jsonb_typeof(session.data->'box_snapshot')='array'then session.data->'box_snapshot'else(select coalesce(jsonb_agg(to_jsonb(b)order by b.created_at,b.id),'[]')from public.inventarydaily_table b where b.kind='box'and session.data->'expected'@>jsonb_build_array(b.id))end;
  x:=case when jsonb_typeof(session.data->'before_states')='object'then session.data->'before_states'else(select coalesce(jsonb_object_agg(b.id::text,jsonb_build_object('status',b.data->>'status')),'{}')from public.inventarydaily_table b where b.kind='box'and session.data->'expected'@>jsonb_build_array(b.id))end;
  update public.inventarydaily_table set data=data||jsonb_build_object('expected',coalesce(data->'expected','[]')||added_box_ids,'before_states',x||added_box_states,'box_snapshot',v||added_box_snapshot,'received_during_count',coalesce(data->'received_during_count','[]')||added_box_ids),updated_at=clock_timestamp()where id=session.id;
  out:=out||jsonb_build_object('inventory_id',session.id,'added_to_inventory',added_box_ids);
 end if;
end if;
elsif p_action='inventory_start'then
begin d:=(p_payload->>'date')::date;exception when others then raise exception 'Data inválida.';end;
if d is null or d>(now()at time zone'America/Manaus')::date then raise exception 'Informe uma data válida, sem data futura.';end if;
if coalesce(jsonb_typeof(p_payload->'warehouses'),'null')<>'array'or jsonb_array_length(p_payload->'warehouses')not between 1 and 100 then raise exception 'Selecione ao menos um local para o inventário.';end if;
if exists(select 1 from jsonb_array_elements(p_payload->'warehouses')w where jsonb_typeof(w.value)<>'string')then raise exception 'Seleção de locais inválida.';end if;
v:='[]';for val in select value from jsonb_array_elements_text(p_payload->'warehouses')loop
 canonical:=invd_private.catalog_value('warehouse',val);if canonical is null then raise exception 'Local não cadastrado: %.',val;end if;
 if not invd_private.scope_has(v,canonical)then v:=v||jsonb_build_array(canonical);end if;
end loop;
if exists(select 1 from public.inventarydaily_table where kind='inventory'and data->>'status'='active')then raise exception 'Já existe um inventário em andamento. Conclua ou exclua a contagem ativa antes de iniciar outra.';end if;
if exists(select 1 from public.inventarydaily_table where kind='inventory'and work_date>=d and invd_private.scopes_overlap(data->'warehouses',v))then raise exception 'Já existe inventário nesta data ou em data posterior para um dos locais selecionados.';end if;
select coalesce(jsonb_agg(id order by created_at,id),'[]')into ids from public.inventarydaily_table where kind='box'and data->>'status'in('sealed','missing')and invd_private.scope_has(v,data->>'warehouse');
event_time:=clock_timestamp();
insert into public.inventarydaily_table(kind,work_date,data,created_by,created_by_name,created_at,updated_at)values('inventory',d,jsonb_build_object('status','active','started_at',event_time,'expected',ids,'warehouses',v,'before_states',(select coalesce(jsonb_object_agg(id::text,jsonb_build_object('status',data->>'status')),'{}')from public.inventarydaily_table where kind='box'and ids@>jsonb_build_array(id)),'box_snapshot',(select coalesce(jsonb_agg(to_jsonb(b)order by b.created_at,b.id),'[]')from public.inventarydaily_table b where b.kind='box'and ids@>jsonb_build_array(b.id))),actor.id,actor.full_name,event_time,event_time)returning id into row_id;out:=jsonb_build_object('id',row_id,'started_at',event_time);
elsif p_action in('inventory_scan','inventory_loose','inventory_loose_remove','inventory_decide','inventory_finish') then
if p_action='inventory_loose_remove' then select parent_id into sid from public.inventarydaily_table where id=(p_payload->>'id')::uuid and kind='loose';else sid:=(p_payload->>'inventory_id')::uuid;end if;
select * into session from public.inventarydaily_table where id=sid and kind='inventory' for update;
if session.id is null or session.data->>'status'<>'active' then raise exception 'Inventário não está em andamento.';end if;
if p_action='inventory_scan' then
select * into box from public.inventarydaily_table where kind='box' and (id::text=trim(p_payload->>'code') or data->>'code'=upper(trim(p_payload->>'code')));
if box.id is null or not(session.data->'expected' @> jsonb_build_array(box.id)) then raise exception 'Caixa não pertence às caixas lacradas previstas neste inventário.';end if;
if exists(select 1 from public.inventarydaily_table where parent_id=sid and kind='decision' and data->>'box_id'=box.id::text)then raise exception 'Esta caixa já recebeu uma decisão na conferência.';end if;
insert into public.inventarydaily_table(kind,parent_id,work_date,data,created_by,created_by_name)values('scan',sid,session.work_date,jsonb_build_object('box_id',box.id),actor.id,actor.full_name)on conflict do nothing returning id into row_id;
if row_id is null then select id into row_id from public.inventarydaily_table where parent_id=sid and kind='scan' and data->>'box_id'=box.id::text;end if;
out:=jsonb_build_object('id',row_id,'box_id',box.id);
elsif p_action='inventory_loose' then
v:=invd_private.spec(p_payload,true);
select invd_private.catalog_text(w.value)into canonical from jsonb_array_elements_text(session.data->'warehouses')w where invd_private.catalog_key('warehouse',w.value)=invd_private.catalog_key('warehouse',v->>'warehouse')limit 1;
if canonical is null then raise exception 'Galpão não incluído neste inventário.';end if;v:=v||jsonb_build_object('warehouse',canonical);
insert into public.inventarydaily_table(kind,parent_id,work_date,data,created_by,created_by_name)values('loose',sid,session.work_date,v,actor.id,actor.full_name)returning id into row_id;out:=jsonb_build_object('id',row_id);
elsif p_action='inventory_loose_remove' then
select * into prev from public.inventarydaily_table where id=(p_payload->>'id')::uuid;
delete from public.inventarydaily_table where id=prev.id;out:=jsonb_build_object('id',prev.id,'removed',true,'previous',prev.data);
elsif p_action='inventory_decide' then
select * into box from public.inventarydaily_table where id=(p_payload->>'box_id')::uuid and kind='box';
if box.id is null or not(session.data->'expected' @> jsonb_build_array(box.id)) then raise exception 'Caixa fora deste inventário.';end if;
if exists(select 1 from public.inventarydaily_table where kind='scan' and parent_id=sid and data->>'box_id'=box.id::text)then raise exception 'Caixa já escaneada como lacrada.';end if;
val:=p_payload->>'outcome';
if val is null or val not in('opened','sealed','missing') or (val in('sealed','missing') and length(trim(coalesce(p_payload->>'notes','')))<3)then raise exception 'Informe a decisão e a justificativa quando não houver leitura ou a caixa não for localizada.';end if;
v:=jsonb_build_object('box_id',box.id,'outcome',val,'notes',left(coalesce(p_payload->>'notes',''),2000));
insert into public.inventarydaily_table(kind,parent_id,work_date,data,created_by,created_by_name)values('decision',sid,session.work_date,v,actor.id,actor.full_name)
on conflict (parent_id,(data->>'box_id')) where kind='decision' do update set data=excluded.data,updated_at=now(),created_by=excluded.created_by,created_by_name=excluded.created_by_name returning id into row_id;out:=jsonb_build_object('id',row_id);
else
select coalesce(jsonb_agg(b.value::uuid order by b.ordinality),'[]')into pending_box_ids from jsonb_array_elements_text(session.data->'expected')with ordinality b(value,ordinality)where not exists(select 1 from public.inventarydaily_table x where x.parent_id=sid and x.kind in('scan','decision')and x.data->>'box_id'=b.value);
opening_box_ids:='[]';
if p_payload?'opened_box_ids'then
 if coalesce(jsonb_typeof(p_payload->'opened_box_ids'),'null')<>'array'then raise exception 'Confirme as caixas sem leitura em uma lista válida.';end if;
 for x in select value from jsonb_array_elements(p_payload->'opened_box_ids')loop
  if jsonb_typeof(x)<>'string'then raise exception 'Identificação de caixa inválida na confirmação de abertura.';end if;
  begin existing_id:=(x#>>'{}')::uuid;exception when others then raise exception 'Identificação de caixa inválida na confirmação de abertura.';end;
  if existing_id is null or opening_box_ids@>jsonb_build_array(existing_id)then raise exception 'Uma caixa não pode aparecer duas vezes na confirmação de abertura.';end if;
  opening_box_ids:=opening_box_ids||jsonb_build_array(existing_id);
 end loop;
 if not(opening_box_ids@>pending_box_ids and pending_box_ids@>opening_box_ids)then raise exception 'Confirme exatamente as caixas ainda sem leitura e sem decisão. Atualize a conferência antes de encerrar.';end if;
 -- Abertura encerra a caixa; o saldo avulso é exclusivamente a contagem física informada.
 for val in select value from jsonb_array_elements_text(opening_box_ids)loop
  perform invd_private.command('inventory_decide',gen_random_uuid(),jsonb_build_object('inventory_id',sid,'box_id',val,'outcome','opened','notes','Abertura confirmada no encerramento do inventário.','finish_request_id',p_request_id));
 end loop;
end if;
if exists(select 1 from jsonb_array_elements_text(session.data->'expected')b where not exists(select 1 from public.inventarydaily_table x where x.parent_id=sid and x.kind in('scan','decision') and x.data->>'box_id'=b.value))then raise exception 'Valide todas as caixas não escaneadas antes de encerrar.';end if;
if coalesce(jsonb_typeof(p_payload->'confirmed_warehouses'),'null')<>'array' or not((p_payload->'confirmed_warehouses') @> (session.data->'warehouses')) or not((session.data->'warehouses') @> (p_payload->'confirmed_warehouses'))then raise exception 'Confirme a contagem de todos os galpões, inclusive os avulsos.';end if;
v:=invd_private.summary(sid);
update public.inventarydaily_table b set data=b.data||jsonb_build_object('status',case when exists(select 1 from public.inventarydaily_table x where x.kind='decision' and x.parent_id=sid and x.data->>'box_id'=b.id::text and x.data->>'outcome'='missing')then 'missing' else 'sealed' end),updated_at=now() where b.kind='box' and session.data->'expected' @> jsonb_build_array(b.id);
update public.inventarydaily_table b set data=b.data||jsonb_build_object('status','opened','opened_on',session.work_date,'opened_inventory_id',sid),updated_at=now() where b.kind='box' and exists(select 1 from public.inventarydaily_table x where x.kind='decision' and x.parent_id=sid and x.data->>'box_id'=b.id::text and x.data->>'outcome'='opened');
event_time:=clock_timestamp();
begin started_time:=coalesce((session.data->>'started_at')::timestamptz,session.created_at);exception when others then started_time:=session.created_at;end;
if started_time is null or not isfinite(started_time)then started_time:=session.created_at;end if;
elapsed_seconds:=greatest(0,floor(extract(epoch from(event_time-started_time))))::bigint;
update public.inventarydaily_table set data=data||jsonb_build_object('status','closed','summary',v,'started_at',started_time,'closed_at',event_time,'duration_seconds',elapsed_seconds,'closed_by',actor.id,'closed_by_name',actor.full_name),updated_at=event_time where id=sid;
out:=jsonb_build_object('id',sid,'summary',v,'started_at',started_time,'closed_at',event_time,'duration_seconds',elapsed_seconds,'opened_box_ids',opening_box_ids);
end if;
else raise exception 'Operação desconhecida.';end if;
insert into public.inventarydaily_table(kind,parent_id,data,created_by,created_by_name)values('log',sid,jsonb_build_object('request_id',p_request_id,'action',p_action,'payload',p_payload,'result',out),actor.id,actor.full_name);
return out;
end$$;
create function public.invd_command(p_action text,p_request_id uuid,p_payload jsonb)returns jsonb language sql security invoker set search_path='' as $$select invd_private.command(p_action,p_request_id,p_payload)$$;
revoke all on all functions in schema invd_private from public,anon;
revoke all on function public.invd_context(),public.invd_list(integer,integer),public.invd_command(text,uuid,jsonb) from public,anon;
grant execute on function invd_private.context(),invd_private.list(integer,integer),invd_private.command(text,uuid,jsonb) to authenticated;
grant execute on function public.invd_context(),public.invd_list(integer,integer),public.invd_command(text,uuid,jsonb) to authenticated;
comment on table public.inventarydaily_table is 'Inventário diário de vidro: caixas, contagens, conferências e auditoria. Fotos externas por link; sem binários.';
notify pgrst,'reload schema';
commit;
