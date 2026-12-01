begin;
-- Apenas fixtures de QA. O rollback remove caixas, movimentos, conferência e auditoria.
do $$declare v uuid;u uuid;begin
 select id into v from public.profiles where full_name='Vitor Amaral';assert v is not null,'Perfil operacional do piloto ausente';
 perform set_config('qa.vitor',v::text,true);
 for u in select id from public.profiles where id<>v loop
  perform set_config('request.jwt.claim.sub',u::text,true);
  if not invd_private.allowed()then perform set_config('qa.denied',u::text,true);exit;end if;
 end loop;
 assert nullif(current_setting('qa.denied',true),'')is not null,'Perfil sem autorização necessário para QA';
end$$;
set local role authenticated;
do $$
declare a uuid;b uuid;c uuid;d uuid;e uuid;f uuid;inv uuid;r jsonb;p jsonb;items jsonb;spec jsonb;req uuid:=gen_random_uuid();before_moves bigint;bad jsonb;
begin
 perform set_config('request.jwt.claim.sub',current_setting('qa.vitor'),true);
 perform public.invd_command('catalog_add',gen_random_uuid(),'{"category":"warehouse","value":"QA-BATCH-A"}');
 perform public.invd_command('catalog_add',gen_random_uuid(),'{"category":"warehouse","value":"QA-BATCH-B"}');
 perform public.invd_command('catalog_add',gen_random_uuid(),'{"category":"warehouse","value":"QA-BATCH-C"}');
 spec:='{"invoice":"QA-BATCH-ROLLBACK","type":"Comum","color":"Incolor","thickness_mm":6,"width_mm":2000,"height_mm":1000,"sheets":8,"damaged":2,"warehouse":"QA-BATCH-A"}';
 r:=public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec,spec||'{"warehouse":"QA-BATCH-B","sheets":5,"damaged":1}')));
 a:=(r->'ids'->>0)::uuid;b:=(r->'ids'->>1)::uuid;
 select jsonb_agg(jsonb_build_object('box_id',id,'updated_at',updated_at)order by id)into items from public.inventarydaily_table where id in(a,b);
 p:=jsonb_build_object('action','stock_unpack','items',items,'reason','QA abertura integral em lote','quantity',1,'damaged',0);
 -- Formato, limite, duplicidade e versões são exigidos antes de qualquer alteração.
 foreach bad in array array[
  p||'{"items":[]}',p||'{"items":null}',p||'{"action":"box_delete"}',p||'{"reason":"x"}',
  p||jsonb_build_object('items',jsonb_build_array(items->0,items->0)),
  p||jsonb_build_object('items',jsonb_build_array((items->0)-'updated_at')),
  p||jsonb_build_object('items',jsonb_build_array((items->0)||'{"updated_at":"not-a-date"}')),
  p||jsonb_build_object('items',jsonb_build_array((items->0)||'{"updated_at":"-infinity"}')),
  p||jsonb_build_object('items',jsonb_build_array((items->0)||jsonb_build_object('updated_at','2000-01-01T00:00:00Z'))),
  p||jsonb_build_object('items',(select jsonb_agg(items->0)from generate_series(1,101)))
 ]loop
  begin perform public.invd_command('stock_batch',gen_random_uuid(),bad);raise exception 'QAFAIL: lote inválido aceito';
  exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 end loop;
 assert not exists(select 1 from public.inventarydaily_table where id in(a,b)and data->>'status'<>'sealed'),'Lote inválido alterou caixa';
 perform set_config('request.jwt.claim.sub',current_setting('qa.denied'),true);
 begin perform public.invd_command('stock_batch',gen_random_uuid(),p);raise exception 'QAFAIL: perfil sem acesso executou lote';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',current_setting('qa.vitor'),true);
 r:=public.invd_command('stock_batch',req,p);
 assert(r->>'count')::integer=2 and(r->>'quantity')::integer=13 and(r->>'damaged')::integer=3,'Lote não usou os saldos integrais do servidor';
 assert jsonb_array_length(r->'ids')=2 and jsonb_array_length(r->'box_ids')=2 and jsonb_array_length(r->'results')=2,'Resultado do lote incompleto';
 assert public.invd_command('stock_batch',req,p)=r,'Reenvio repetiu o lote';
 assert(select count(*)from public.inventarydaily_table where kind='stock_move'and data->>'action'='unpack'and data->>'box_id'in(a::text,b::text))=2,'Lote duplicou movimentos';
 assert(select count(*)from public.inventarydaily_table where id in(a,b)and data->>'status'='opened')=2,'Abertura não arquivou as duas caixas';
 perform set_config('qa.batch_request',req::text,true);
 perform set_config('qa.batch_box_a',a::text,true);perform set_config('qa.batch_box_b',b::text,true);
 -- Segunda caixa provoca falha após a primeira transferência: nada pode persistir.
 r:=public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec||'{"sheets":4,"damaged":1}',spec||'{"warehouse":"QA-BATCH-B","sheets":6,"damaged":2}')));
 c:=(r->'ids'->>0)::uuid;d:=(r->'ids'->>1)::uuid;
 select jsonb_agg(jsonb_build_object('box_id',id,'updated_at',updated_at)order by case when id=c then 0 else 1 end)into items from public.inventarydaily_table where id in(c,d);
 p:=jsonb_build_object('action','stock_transfer','items',items,'reason','QA rollback integral','to_warehouse','QA-BATCH-B');
 select count(*)into before_moves from public.inventarydaily_table where kind='stock_move';
 begin perform public.invd_command('stock_batch',gen_random_uuid(),p);raise exception 'QAFAIL: origem igual ao destino aceita';
 exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 assert(select data->>'warehouse'from public.inventarydaily_table where id=c)='QA-BATCH-A','Falha no segundo item não desfez o primeiro';
 assert(select count(*)from public.inventarydaily_table where kind='stock_move')=before_moves,'Falha deixou movimentos parciais';
 assert(select updated_at=(items->0->>'updated_at')::timestamptz from public.inventarydaily_table where id=c),'Falha alterou a versão da caixa';
 -- Destino válido: transferência conserva quantidades e código.
 p:=p||'{"to_warehouse":"QA-BATCH-C"}';r:=public.invd_command('stock_batch',gen_random_uuid(),p);
 assert(r->>'count')::integer=2 and(r->>'quantity')::integer=10 and(r->>'damaged')::integer=3,'Totais da transferência incorretos';
 assert(select count(*)from public.inventarydaily_table where id in(c,d)and data->>'warehouse'='QA-BATCH-C'and data->>'status'='sealed')=2,'Transferência não conservou as caixas';
 -- Mesma versão antiga não pode ser reutilizada em uma nova requisição.
 begin perform public.invd_command('stock_batch',gen_random_uuid(),p||'{"action":"stock_writeoff"}');raise exception 'QAFAIL: aceitou versão anterior';
 exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 select jsonb_agg(jsonb_build_object('box_id',id,'updated_at',updated_at)order by id)into items from public.inventarydaily_table where id in(c,d);
 r:=public.invd_command('stock_batch',gen_random_uuid(),jsonb_build_object('action','stock_writeoff','items',items,'reason','QA baixa integral do lote'));
 assert(r->>'quantity')::integer=10 and(r->>'damaged')::integer=3,'Baixa não incluiu todo o saldo e avarias';
 assert(select count(*)from public.inventarydaily_table where id in(c,d)and data->>'status'='depleted'and(data->>'sheets')::integer=0 and(data->>'damaged')::integer=0)=2,'Baixa integral deixou saldo';
 -- Origem em inventário ativo bloqueia o lote inteiro, inclusive locais livres.
 r:=public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec||'{"warehouse":"QA-BATCH-C","sheets":3,"damaged":0}',spec||'{"sheets":4,"damaged":0}')));
 e:=(r->'ids'->>0)::uuid;f:=(r->'ids'->>1)::uuid;
 select jsonb_agg(jsonb_build_object('box_id',id,'updated_at',updated_at)order by case when id=e then 0 else 1 end)into items from public.inventarydaily_table where id in(e,f);
 r:=public.invd_command('inventory_start',gen_random_uuid(),jsonb_build_object('date',(now()at time zone'America/Manaus')::date,'warehouses',jsonb_build_array('QA-BATCH-A')));inv:=(r->>'id')::uuid;
 p:=jsonb_build_object('action','stock_unpack','items',items,'reason','QA origem em contagem');
 select count(*)into before_moves from public.inventarydaily_table where kind='stock_move';
 begin perform public.invd_command('stock_batch',gen_random_uuid(),p);raise exception 'QAFAIL: lote durante inventário ativo';
 exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 assert(select count(*)from public.inventarydaily_table where kind='stock_move')=before_moves,'Origem ativa deixou lote parcial';
 assert(select count(*)from public.inventarydaily_table where id in(e,f)and data->>'status'='sealed')=2,'Origem ativa alterou caixa livre';
 -- Destino em contagem também bloqueia caixas de origem livre.
 p:=jsonb_build_object('action','stock_transfer','items',jsonb_build_array(items->0),'reason','QA destino em contagem','to_warehouse','QA-BATCH-A');
 begin perform public.invd_command('stock_batch',gen_random_uuid(),p);raise exception 'QAFAIL: destino ativo aceito';
 exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
end$$;
reset role;
do $$declare p jsonb:='{"type":"Comum","color":"Incolor","thickness_mm":6,"width_mm":2000,"height_mm":1000,"warehouse":"QA-BATCH-A"}';b jsonb;begin
 b:=invd_private.loose_balance(p);assert(b->>'quantity')::integer=8 and(b->>'damaged')::integer=2,'Abertura em lote perdeu/duplicou avulsas A';
 b:=invd_private.loose_balance(p||'{"warehouse":"QA-BATCH-B"}');assert(b->>'quantity')::integer=5 and(b->>'damaged')::integer=1,'Abertura em lote perdeu/duplicou avulsas B';
 assert(select count(*)from public.inventarydaily_table where kind='log'and data->>'request_id'=current_setting('qa.batch_request')and data->>'action'='stock_batch')=1,'Auditoria do lote duplicada/ausente';
 assert(select count(*)from public.inventarydaily_table where kind='log'and data->'payload'->>'batch_request_id'=current_setting('qa.batch_request')and data->>'action'='stock_unpack'and created_by::text=current_setting('qa.vitor'))=2,'Auditoria individual não vinculou lote/autor';
end$$;
select 'PASS: lote atômico de 1..100 caixas, operador/autorização, versões, duplicidade, abertura neutra, transferência, baixa integral, rollback de falhas, bloqueios por local e autoria/auditoria/idempotência. Rollback.' as resultado;
rollback;
