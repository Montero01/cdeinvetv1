begin;
-- Somente fixtures em locais exclusivos. Nenhum dado real fica alterado após o rollback.
do $$declare v uuid;suffix text:=substr(replace(gen_random_uuid()::text,'-',''),1,12);begin
 select id into v from public.profiles where full_name='Vitor Amaral';assert v is not null,'Perfil operacional do piloto ausente';
 perform set_config('qa.daily_vitor',v::text,true);
 perform set_config('qa.daily_a','QA DIARIO A '||suffix,true);perform set_config('qa.daily_b','QA DIARIO B '||suffix,true);perform set_config('qa.daily_c','QA DIARIO C '||suffix,true);
end$$;
set local role authenticated;
do $$
declare inv uuid;second_inv uuid;r jsonb;p jsonb;spec jsonb;items jsonb;req uuid:=gen_random_uuid();close_req uuid:=gen_random_uuid();ids jsonb;a text:=current_setting('qa.daily_a');b text:=current_setting('qa.daily_b');c text:=current_setting('qa.daily_c');i integer;version timestamptz;
begin
 perform set_config('request.jwt.claim.sub',current_setting('qa.daily_vitor'),true);
 foreach p in array array[jsonb_build_object('category','warehouse','value',a),jsonb_build_object('category','warehouse','value',b),jsonb_build_object('category','warehouse','value',c)]loop
  perform public.invd_command('catalog_add',gen_random_uuid(),p);
 end loop;
 -- Primeiro inicia; depois recebe, etiqueta e registra as caixas no local contado.
 r:=public.invd_command('inventory_start',gen_random_uuid(),jsonb_build_object('date',(now()at time zone'America/Manaus')::date-1,'warehouses',jsonb_build_array(lower(a)),'started_at','2099-01-01T00:00:00Z'));inv:=(r->>'id')::uuid;
 assert (r->>'started_at')::timestamptz=(select created_at from public.inventarydaily_table where id=inv),'Início não usa relógio do servidor';
 assert not(select data?'deadline' from public.inventarydaily_table where id=inv),'Criou prazo de contagem';
 spec:=jsonb_build_object('invoice','QA-DIARIO-ROLLBACK','type','Comum','color','Incolor','thickness_mm',6,'width_mm',2000,'height_mm',1000,'sheets',10,'damaged',0,'warehouse',lower(replace(a,' ','  ')));
 select jsonb_agg(spec)into items from generate_series(1,10);
 p:=jsonb_build_object('items',items||jsonb_build_array(spec||jsonb_build_object('warehouse',b,'sheets',7)));
 r:=public.invd_command('box_create',req,p);ids:=r->'ids';
 assert jsonb_array_length(ids)=11 and jsonb_array_length(r->'added_to_inventory')=10,'Lote misto não separou os locais';
 assert (r->>'inventory_id')::uuid=inv,'Recebimento não vinculou a contagem ativa';
 assert public.invd_command('box_create',req,p)=r,'Reenvio do recebimento não foi idempotente';
 assert (select jsonb_array_length(data->'expected')from public.inventarydaily_table where id=inv)=10,'Entradas não anexadas ou duplicadas';
 assert (select jsonb_array_length(data->'box_snapshot')from public.inventarydaily_table where id=inv)=10,'Snapshot não anexado atomicamente';
 assert (select jsonb_array_length(data->'received_during_count')from public.inventarydaily_table where id=inv)=10,'Sem relação de entradas durante a contagem';
 assert (select count(*)from public.inventarydaily_table where kind='box'and id in(select value::uuid from jsonb_array_elements_text(ids))and data->>'warehouse'=a)=10,'Alias do galpão não foi normalizado';
 assert (select data->'before_states'->(ids->>0)->>'status'from public.inventarydaily_table where id=inv)='sealed','Estado anterior da nova caixa não registrado';
 assert not(select data->'expected'@>jsonb_build_array(ids->>10)from public.inventarydaily_table where id=inv),'Exigiu bipagem em outro galpão';
 -- Uma importação inválida não pode deixar caixas ou snapshots parcialmente anexados.
 begin
  perform public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec||'{"invoice":"QA-DIARIO-PARCIAL"}',spec||'{"type":"QA TIPO INEXISTENTE"}')));
  raise exception 'QAFAIL: lote inválido foi aceito';
 exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 assert not exists(select 1 from public.inventarydaily_table where kind='box'and data->>'invoice'='QA-DIARIO-PARCIAL'),'Entrada parcial após falha';
 assert (select jsonb_array_length(data->'expected')from public.inventarydaily_table where id=inv)=10,'Falha anexou expected parcial';
 for i in 0..9 loop perform public.invd_command('inventory_scan',gen_random_uuid(),jsonb_build_object('inventory_id',inv,'code',ids->>i));end loop;
 p:=jsonb_build_object('inventory_id',inv,'confirmed_warehouses',jsonb_build_array(a));
 r:=public.invd_command('inventory_finish',close_req,p);
 assert (r->'summary'->>'total_sheets')::integer=100 and(r->'summary'->>'sealed_boxes')::integer=10,'Base de dez caixas não totalizou cem chapas';
 assert (r->>'duration_seconds')::bigint>=0 and(r->>'closed_at')::timestamptz>=(r->>'started_at')::timestamptz,'Duração é regressiva/inválida';
 assert public.invd_command('inventory_finish',close_req,p)=r,'Reenvio mudou duração ou reencerrou';
 perform set_config('qa.daily_first',inv::text,true);
 -- Segundo dia: nove caixas fechadas e cinco avulsas na mesma medida.
 r:=public.invd_command('inventory_start',gen_random_uuid(),jsonb_build_object('date',(now()at time zone'America/Manaus')::date,'warehouses',jsonb_build_array(a)));second_inv:=(r->>'id')::uuid;
 for i in 0..8 loop perform public.invd_command('inventory_scan',gen_random_uuid(),jsonb_build_object('inventory_id',second_inv,'code',ids->>i));end loop;
 perform public.invd_command('inventory_loose',gen_random_uuid(),spec||jsonb_build_object('warehouse',a,'inventory_id',second_inv,'quantity',5,'damaged',0));
 perform set_config('qa.daily_second',second_inv::text,true);perform set_config('qa.daily_open_box',ids->>9,true);perform set_config('qa.daily_scanned_box',ids->>0,true);
end$$;
reset role;
-- Simula apenas no fixture uma conferência iniciada há 95 segundos, sem esperar fisicamente.
update public.inventarydaily_table set created_at=clock_timestamp()-interval '95 seconds',data=data||jsonb_build_object('started_at',clock_timestamp()-interval '95 seconds')where id=current_setting('qa.daily_second')::uuid;
set local role authenticated;
do $$
declare inv uuid:=current_setting('qa.daily_second')::uuid;pending uuid:=current_setting('qa.daily_open_box')::uuid;scanned uuid:=current_setting('qa.daily_scanned_box')::uuid;a text:=current_setting('qa.daily_a');b text:=current_setting('qa.daily_b');c text:=current_setting('qa.daily_c');r jsonb;p jsonb;bad jsonb;req uuid:=gen_random_uuid();spec jsonb;ids jsonb;i uuid;
begin
 perform set_config('request.jwt.claim.sub',current_setting('qa.daily_vitor'),true);
 p:=jsonb_build_object('inventory_id',inv,'confirmed_warehouses',jsonb_build_array(a),'opened_box_ids',jsonb_build_array(pending));
 foreach bad in array array[
  p-'opened_box_ids',p||'{"opened_box_ids":null}',p||'{"opened_box_ids":[]}',p||'{"opened_box_ids":["invalid-uuid"]}',p||'{"opened_box_ids":[null]}',
  p||jsonb_build_object('opened_box_ids',jsonb_build_array(scanned)),p||jsonb_build_object('opened_box_ids',jsonb_build_array(pending,pending)),
  p||jsonb_build_object('opened_box_ids',jsonb_build_array(pending,gen_random_uuid())),p||'{"confirmed_warehouses":[]}'
 ]loop
  begin perform public.invd_command('inventory_finish',gen_random_uuid(),bad);raise exception 'QAFAIL: confirmação incompleta/indevida aceita';
  exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 end loop;
 assert not exists(select 1 from public.inventarydaily_table where parent_id=inv and kind='decision'),'Falha deixou aberturas parciais';
 assert (select data->>'status'from public.inventarydaily_table where id=pending)='sealed','Falha alterou a caixa';
 r:=public.invd_command('inventory_finish',req,p);
 assert (r->'summary'->>'sealed_boxes')::integer=9 and(r->'summary'->>'sealed_sheets')::integer=90 and(r->'summary'->>'loose_sheets')::integer=5 and(r->'summary'->>'total_sheets')::integer=95,'Exemplo 100 -> 95 não preservou a contagem física';
 assert (r->>'duration_seconds')::integer between 94 and 300,'Duração não usa tempo decorrido do servidor';
 assert (select(data->>'duration_seconds')::bigint from public.inventarydaily_table where id=inv)=(r->>'duration_seconds')::bigint,'Duração não foi armazenada';
 assert (select data->>'status'from public.inventarydaily_table where id=pending)='opened','Décima caixa não foi encerrada';
 assert (select data->'summary'->>'total_sheets'from public.inventarydaily_table where id=current_setting('qa.daily_first')::uuid)='100','Base anterior foi reescrita';
 assert public.invd_command('inventory_finish',req,p)=r,'Replay duplicou abertura/avulsas';
 perform set_config('qa.daily_finish_request',req::text,true);
 -- Exceções individuais continuam disponíveis: fechada manual, não localizada e abertura coletiva.
 r:=public.invd_command('inventory_start',gen_random_uuid(),jsonb_build_object('date',(now()at time zone'America/Manaus')::date,'warehouses',jsonb_build_array(c)));inv:=(r->>'id')::uuid;
 spec:=jsonb_build_object('invoice','QA-DIARIO-ROLLBACK','type','Comum','color','Incolor','thickness_mm',6,'width_mm',2000,'height_mm',1000,'sheets',10,'damaged',0,'warehouse',c);
 r:=public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec,spec,spec,spec||jsonb_build_object('warehouse',b))));ids:=r->'ids';
 assert jsonb_array_length(r->'added_to_inventory')=3,'Lote de novo local não atualizou a contagem';
 begin perform public.invd_command('stock_writeoff',gen_random_uuid(),jsonb_build_object('source','box','box_id',ids->>0,'quantity',1,'damaged',0,'reason','QA movimento durante conferência'));raise exception 'QAFAIL: liberou movimento durante contagem';
 exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 perform public.invd_command('inventory_decide',gen_random_uuid(),jsonb_build_object('inventory_id',inv,'box_id',ids->>0,'outcome','sealed','notes','QA conferência manual'));
 perform public.invd_command('inventory_decide',gen_random_uuid(),jsonb_build_object('inventory_id',inv,'box_id',ids->>1,'outcome','missing','notes','QA não localizada'));
 perform public.invd_command('inventory_loose',gen_random_uuid(),spec||jsonb_build_object('inventory_id',inv,'quantity',4,'damaged',0));
 r:=public.invd_command('inventory_finish',gen_random_uuid(),jsonb_build_object('inventory_id',inv,'confirmed_warehouses',jsonb_build_array(c),'opened_box_ids',jsonb_build_array(ids->>2)));
 assert(r->'summary'->>'total_sheets')::integer=14 and(r->'summary'->>'sealed_boxes')::integer=1 and(r->'summary'->>'missing_boxes')::integer=1 and(r->'summary'->>'opened_boxes')::integer=1,'Confirmação coletiva ignorou exceções';
 assert(select data->>'status'from public.inventarydaily_table where id=(ids->>1)::uuid)='missing','Ocorrência não preservada';
end$$;
reset role;
do $$declare p jsonb;balance jsonb;begin
 p:=jsonb_build_object('type','Comum','color','Incolor','thickness_mm',6,'width_mm',2000,'height_mm',1000,'warehouse',current_setting('qa.daily_a'));
 balance:=invd_private.loose_balance(p);
 assert(balance->>'quantity')::integer=5 and(balance->>'damaged')::integer=0,'Crédito nominal duplicou as avulsas contadas';
 assert 100-(select(data->'summary'->>'total_sheets')::integer from public.inventarydaily_table where id=current_setting('qa.daily_second')::uuid)=5,'Variação do exemplo não resultou em cinco chapas';
 assert(select count(*)from public.inventarydaily_table where kind='log'and data->>'request_id'=current_setting('qa.daily_finish_request')and data->>'action'='inventory_finish')=1,'Encerramento duplicou auditoria';
 assert(select count(*)from public.inventarydaily_table where kind='log'and data->>'action'='inventory_decide'and data->'payload'->>'finish_request_id'=current_setting('qa.daily_finish_request')and created_by=current_setting('qa.daily_vitor')::uuid)=1,'Abertura coletiva sem auditoria individual/autoria';
end$$;
select 'PASS: recebimento em qualquer local durante contagem, escopo/snapshot/estados atômicos, confirmação coletiva com exceções, exemplo 100 -> 95, avulsas sem duplicidade, duração sem prazo, auditoria e reenvio seguro. Rollback.' as resultado;
rollback;
