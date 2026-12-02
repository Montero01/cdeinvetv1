begin;
-- Somente fixtures isoladas; o rollback mantém todos os dados operacionais intactos.
do $$declare m uuid;v uuid;suffix text:=substr(replace(gen_random_uuid()::text,'-',''),1,12);a uuid:=gen_random_uuid();b uuid:=gen_random_uuid();h uuid:=gen_random_uuid();w uuid:=gen_random_uuid();begin
 select id into m from public.profiles where is_master is true order by created_at limit 1;select id into v from public.profiles where full_name='Vitor Amaral';assert m is not null and v is not null,'Perfis do piloto ausentes';
 perform set_config('qa.manage_m',m::text,true);perform set_config('qa.manage_v',v::text,true);perform set_config('qa.manage_prefix','QA-MANAGE-'||suffix,true);
 perform set_config('qa.manage_alias',a::text,true);perform set_config('qa.manage_hist',h::text,true);perform set_config('qa.manage_histloc',w::text,true);
 insert into public.inventarydaily_table(id,kind,data)values(a,'catalog',jsonb_build_object('category','type','value','QA Opção Única '||suffix)),(b,'catalog',jsonb_build_object('category','type','value','  qa  opção'||chr(160)||'única  '||suffix||' ')),(h,'catalog',jsonb_build_object('category','type','value','QA-HIST-'||suffix)),(w,'catalog',jsonb_build_object('category','warehouse','value','QA-HIST-LOCAL-'||suffix));
 insert into public.inventarydaily_table(kind,work_date,data)values('inventory',(now()at time zone'America/Manaus')::date-10,jsonb_build_object('status','closed','expected','[]'::jsonb,'box_snapshot','[]'::jsonb,'warehouses',jsonb_build_array('QA-HIST-LOCAL-'||suffix),'summary',jsonb_build_object('groups',jsonb_build_array(jsonb_build_object('type','QA-HIST-'||suffix,'color','Incolor','thickness_mm',6,'width_mm',2000,'height_mm',1000,'warehouse','QA-HIST-LOCAL-'||suffix,'sheets',2,'damaged',0)))));
end$$;
set local role authenticated;
do $$
declare a uuid;b uuid;c uuid;opened uuid;packed uuid;depleted uuid;histbox uuid;inv uuid;active_inv uuid;catid uuid;typeid uuid;colorid uuid;thickid uuid;locid uuid;req uuid;r jsonb;p jsonb;old jsonb;spec jsonb;version timestamptz;before_moves bigint;prefix text:=current_setting('qa.manage_prefix');cat text;target uuid;day date:=(now()at time zone'America/Manaus')::date;
begin
 perform set_config('request.jwt.claim.sub',current_setting('qa.manage_m'),true);
 for cat in select unnest(array['A','B','OPEN','AUDIT','ACTIVE'])loop perform public.invd_command('catalog_add',gen_random_uuid(),jsonb_build_object('category','warehouse','value',prefix||'-'||cat));end loop;
 -- Duas grafias equivalentes somem juntas; a auditoria não impede remover opção sem uso.
 catid:=current_setting('qa.manage_alias')::uuid;select updated_at into version from public.inventarydaily_table where id=catid;
 p:=jsonb_build_object('id',catid,'updated_at',version,'reason','QA opção sem uso');
 perform set_config('request.jwt.claim.sub',current_setting('qa.manage_v'),true);
 begin perform public.invd_command('catalog_delete',gen_random_uuid(),p);raise exception 'QAFAIL: operador excluiu cadastro';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',current_setting('qa.manage_m'),true);req:=gen_random_uuid();r:=public.invd_command('catalog_delete',req,p);
 assert jsonb_array_length(r->'ids')=2 and jsonb_array_length(r->'previous')=2,'Não removeu equivalentes/snapshots';assert public.invd_command('catalog_delete',req,p)=r,'Reenvio de catálogo não idempotente';assert not exists(select 1 from public.inventarydaily_table where kind='catalog'and id in(select value::uuid from jsonb_array_elements_text(r->'ids'))),'Catálogo excluído ainda existe';
 -- Parâmetros históricos também protegem a referência, mesmo sem uma caixa atual.
 for target in select unnest(array[current_setting('qa.manage_hist')::uuid,current_setting('qa.manage_histloc')::uuid])loop
  select updated_at into version from public.inventarydaily_table where id=target;
  begin perform public.invd_command('catalog_delete',gen_random_uuid(),jsonb_build_object('id',target,'updated_at',version,'reason','QA vínculo histórico'));raise exception 'QAFAIL: removeu opção do histórico';exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 end loop;
 r:=public.invd_command('catalog_add',gen_random_uuid(),jsonb_build_object('category','type','value',prefix||'-TIPO'));typeid:=(r->>'id')::uuid;
 r:=public.invd_command('catalog_add',gen_random_uuid(),jsonb_build_object('category','color','value',prefix||'-COR'));colorid:=(r->>'id')::uuid;
 r:=public.invd_command('catalog_add',gen_random_uuid(),'{"category":"thickness","value":"99.731"}');thickid:=(r->>'id')::uuid;
 select id into locid from public.inventarydaily_table where kind='catalog'and data->>'category'='warehouse'and data->>'value'=prefix||'-A';
 spec:=jsonb_build_object('invoice','QA-MANAGE-ROLLBACK','type',prefix||'-TIPO','color',prefix||'-COR','thickness_mm',99.731,'width_mm',2000,'height_mm',1000,'sheets',20,'damaged',2,'warehouse',prefix||'-A');
 r:=public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec)));a:=(r->'ids'->>0)::uuid;
 for target in select unnest(array[typeid,colorid,thickid,locid])loop
  select updated_at into version from public.inventarydaily_table where id=target;
  begin perform public.invd_command('catalog_delete',gen_random_uuid(),jsonb_build_object('id',target,'updated_at',version,'reason','QA opção usada'));raise exception 'QAFAIL: removeu filtro aplicado';exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 end loop;
 perform public.invd_command('stock_transfer',gen_random_uuid(),jsonb_build_object('source','box','box_id',a,'to_warehouse',prefix||'-B','reason','QA transferência anterior'));
 perform public.invd_command('stock_writeoff',gen_random_uuid(),jsonb_build_object('source','box','box_id',a,'quantity',5,'damaged',1,'reason','QA baixa parcial anterior'));
 select updated_at into version from public.inventarydaily_table where id=a;
 p:=jsonb_build_object('id',a,'updated_at',version,'reason','QA excluir saldo restante','confirm_delete',true,'confirmation_text','EXCLUIR');
 perform set_config('request.jwt.claim.sub',current_setting('qa.manage_v'),true);begin perform public.invd_command('box_delete',gen_random_uuid(),p);raise exception 'QAFAIL: operador excluiu item';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',current_setting('qa.manage_m'),true);
 for old in select unnest(array[p-'confirm_delete',p-'confirmation_text',p||'{"confirm_delete":false}',p||'{"confirmation_text":"ERRO"}',p||'{"reason":"x"}',p-'updated_at',p||jsonb_build_object('updated_at',version-interval '1 second')])loop
  begin perform public.invd_command('box_delete',gen_random_uuid(),old);raise exception 'QAFAIL: exclusão sem confirmação/versão aceita';exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 end loop;
 req:=gen_random_uuid();select count(*)into before_moves from public.inventarydaily_table where kind='stock_move';r:=public.invd_command('box_delete',req,p);
 assert(r->>'removed_quantity')::int=15 and(r->>'removed_damaged')::int=1,'Retirou outra quantidade além do restante';assert(r->>'archived')::boolean,'Sem encerramento lógico';
 assert(select data->>'status'='deleted'and(data->>'sheets')::int=0 and(data->>'received_sheets')::int=20 and data->>'received_warehouse'=prefix||'-A' from public.inventarydaily_table where id=a),'Perdeu caixa/entrada original';
 assert(select data->>'from_warehouse'=prefix||'-B'and(data->>'quantity')::int=15 from public.inventarydaily_table where id=(r->>'writeoff_id')::uuid),'Baixa não foi no destino atual';
 assert public.invd_command('box_delete',req,p)=r,'Reenvio repetiu exclusão';assert(select count(*)from public.inventarydaily_table where kind='stock_move')=before_moves+1,'Duplicou baixas';
 assert exists(select 1 from public.inventarydaily_table where kind='log'and data->>'action'='box_delete'and data->>'request_id'=req::text and data->'result'->'previous'->>'id'=a::text and created_by=current_setting('qa.manage_m')::uuid),'Auditoria sem autor/snapshot';
 -- Uma referência encerrada continua protegendo a opção histórica.
 select updated_at into version from public.inventarydaily_table where id=typeid;
 begin perform public.invd_command('catalog_delete',gen_random_uuid(),jsonb_build_object('id',typeid,'updated_at',version,'reason','QA histórico preservado'));raise exception 'QAFAIL: perdeu vínculo da caixa encerrada';exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 -- Caixa aberta: encerrar a etiqueta não deve remover seu saldo avulso coletivo.
 spec:=spec||jsonb_build_object('warehouse',prefix||'-OPEN','sheets',8,'damaged',2);r:=public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec,spec||'{"sheets":6,"damaged":1}')));opened:=(r->'ids'->>0)::uuid;depleted:=(r->'ids'->>1)::uuid;
 perform public.invd_command('stock_unpack',gen_random_uuid(),jsonb_build_object('box_id',opened,'reason','QA abrir para avulsas'));
 select updated_at into version from public.inventarydaily_table where id=opened;select count(*)into before_moves from public.inventarydaily_table where kind='stock_move';
 r:=public.invd_command('box_delete',gen_random_uuid(),jsonb_build_object('id',opened,'updated_at',version,'reason','QA encerrar etiqueta aberta','confirm_delete',true,'confirmation_text','EXCLUIR'));assert(r->>'removed_quantity')::int=0,'Debitou quantidade nominal da caixa aberta';assert(select count(*)from public.inventarydaily_table where kind='stock_move')=before_moves,'Abertura gerou outra baixa';
 r:=public.invd_command('stock_repack',gen_random_uuid(),spec||jsonb_build_object('quantity',3,'damaged',1,'code',prefix||'-PACK','reason','QA agrupar avulsas'));packed:=(r->>'box_id')::uuid;
 select updated_at into version from public.inventarydaily_table where id=packed;r:=public.invd_command('box_delete',gen_random_uuid(),jsonb_build_object('id',packed,'updated_at',version,'reason','QA retirar caixa agrupada','confirm_delete',true,'confirmation_text','EXCLUIR'));assert(r->>'removed_quantity')::int=3,'Agrupamento não retirou só a caixa atual';
 perform public.invd_command('stock_writeoff',gen_random_uuid(),jsonb_build_object('source','box','box_id',depleted,'quantity',6,'damaged',1,'reason','QA baixa integral anterior'));
 select updated_at into version from public.inventarydaily_table where id=depleted;select count(*)into before_moves from public.inventarydaily_table where kind='stock_move';r:=public.invd_command('box_delete',gen_random_uuid(),jsonb_build_object('id',depleted,'updated_at',version,'reason','QA encerrar item sem saldo','confirm_delete',true,'confirmation_text','EXCLUIR'));assert(r->>'removed_quantity')::int=0 and(select count(*)from public.inventarydaily_table where kind='stock_move')=before_moves,'Repetiu baixa integral anterior';
 perform set_config('qa.manage_spec',spec::text,true);
 -- A exclusão do inventário antigo não pode reativar uma caixa já encerrada.
 spec:=spec||jsonb_build_object('warehouse',prefix||'-AUDIT','sheets',4,'damaged',0);r:=public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec)));histbox:=(r->'ids'->>0)::uuid;
 r:=public.invd_command('inventory_start',gen_random_uuid(),jsonb_build_object('date',day,'warehouses',jsonb_build_array(prefix||'-AUDIT')));inv:=(r->>'id')::uuid;
 perform public.invd_command('inventory_loose',gen_random_uuid(),spec||jsonb_build_object('inventory_id',inv,'quantity',2,'damaged',0));perform public.invd_command('inventory_finish',gen_random_uuid(),jsonb_build_object('inventory_id',inv,'confirmed_warehouses',jsonb_build_array(prefix||'-AUDIT'),'opened_box_ids',jsonb_build_array(histbox)));
 select updated_at into version from public.inventarydaily_table where id=histbox;perform public.invd_command('box_delete',gen_random_uuid(),jsonb_build_object('id',histbox,'updated_at',version,'reason','QA histórico imutável','confirm_delete',true,'confirmation_text','EXCLUIR'));
 assert(select(data->'box_snapshot'->0->'data'->>'sheets')::int=4 and(data->'summary'->>'total_sheets')::int=2 from public.inventarydaily_table where id=inv),'Reescreveu inventário anterior';
 perform public.invd_command('inventory_delete',gen_random_uuid(),jsonb_build_object('id',inv,'reason','QA excluir contagem isolada'));assert(select data->>'status'from public.inventarydaily_table where id=histbox)='deleted','Inventário ressuscitou caixa excluída';
 -- Local em contagem: exclusão precisa aguardar o encerramento.
 spec:=spec||jsonb_build_object('warehouse',prefix||'-ACTIVE');r:=public.invd_command('box_create',gen_random_uuid(),jsonb_build_object('items',jsonb_build_array(spec)));c:=(r->'ids'->>0)::uuid;
 r:=public.invd_command('inventory_start',gen_random_uuid(),jsonb_build_object('date',day,'warehouses',jsonb_build_array(prefix||'-ACTIVE')));active_inv:=(r->>'id')::uuid;
 select updated_at into version from public.inventarydaily_table where id=c;
 begin perform public.invd_command('box_delete',gen_random_uuid(),jsonb_build_object('id',c,'updated_at',version,'reason','QA local ativo','confirm_delete',true,'confirmation_text','EXCLUIR'));raise exception 'QAFAIL: excluiu durante inventário';exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 assert(select data->>'status'from public.inventarydaily_table where id=c)='sealed','Bloqueio alterou caixa';
end$$;
reset role;
do $$declare p jsonb:=current_setting('qa.manage_spec')::jsonb;b jsonb;begin
 b:=invd_private.loose_balance(p);assert(b->>'quantity')::int=5 and(b->>'damaged')::int=1,'Exclusão mexeu nas avulsas ou desfez reagrupamento';
 assert invd_private.catalog_in_use('thickness','099,7310'),'Comparação numérica da espessura perdeu vínculo';
end$$;
select 'PASS: catálogo sem uso/aliases/histórico, exclusão gerencial com dupla confirmação, baixa apenas do saldo restante, avulsas preservadas, agrupamentos, auditoria/idempotência, inventários imutáveis e proteção contra reativação. Rollback.' as resultado;
rollback;
