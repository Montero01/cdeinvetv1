begin;
-- Somente regras e catálogo de QA com tipo único. Nenhum cadastro real é excluído.
do $$declare m uuid;v uuid;begin
 select id into m from public.profiles where is_master is true order by created_at limit 1;
 select id into v from public.profiles where full_name='Vitor Amaral';
 assert m is not null and v is not null,'Perfis do piloto necessários para QA';
 perform set_config('qa.rule_manager',m::text,true);perform set_config('qa.rule_vitor',v::text,true);
 perform set_config('qa.rule_type','QA-REGRA-DELETE-'||gen_random_uuid(),true);
end$$;
set local role authenticated;
do $$
declare spec jsonb;payload jsonb;bad jsonb;r jsonb;deleted_result jsonb;a uuid;b uuid;cat uuid;replacement uuid;req uuid:=gen_random_uuid();version timestamptz;catalog_version timestamptz;
begin
 perform set_config('request.jwt.claim.sub',current_setting('qa.rule_manager'),true);
 r:=public.invd_command('catalog_add',gen_random_uuid(),jsonb_build_object('category','type','value',current_setting('qa.rule_type')));cat:=(r->>'id')::uuid;
 assert cat is not null,'Catálogo de QA não retornou identificação';
 select updated_at into catalog_version from public.inventarydaily_table where id=cat;
 spec:=jsonb_build_object('type',current_setting('qa.rule_type'),'color','Incolor','thickness_mm',4,'width_mm',1237.891,'height_mm',1986.543,'minimum_sheets',10,'target_sheets',25,'enabled',true);
 r:=public.invd_command('reorder_rule_save',gen_random_uuid(),spec);a:=(r->>'id')::uuid;
 r:=public.invd_command('reorder_rule_save',gen_random_uuid(),spec||'{"width_mm":1238.891,"enabled":false}');b:=(r->>'id')::uuid;
 assert a<>b,'Fixtures colidiram';
 select updated_at into version from public.inventarydaily_table where id=a;
 payload:=jsonb_build_object('id',a,'updated_at',version,'reason','QA remover regra ativa');
 -- O operador não pode excluir, mesmo conhecendo ID, versão e request ID.
 perform set_config('request.jwt.claim.sub',current_setting('qa.rule_vitor'),true);
 begin perform public.invd_command('reorder_rule_delete',req,payload);raise exception 'QAFAIL: operador excluiu regra';exception when insufficient_privilege then null;end;
 assert exists(select 1 from public.inventarydaily_table where id=a and kind='reorder_rule'),'Negação retirou a regra';
 perform set_config('request.jwt.claim.sub',current_setting('qa.rule_manager'),true);
 foreach bad in array array[
  payload||'{"reason":""}',payload||'{"reason":"x"}',payload||jsonb_build_object('reason',repeat('x',2001)),
  payload-'updated_at',payload||'{"updated_at":null}',payload||'{"updated_at":"not-a-date"}',payload||'{"updated_at":"infinity"}',
  payload||jsonb_build_object('updated_at',version-interval '1 second'),
  payload||'{"id":"invalid-uuid"}',payload||jsonb_build_object('id',gen_random_uuid()),
  payload||jsonb_build_object('id',cat,'updated_at',catalog_version)
 ]loop
  begin perform public.invd_command('reorder_rule_delete',gen_random_uuid(),bad);raise exception 'QAFAIL: exclusão inválida aceita';
  exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 end loop;
 assert exists(select 1 from public.inventarydaily_table where id=a),'Validação falha excluiu a regra';
 assert exists(select 1 from public.inventarydaily_table where id=cat and kind='catalog'),'Aceitou exclusão de outra categoria';
 r:=public.invd_command('reorder_rule_delete',req,payload);deleted_result:=r;
 assert(r->>'deleted')::boolean and(r->>'id')::uuid=a,'Resultado da exclusão incompleto';
 assert(r->'previous'->>'id')::uuid=a and r->'previous'->>'kind'='reorder_rule' and(r->'previous'->'data'->>'enabled')::boolean,'Snapshot anterior não preservou regra ativa';
 assert not exists(select 1 from public.inventarydaily_table where id=a),'Regra ativa continua cadastrada';
 assert exists(select 1 from public.inventarydaily_table where id=b and kind='reorder_rule'),'Exclusão afetou outra regra';
 assert public.invd_command('reorder_rule_delete',req,payload)=r,'Reenvio não foi idempotente';
 assert(select count(*)from public.inventarydaily_table where kind='log'and data->>'request_id'=req::text and data->>'action'='reorder_rule_delete')=1,'Reenvio duplicou auditoria';
 assert exists(select 1 from public.inventarydaily_table where kind='log'and data->>'request_id'=req::text and data->'result'->'previous'->>'id'=a::text and data->'payload'->>'reason'='QA remover regra ativa'and created_by=current_setting('qa.rule_manager')::uuid),'Auditoria sem motivo, autoria ou dados anteriores';
 begin perform public.invd_command('reorder_rule_delete',gen_random_uuid(),payload);raise exception 'QAFAIL: excluiu regra inexistente';
 exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 begin perform public.invd_command('reorder_rule_delete',req,payload||'{"reason":"QA outro motivo"}');raise exception 'QAFAIL: reutilizou request com conteúdo diferente';
 exception when raise_exception then if sqlerrm like 'QAFAIL:%'then raise;end if;end;
 -- Mesmo SKU pode voltar com outra identidade; retry antigo nunca apaga o novo.
 r:=public.invd_command('reorder_rule_save',gen_random_uuid(),spec);replacement:=(r->>'id')::uuid;
 assert replacement<>a and exists(select 1 from public.inventarydaily_table where id=replacement and kind='reorder_rule'),'SKU excluído não pôde ser recriado';
 assert public.invd_command('reorder_rule_delete',req,payload)=deleted_result,'Replay alterou resultado original';
 assert exists(select 1 from public.inventarydaily_table where id=replacement),'Replay antigo excluiu regra recriada';
 select updated_at into version from public.inventarydaily_table where id=b;
 r:=public.invd_command('reorder_rule_delete',gen_random_uuid(),jsonb_build_object('id',b,'updated_at',version,'reason','QA remover regra inativa'));
 assert not(r->'previous'->'data'->>'enabled')::boolean and not exists(select 1 from public.inventarydaily_table where id=b),'Regra inativa não foi excluída';
 perform set_config('request.jwt.claim.sub',current_setting('qa.rule_vitor'),true);
 begin perform public.invd_command('reorder_rule_delete',req,payload);raise exception 'QAFAIL: replay gerencial liberado ao operador';exception when insufficient_privilege then null;end;
end$$;
reset role;
select 'PASS: exclusão gerencial de regra ativa/inativa, motivo/versão/tipo, isolamento de outros registros, snapshot/auditoria, repetição segura e recriação do SKU sem replay destrutivo. Rollback.' as resultado;
rollback;
