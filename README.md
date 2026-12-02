# CDE · Inventário Diário de Vidros

Piloto independente do PDI, com o mesmo Supabase Auth e os perfis reais de `profiles`. Site: https://montero01.github.io/cdeinvetv1/.

## Acesso e início

Use o e-mail e senha já cadastrados no PDI. A sessão deste aplicativo é separada, sem copiar senhas ou tokens na URL. O piloto libera Vitor Amaral como operador; perfis de gerência, diretoria, master e o cargo Coordenador de Estoque têm funções gerenciais no Inventário. Rozana Seixas, Danielle S. Araújo e Kilze K. Krauss possuem liberação gerencial explícita para o período de testes. Não altera os acessos dos módulos existentes do PDI. A configuração inicial de Vitor é vinculada ao ID do perfil, não ao nome digitado no login. Não há estoque de demonstração na base.

1. Em **Cadastros**, registre os galpões e, se necessário, novos tipos, cores e espessuras.
2. Em **Entradas**, receba cada caixa ou baixe o modelo XLSX e importe um lote. Uma linha corresponde a uma caixa, não a uma nota fiscal. Cada caixa recebe identificação própria, página individual e etiquetas QR/Code128 imprimíveis.
3. Informe largura e altura em mm para calcular m²: `largura × altura ÷ 1.000.000 × chapas`. Avarias são parte do total físico informado; o sistema mostra também o saldo sem avarias.
4. Inicie o **Inventário diário** e escolha um ou mais locais, por exemplo G1 e G2 juntos. Percorra somente os locais selecionados na ordem mais prática. Não é necessário agrupar a leitura por tipo, cor ou espessura. A mesma caixa só conta uma vez.
5. Em **Lançar chapa avulsa**, selecione tipo, cor, espessura e um tamanho já cadastrado nas caixas. Informe o galpão, a quantidade e as avarias. As medidas vêm do cadastro; as chapas avulsas não precisam de etiqueta. A contagem diária é nova, não uma soma com os dias anteriores.
6. Revise as caixas sem leitura. É possível confirmar suas aberturas juntas no encerramento; as exceções continuam podendo ser marcadas como fechadas por conferência manual ou não localizadas com ocorrência. A confirmação explícita de abertura arquiva a caixa, sem somar sua quantidade nominal às avulsas já contadas. Uma caixa não localizada não entra no estoque físico confirmado e volta à lista da próxima conferência.
7. Confirme a conferência de todos os locais selecionados e encerre. O histórico conserva a contagem e as decisões; pode ser exportado em CSV.

## Regras importantes

- O início registra as caixas previstas e seus snapshots nos locais selecionados. Receber caixas é permitido em qualquer galpão: se o local estiver nesta conferência, as novas caixas são anexadas à lista, aos estados anteriores e ao snapshot, na mesma transação. Entradas em outros locais não ampliam o escopo da contagem. Transferências, agrupamentos e baixas continuam bloqueados nos locais em conferência. Há uma contagem ativa por vez e uma contagem por local/data; locais disjuntos podem ser contados no mesmo dia.
- Caixas abertas em dias anteriores não voltam a ser exigidas como caixas lacradas. Os avulsos restantes são contados novamente.
- O cruzamento dos avulsos usa tipo, cor, espessura, largura e altura. O sistema apresenta as caixas candidatas e a capacidade das novas aberturas, mas não inventa a nota fiscal de origem. Sobras antigas, consumo e múltiplas caixas impedem uma atribuição física segura. A diferença entre avulsas e capacidade aberta hoje **não é automaticamente quebra ou consumo**.
- Importação acrescenta caixas novas. Há prévia; qualquer linha inválida rejeita o lote inteiro. Fórmulas não são aceitas. Repetir a mesma requisição após falha de rede é seguro; reenviar o arquivo como uma nova importação cria novas caixas. Não importar novamente um lote já concluído.
- A remoção de contagem avulsa ocorre enquanto a conferência estiver ativa e fica auditada. Gerência, diretoria e master também podem excluir registros de teste conforme as regras abaixo.
- As fotos são apenas links HTTPS opcionais. Não há upload de fotos no Supabase nem envio de dados para serviços de QR externos. Armazenamento de imagens/Drive será definido em outra etapa. Um link do Drive exige permissão de visualização concedida pelo proprietário.
- A câmera precisa de HTTPS e permissão do aparelho. O leitor oferece QR e Code128, com campo para digitação/leitor físico como alternativa. A etiqueta abre a página autenticada daquele item.

## Dados e segurança

Todos os registros deste módulo ficam em `public.inventarydaily_table`, separados por `kind`: acesso, catálogo, caixa, inventário, leitura, avulso, decisão, regra de reposição, movimentação de estoque e log. Fotos e XLSX binários não ficam na tabela. Não são alteradas tabelas de PCP, Caixa, Logística, E.G. ou contas do PDI.

RLS restringe leitura; escrita direta por clientes é revogada. RPCs públicas são SECURITY INVOKER e delegam a funções privadas com autenticação, autorização, validação, bloqueio transacional e identificador de requisição. Os totais do encerramento são calculados no servidor. Auditoria registra autor, horário, ação, dados e resultado; somente gerência/diretoria/master consulta o log. A chave em `config.js` é **publishable**, não service-role.

`sql/schema.sql` é a instalação consolidada para uma base sem este módulo. Já foi aplicada no projeto do PDI. Os demais SQL documentam ajustes aplicados durante os testes; não executar novamente a instalação em produção.

## Verificação

`npm ci && npm test` executa cálculo/importação e fluxos DOM com API simulada. `npm run check` verifica a sintaxe. `tests/backend.sql` testa RPCs reais numa transação com rollback, exclusivamente num piloto vazio e com os perfis Vitor/employee existentes. Os testes não trocam senhas, cargos ou permissões dos colaboradores.

Foram testados: autorização/RLS, entrada atômica, repetição de requisição, snapshot diário, leitura duplicada, caixas abertas apenas após confirmação, avarias/m², caixas não localizadas e avulsos sem acumular entre dias. QA de interface usa DOM simulado e análise estática de contraste/responsividade; câmera física, legibilidade impressa e pixels em aparelhos precisam ser conferidos no teste operacional do Vitor.

A verificação do Supabase não encontrou alertas novos para este módulo. Alertas preexistentes do PDI (fora do escopo): [search_path](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable), [funções públicas antigas](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable), [proteção de senhas vazadas](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

## Bibliotecas locais

Sem build obrigatório; GitHub Pages serve os arquivos da raiz. Bibliotecas locais versionadas em `vendor/`: Supabase JS 2.86.0 (MIT), SheetJS CE 0.20.3 (Apache-2.0), QRCode.js 1.0.0 (MIT), JsBarcode 3.12.1 (MIT), ZXing Browser 0.1.5 (MIT). Veja `vendor/manifest.json` para hashes. Dependência de testes: linkedom 0.18.12 (ISC).

## Exclusão de registros de teste

Gerência, diretoria e master veem **× Excluir inventário** na conferência em andamento, no histórico e na conferência concluída. A exclusão de inventário exige motivo e confirmação, remove a contagem e seus lançamentos e preserva a auditoria. Somente a última contagem dos locais envolvidos pode ser removida; movimentos posteriores que dependem dela impedem a exclusão. As caixas ainda cadastradas retornam ao estado anterior, enquanto itens já excluídos permanecem encerrados.

**× Excluir item** fica na página da caixa e é restrito ao nível gerencial já autorizado no Inventário. O fluxo tem duas etapas: conferir o saldo/motivo e marcar a primeira confirmação; depois digitar **EXCLUIR** na segunda tela e confirmar. O servidor exige as confirmações e a versão atual do item. Uma caixa em local com inventário ativo precisa aguardar o encerramento.

A exclusão do item é um encerramento do cadastro operacional, com `status=deleted`. Para uma caixa fechada, apenas o saldo restante, inclusive avarias, recebe baixa no local atual. Transferências e baixas anteriores permanecem, sem repetição. Caixas abertas, não localizadas ou sem saldo são encerradas sem debitar avulsas ou outras caixas. A caixa originada por agrupamento pode ser encerrada pelo saldo atual, preservando o débito original das avulsas. Não há estorno retroativo automático.

O registro original, nota fiscal, identidade, metadados da entrada, movimentos e snapshots históricos são mantidos para auditoria. A etiqueta fica inativa, sem impressão ou novas operações, e o item aparece no bloco recolhido de registros encerrados. Excluir uma contagem antiga não reativa caixas já excluídas. Os códigos continuam reservados. Reenviar a mesma requisição retorna o resultado anterior sem repetir baixas.

`tests/delete-records.sql` verifica a remoção gerencial de conferências, ordem temporal, restauração, auditoria e reenvio seguro. `tests/catalog-item-management.sql` também verifica a exclusão de itens movimentados, saldo restante no destino, preservação de avulsas/reagrupamentos, dupla confirmação e proteção contra reativação. Os testes usam fixtures isoladas e rollback; nenhum registro operacional é excluído automaticamente.

## Impressão da etiqueta

Etiqueta horizontal de **100 mm de largura × 60 mm de altura**, com QR à esquerda, identificação à direita e barras na parte inferior. Na impressora selecionar papel 100 × 60 mm, escala 100% / tamanho real, margens zero e desativar cabeçalhos/rodapés. O driver pode exigir cadastrar esse tamanho personalizado. Prévia e impressão usam o mesmo formato; impressão força fundo branco e texto preto. Há área branca ao redor do QR e das barras para leitura. Validar uma etiqueta no equipamento antes de imprimir o lote.

## Dashboards e reposição

A Visão geral reúne indicadores de chapas úteis, área útil em caixas, área útil avulsa, percentual de avarias, reposição e baixa média estimada. Sete gráficos expansíveis apresentam estoque agrupável por tipo/cor/espessura, estoque por galpão (caixas/avulsas), composição de chapas úteis/avariadas, evolução por local, necessidade de compra, pizza de distribuição agrupável e dispersão da variação ajustada. Os gráficos de estoque e evolução permitem alternar entre quantidade de chapas úteis e m² úteis; os indicadores de caixas e avulsas também mostram suas quantidades. Os gráficos usam datas reais; variação de estoque não é tratada automaticamente como venda, consumo ou quebra.

Os filtros de galpão, tipo, cor e espessura afetam o recorte atual dos gráficos de estoque. O período de datas filtra somente a evolução histórica, sem transformar o saldo atual em um saldo retroativo. A fonte dos avulsos é a última conferência concluída de cada local, ajustada pelas movimentações posteriores. Contar G3 não apaga os avulsos de G1/G2. Contagens antigas substituídas e rascunhos ativos não são somados.

Em **Cadastros → Parâmetros de reposição**, gerência/diretoria/master definem mínimo e alvo em chapas para cada combinação exata de tipo, cor, espessura, largura e altura. Não é necessário ter uma caixa desse vidro para criar a regra. É possível editar, desativar ou excluir a regra sem alterar o estoque. Cada SKU tem uma única regra global; regras ficam em `inventarydaily_table`, com `kind = reorder_rule`, e as alterações são auditadas.

O botão **× Excluir** aparece para quem já possui acesso gerencial aos parâmetros, tanto em regras ativas quanto inativas. A remoção exige motivo e confirmação. O servidor verifica a versão apresentada, retira apenas a regra escolhida e preserva sua configuração anterior, autoria, motivo e horário no log. Se a regra mudar após abrir a confirmação, a exclusão será recusada até atualizar a lista. É possível cadastrar novamente o mesmo vidro; repetir uma exclusão antiga após falha de rede não apaga a nova regra. `sql/reorder-rule-delete.sql` registra a atualização e `tests/reorder-rule-delete.sql` verifica o fluxo em transação com rollback.

**Fórmula:** saldo útil = saldo atual das caixas fechadas + saldo avulso da última conferência por local, ajustado pelas movimentações posteriores − avarias dessas mesmas chapas. Caixas abertas e não localizadas não entram como caixas em estoque. Se o saldo útil for menor ou igual ao mínimo e estiver abaixo do alvo, a sugestão será `alvo − saldo útil`; caso contrário, zero. A área sugerida é `chapas sugeridas × largura_mm × altura_mm ÷ 1.000.000`. Isso é uma indicação de reposição, não uma ordem de compra ou previsão de consumo.

A regra considera **todos os galpões juntos**. O filtro visual de galpão não reduz a base usada para comparar o mínimo global; filtros de tipo/cor/espessura recortam as regras exibidas. A tela explicita essa diferença. Havendo conferência ativa ou nenhuma conferência concluída, a sugestão é provisória; a data da última conferência fica visível para avaliar a atualidade das avulsas.

Validação: `tests/analytics.mjs` verifica fórmulas, limiares, avarias, estoque sem duplicidade e filtros. `tests/charts.mjs` verifica os quatro SVGs, dados vazios/zero, texto seguro e lacunas históricas. `tests/reorder-rules.sql` verifica autorização, limites, catálogo, unicidade, edição/inativação, auditoria e idempotência em uma transação com rollback.

## Data de entrada e foto do item

A etiqueta de 100 × 60 mm inclui **Entrada: DD/MM/AAAA**. A fonte é `created_at`, o horário original de registro da caixa no estoque, apresentado no fuso de Manaus. Não utiliza a data do inventário nem a data da impressão. O mesmo campo é exibido na página do item. As informações da etiqueta passaram para fonte de 9 pt (descrição superior de 8,5 pt), preservando as margens de leitura do QR e das barras. A prévia ajusta a escala à largura disponível sem mudar o tamanho físico da impressão.

A logo CDE/Blindex existente em `assets/logo.png` aparece no canto superior direito do cabeçalho, em uma área de 22 × 7,6 mm, com a proporção preservada. A mesma imagem é usada na prévia e na impressão. O cabeçalho continua com 8 mm; QR, margens de leitura, barras e tamanho do papel permanecem iguais. A janela de impressão aguarda o carregamento da imagem junto com as demais imagens da etiqueta.

Na página da caixa, **Visualizar foto** abre um modal no próprio aplicativo. Links HTTPS diretos são exibidos como imagem; links de arquivos do Google Drive são normalizados para o visualizador `/preview`, preservando `resourcekey` quando presente. O módulo não torna arquivos públicos nem altera permissões: o arquivo precisa permitir a visualização pelo usuário. Links de pastas ou inseguros são recusados. Se o provedor não permitir embutir a imagem ou exigir acesso adicional, a tela informa a limitação e oferece **Abrir original** como alternativa manual. Ao fechar, o carregamento da imagem/frame é interrompido e o foco volta ao botão de origem.

`tests/photos.mjs` cobre datas, limites de dia e fontes HTTPS/Drive; `tests/qa.mjs` cobre data compartilhada na prévia/impressão, viewer, erros e fechamento. Os testes de interface usam DOM simulado; impressora física e imagens privadas de provedores externos ainda dependem do equipamento e das permissões reais.

## Autorizações do piloto

O nível gerencial do **Inventário** também se aplica ao cargo de `profiles.position` igual a Coordenador de Estoque (inclui formas Coordenadora e Coordenador(a), com espaços e capitalização normalizados). Jackson aparece na base como Jackson F. Maia, supervisor e Coordenador de Estoque. A permissão considera o cargo administrado no perfil; não promove seu `profiles.role`.

Rozana Seixas, Danielle S. Araújo e Kilze K. Krauss receberam autorizações explícitas na própria `inventarydaily_table`, vinculadas aos IDs reais de seus perfis: `kind=access`, `enabled=true`, `permission=manager`, `scope=pilot`. Danielle e Kilze já herdavam permissões gerenciais dos cargos e do acesso master. As concessões foram auditadas com autor e horário. Não há data de encerramento de testes definida; as liberações ficam identificadas para revogação quando o diretor encerrar essa etapa, sem uma expiração arbitrária.

As permissões incluem cadastros/contagens, parâmetros de reposição, exclusões auditadas e leitura do log. Vitor continua operacional; outros colaboradores não são liberados por setor ou cargo semelhante. Alterações não modificam usuários, senhas, cargos, acessos comerciais ou permissões de outros módulos do PDI. É necessário sair e entrar novamente numa sessão já aberta para carregar os controles gerenciais na interface.

`sql/pilot-access.sql` registra a implantação; `tests/pilot-access.sql` validou as quatro contas, preservação dos cargos, acesso operacional do Vitor, bloqueio de outro colaborador, leitura privada da ACL e autorização no servidor. Não houve exclusão ou alteração de dados operacionais durante a verificação.

## Comparação de cadastros na importação

A comparação de tipo, cor, galpão e regras de reposição normaliza a representação Unicode (NFC), espaços repetidos, espaços não separáveis de planilhas, tabulações e marcas invisíveis. Diferenças de maiúsculas/minúsculas não criam outro item. Exemplo: o cadastro legado `Habitat  Neutro` (dois espaços) é reconhecido ao importar `Habitat Neutro` (um espaço). Acentos e palavras diferentes continuam distintos; não se faz aproximação entre nomes de mercadorias. Espessuras numericamente equivalentes, como `2` e `02.0`, usam a mesma chave.

Os cadastros históricos e IDs foram preservados. A interface apresenta os nomes com espaçamento consistente; novos registros usam a grafia canônica do cadastro. Tentar adicionar uma opção equivalente retorna o cadastro existente. Para tipos realmente ausentes, a mensagem agora usa o nome do campo em português e indica o número do registro com problema. Importações continuam atômicas.

`sql/catalog-normalization.sql` e `sql/catalog-unicode-space.sql` registram a correção; `tests/catalog-normalization.sql` reproduz a entrada com o cadastro real de dois espaços, testa formatos de planilha, ausência de duplicação, rótulos canônicos, idempotência, erro de lote e galpões de snapshots antigos. O teste roda com rollback e não grava entradas fictícias.

## Resumo geral de reposição e câmera contínua

Antes dos filtros, a Visão geral apresenta a **reposição geral**, agrupada apenas por tipo de vidro e quantidade de chapas necessárias. O cálculo parte das regras ativas por SKU (incluindo cor, espessura e dimensões); só depois soma as necessidades por tipo. Portanto, excedente de uma dimensão não compensa falta de outra. Esse resumo é global e não muda com os filtros do recorte abaixo. Quando não há regras, informa que a configuração está pendente; quando as regras existem sem necessidade, mostra que não há reposição sugerida. A base incompleta permanece sinalizada como provisória.

O quinto gráfico, **Chapas a comprar**, representa a necessidade calculada pelos mínimos e alvos, não pedidos de compra confirmados ou mercadoria em trânsito. Ele segue o recorte de vidro; a regra de reposição continua utilizando todos os galpões. Nenhuma compra é criada automaticamente.

No inventário diário, a câmera permanece aberta após cada leitura. O aplicativo confirma o item e fica pronto para a próxima etiqueta no mesmo vídeo, sem reiniciar o leitor. Leituras repetidas da mesma caixa são reconhecidas sem duplicar registros; QR e código de barras que identificam a mesma caixa compartilham a identificação. Uma falha permite nova tentativa mantendo o identificador da operação. A câmera só é encerrada quando o usuário fecha a janela ou sai da sessão. Respostas pendentes não devem reabrir a janela nem restaurar dados de uma sessão encerrada.

As quantidades históricas vêm dos registros detalhados das conferências, sem converter m² em chapas por uma dimensão presumida. Dados históricos sem base quantitativa ficam com lacunas. Os testes de BI, SVG e DOM cobrem as quantidades, resumo sem filtros, quinto gráfico, câmera contínua, duplicidade e limpeza do leitor. O teste da câmera física ainda depende do navegador e do aparelho utilizado no galpão.

## Locais, agrupamento, baixas e transferências

Ao iniciar a contagem, a seleção de **um ou mais locais é obrigatória**. G1 e G2 podem entrar na mesma conferência; G3 e Filial podem ser contados em outras conferências, inclusive na mesma data. As leituras, avulsas, decisões e confirmação final abrangem somente os locais selecionados. Não se exige visitar os demais endereços para encerrar. A janela de uma contagem ativa impede movimentar sua origem ou destino, sem bloquear os outros locais.

Na aba **Movimentações**, os usuários autorizados do inventário podem:

- **Caixa para avulsas:** selecionar uma caixa fechada e informar o motivo da abertura. Todo o seu saldo, incluindo as avarias, passa para avulsas no mesmo local. O código e os dados de entrada da caixa continuam no histórico; a caixa aberta deixa de contar no estoque fechado. Também é possível abrir a caixa pela página do item.
- **Agrupar avulsas:** escolher vidro/local, quantidade, avarias incluídas e um código novo. O saldo avulso diminui e uma caixa fechada com o mesmo quantitativo é criada. A quantidade global é conservada. Não se presume uma nota fiscal de origem; o item informa agrupamento e NF não identificada.
- **Baixa manual:** retirar chapas de uma caixa fechada ou do saldo avulso. A baixa pode ser parcial; a caixa sem saldo passa a `depleted` e deixa de contar como estoque disponível. A quantidade avariada retirada também deve respeitar o saldo.
- **Transferir:** mover a caixa inteira (mantendo ID/código) ou uma quantidade de avulsas para outro local. A origem diminui e o destino aumenta, sem criar chapas.

Todas exigem motivo, identificação do autor, validação de saldo no servidor e repetição segura por request ID. O saldo de chapas boas e avariadas é conferido separadamente. Operações são registradas em `inventarydaily_table` com `kind=stock_move`; não há novas tabelas ou bancos. A gerência também pode encerrar uma caixa movimentada com dupla confirmação: o saldo atual é baixado e o cadastro e seus movimentos permanecem no histórico.

O estoque atual usa caixas com quantidade/local atualizados e avulsas da última contagem de cada local mais seus débitos/créditos posteriores. Agrupamento desconta avulsas e cria caixa apenas uma vez; transferências e baixas de caixa não são descontadas outra vez na apuração. A nova contagem de um local substitui sua base anterior. Snapshots das caixas e resumos preservam os valores das conferências antigas mesmo quando depois ocorre transferência ou baixa.

A abertura manual credita as chapas avulsas uma única vez. Repetir a mesma requisição retorna o resultado já gravado; outra requisição para uma caixa já aberta é recusada. A quantidade e as avarias vêm do saldo da caixa no servidor. A próxima conferência concluída no mesmo local absorve essa abertura sem duplicar as chapas. Não é permitido abrir caixas de um local com inventário ativo.

## Exportação do estoque e códigos na interface

Na **Visão geral**, em **Itens** e em **Movimentações**, **Exportar resumo CSV** gera uma linha por combinação de vidro, cor, espessura, dimensões e local. **Exportar itens CSV** detalha cada caixa fechada e os saldos avulsos por combinação/local. Ambos mostram quantidade de caixas, chapas em caixa, chapas avulsas, total de chapas, avarias e área física em m². A área e as chapas totais incluem avarias; estas aparecem em uma coluna própria.

As exportações consultam o estoque atual de todos os locais autorizados antes de gerar o arquivo; não se limitam às linhas visíveis ou ao filtro da página. Caixas abertas, não localizadas ou sem saldo e contagens avulsas antigas não são somadas como estoque disponível. O CSV usa UTF-8 com BOM e ponto e vírgula para abertura no Excel, protegendo campos de texto contra execução como fórmulas.

Os códigos aparecem compactos nas listas e seletores, por exemplo **CDE-088D53…**, com fonte menor. O código completo permanece no título do elemento e no campo expansível **Código completo** da página do item. IDs, links, pesquisas, QR, código de barras e CSV continuam utilizando o identificador integral.

Em **Itens**, caixas abertas e caixas sem saldo ficam no bloco **Relação de Caixas/Chapas Avulsas baixadas**, recolhido por padrão, com os sinais +/− do padrão visual existente. O mesmo bloco reúne baixas manuais de chapas avulsas, com data, quantidade, avarias, motivo e responsável. A busca também consulta esse histórico; expandir o bloco permite consultar os resultados sem recolocar os registros na lista principal. Caixas não localizadas continuam no acompanhamento principal para conferência.

Nas caixas encerradas, **Chapas na entrada** é uma quantidade histórica, sem somá-la novamente ao saldo disponível. Transferências, reagrupamentos e contagens avulsas antigas não são classificados como baixas. Essa organização é apenas visual: preserva os registros, os saldos, as permissões e a rotina de validação do inventário.

## Seleção de itens e ações em lote

Em **Itens**, as caixas fechadas com saldo possuem uma caixa de seleção, inclusive durante a conferência, para impressão de etiquetas. As ações de movimentação ficam desabilitadas se a seleção incluir locais em conferência. **Selecionar visíveis** marca somente as caixas elegíveis do filtro atual. É possível filtrar outro galpão e acrescentar caixas à mesma seleção; o contador informa quantas selecionadas estão fora do filtro. **Limpar seleção** remove todas as marcações. Caixas não localizadas e registros arquivados não podem entrar em movimentações em lote.

As ações disponíveis são **Caixas para avulsas**, **Transferir selecionadas** e **Baixar selecionadas**, para até 100 caixas por lote. Todas operam sobre caixas inteiras. A janela de confirmação consulta os dados atuais e apresenta códigos, origens, chapas e avarias; exige motivo e confirmação explícita. Na transferência, todas vão para o mesmo destino, que deve ser diferente das origens e estar fora de conferência. A baixa retira integralmente as chapas das caixas listadas; retiradas parciais continuam disponíveis no ajuste individual.

O servidor confere a versão de cada caixa depois da prévia. Se alguma estiver alterada, indisponível ou em local com inventário ativo, o lote inteiro é recusado, sem execução parcial. Repetir a mesma requisição após falha de rede retorna o resultado anterior sem movimentar novamente. Cada operação conserva a autoria e o motivo no log; um registro adicional vincula todas as operações ao lote. Não há exclusão gerencial em lote nem ampliação de permissões.

`sql/stock-batch.sql` atualiza a função existente, usando a mesma `inventarydaily_table`. `tests/stock-batch.sql` valida autorização, 1–100 caixas, versões antigas, duplicidade, saldos/avarias, abertura, transferência, baixa, desfazimento integral de falhas, bloqueios de conferência e auditoria em transação com rollback.

## Filtros com múltiplas opções

Na **Visão geral** e em **Itens**, os filtros de galpão, tipo, cor e espessura permitem marcar várias opções. O resumo do seletor permanece compacto e usa +/−. **Todos** marca as opções; **Limpar** remove as escolhas, deixando o campo sem restrição. Dentro do mesmo campo, vale qualquer opção selecionada; entre campos, todos os critérios precisam ser atendidos. Exemplo: G1 ou G2, com vidro comum ou laminado, de 6 ou 8 mm.

Na Visão geral, **Aplicar filtros** atualiza os indicadores e os gráficos; em Itens, as marcações filtram a lista e o arquivo recolhido imediatamente. Datas continuam recortando o histórico de conferências, e os mínimos/alvos de reposição continuam globais por combinação de vidro. Seleções repetidas ou equivalentes não duplicam os saldos. `tests/analytics.mjs` verifica cálculos e históricos com múltiplas opções; o QA DOM cobre os seletores, a seleção entre recortes e a confirmação dos lotes.

`sql/box-to-loose.sql` registra a implantação da abertura manual. `tests/box-to-loose.sql` verifica operador, conservação de saldo/avarias, autoria, auditoria, reenvio, reagrupar/transferir/baixar, contagens por local e bloqueio durante conferência, em uma transação com rollback. Os testes de BI e DOM verificam as exportações e a abreviação somente visual dos códigos.

## Dispersão e médias entre contagens

A dispersão compara **o mesmo local** entre datas com contagens concluídas e base confiável, sem ligar pontos de locais diferentes. O saldo físico inclui avarias (elas só viram baixa quando retiradas). Para cada intervalo:

`saldo esperado = saldo físico anterior + entradas externas + transferências recebidas − transferências enviadas − baixas manuais`

`variação ajustada = saldo físico atual − saldo esperado`

`redução aparente = máximo(0, −variação ajustada)`

O gráfico mantém variações positivas e negativas. Reagrupamentos não são entradas externas nem consumo. As entradas usam quantidade, local e timestamp originais, preservados mesmo quando a caixa depois é movimentada. Intervalos com caixas não localizadas, timestamps ausentes ou outro problema de base são excluídos, sem inventar valores.

As médias são ponderadas pelos dias de calendário comparáveis de cada local: `soma das quantidades / soma dos dias dos intervalos por local`. A tela separa a média das baixas manuais, a redução aparente e o total estimado; a unidade é **chapas/local/dia**. O total estimado não é venda ou consumo confirmado. Sem duas contagens comparáveis, exibe “Sem base”. O filtro de local permite analisar o ritmo individualmente.

A pizza e o gráfico de barras permitem agrupar por tipo, cor ou espessura e alternar chapas úteis/m² úteis. Na pizza, mais de oito categorias viram sete grupos principais e “Outros”, preservando o total e evitando excesso de fatias; as barras mantêm o detalhamento. O gráfico de compra voltou ao mesmo tamanho dos demais, com SVG limitado a 640 px para evitar ampliação exagerada.

`sql/scoped-stock-operations.sql` registra a implantação. `tests/scoped-stock-operations.sql` validou seleção múltipla, dias disjuntos, snapshots, entradas em locais livres, agrupamento neutro, transferências, baixas, saldo/avarias, idempotência e proteção de históricos em transação com rollback. Os testes de BI/DOM/SVG também cobrem os novos fluxos; a verificação de pixels e impressora física permanece dependente do equipamento.


## Rotina de conferência, avulsas e duração

O fluxo permite iniciar o inventário, receber novas caixas em qualquer galpão, imprimir etiquetas e fazer as leituras. Entradas no escopo ativo atualizam as caixas esperadas, os estados anteriores e o snapshot atomicamente; repetir uma requisição não anexa outra vez. Entradas em outros endereços permanecem fora da conferência selecionada. A impressão não movimenta estoque, por isso pode ser feita durante a contagem.

**Lançar chapa avulsa** oferece seletores encadeados de tipo, cor, espessura e tamanho conhecido. O tamanho é uma combinação de largura e altura já cadastrada; o operador informa apenas o local, a quantidade, as avarias e uma observação opcional. A opção não exige identificar nota fiscal ou caixa de origem, nem etiquetar cada chapa avulsa. As avulsas continuam agrupadas pela combinação exata de vidro, dimensões e galpão.

Ao concluir, uma confirmação explícita abrange as caixas que continuam sem leitura e sem decisão individual. A lista enviada deve corresponder exatamente às pendências atuais; novas entradas, leituras ou decisões feitas depois da tela exigem atualizar a conferência. Exceções fechadas ou não localizadas continuam disponíveis. Cada abertura coletiva recebe auditoria própria vinculada ao encerramento. O ato de abrir arquiva a caixa, enquanto o saldo avulso é exclusivamente o que foi contado.

A duração começa no início da conferência e termina no encerramento. É tempo corrido, inclui pausas e permanece ao sair e voltar à plataforma; não mede apenas cliques ou tempo de tela. Não existe prazo limite nem contagem regressiva. Início, término e `duration_seconds` são gravados pelo relógio do servidor; o visor progressivo é neutro e seu temporizador é limpo ao sair da rota ou da sessão. Históricos anteriores usam seus timestamps disponíveis; não é inventada duração quando falta base.

`sql/daily-count-flow.sql` registra a atualização. `tests/daily-count-flow.sql` reproduz iniciar/receber/etiquetar/conferir, escopos, confirmação coletiva, exceções, idempotência e duração numa transação com rollback. A regressão `tests/scoped-stock-operations.sql` foi atualizada para permitir entradas durante a contagem, mantendo os bloqueios das movimentações.

## Consumo observado de chapas

O painel **Consumo e variação de chapas** compara inventários concluídos do mesmo local, pela combinação exata de tipo, cor, espessura, largura e altura. Usa snapshots, leituras, decisões e avulsas históricas, sem reescrever contagens anteriores quando uma caixa atual muda. Aberturas e reagrupamentos são neutros; recebimentos externos e transferências são ajustados antes de calcular a redução.

Para cada intervalo e combinação/local:

`saldo esperado após baixas = saldo anterior + entradas + transferências recebidas − transferências enviadas − baixas manuais`

`variação ajustada = saldo atual − saldo esperado após baixas`

`consumo observado = baixas manuais + máximo(0, −variação ajustada)`

Assim, 10 caixas com 10 chapas somam 100; na contagem seguinte, 9 caixas e 5 avulsas somam 95, indicando 5 chapas de saída observada. Não se somam novamente as 10 chapas nominais da caixa aberta. Uma variação positiva permanece identificada como ajuste/entrada adicional e não vira consumo negativo. A redução observada não identifica por si só venda, quebra ou outro motivo.

A tela mostra quantidades, média, frequência, agrupamento por tipo/cor/espessura, ranking de maior e menor saída e intervalos detalhados. A média é `chapas observadas ÷ dias de calendário comparáveis por local`, em **chapas/local/dia**; o denominador de dias não é multiplicado pela quantidade de SKUs. A frequência é a proporção de comparações locais válidas que apresentam saída. Sem duas contagens confiáveis, mostra **Sem base**. Quando há dias sem inventário, apresenta o intervalo e sua média, sem atribuir saídas a dias que não foram contados. Caixas não localizadas ou evidências incompletas fazem o intervalo ser desconsiderado.

`consumption.js` e `tests/consumption.mjs` cobrem o exemplo 100→95, entradas, transferências, baixas únicas, ajustes, lacunas, filtros múltiplos, dimensões, rankings e preservação histórica.

## XLSX da conferência e etiquetas em lote

Na conferência concluída, **Exportar conferência XLSX** gera abas de resumo, caixas, avulsas, totais por vidro/local, ocorrências e consumo do intervalo, incluindo horários, duração e autoria. O arquivo usa os dados históricos daquele inventário. Códigos completos e textos são preservados; texto semelhante a fórmula permanece texto. Conferências legadas sem snapshot utilizam os grupos gravados com aviso, sem reconstruir caixas a partir de saldos atuais. Nenhum arquivo binário é salvo no Supabase.

Em **Itens**, selecione as caixas e use **Imprimir etiquetas selecionadas**. A janela consulta o cadastro atual e monta uma etiqueta de **100 × 60 mm por página**, com logo, data de entrada, QR e código de barras integrais. Caixas abertas, sem saldo ou não localizadas não entram na seleção; caixas fechadas em conferência podem ser impressas. A impressão não realiza baixa nem altera quantidades. O mesmo ajuste de papel 100 × 60 mm, escala real e margens zero da impressão individual vale para o lote; a confirmação do equipamento físico continua necessária.

`inventory-export.js` e `tests/inventory-export.mjs` verificam o XLSX real por escrita/leitura com a biblioteca local. O QA DOM verifica o fluxo, a duração, a impressão em lote, a preservação dos códigos e as exportações.

## Tabelas no desktop e no celular

As tabelas mantêm larguras mínimas para descrições, códigos, datas e ações; cabeçalhos podem quebrar entre palavras, enquanto números permanecem alinhados e sem quebras internas. Tabelas largas usam rolagem horizontal dentro do próprio bloco, sem comprimir as descrições em poucas letras. A região de rolagem também pode receber foco pelo teclado. O espaçamento das células e das ações foi compactado, preservando alvos de toque no celular e as cores dos temas.

Na comparação de caixas abertas e avulsas, os cinco campos são vidro, caixas abertas/a confirmar, chapas em caixas, avulsas e diferença em chapas. A observação sobre a origem aparece uma única vez abaixo da tabela, em vez de se repetir em cada linha. Os títulos completos continuam disponíveis nos cabeçalhos e os valores e cálculos permanecem iguais. O QA verifica estrutura acessível, texto integral e preservação das quantidades; dimensões renderizadas em aparelhos reais dependem da conferência visual.


## Gerenciamento das opções de cadastro

Os seletores usam exclusivamente as opções persistidas no catálogo, incluindo os valores iniciais já cadastrados. Uma opção excluída não reaparece por uma lista fixa do frontend. Adicionar opções continua disponível aos perfis já autorizados; **× Excluir opção** é restrito ao nível gerencial.

As opções em uso por caixas, avulsas, regras de reposição, movimentações ou conferências ficam identificadas como **Em uso** e não podem ser removidas. O servidor repete a verificação na mesma transação da exclusão, considerando equivalências de caixa, espaços, Unicode e espessura numérica. Referências históricas, inclusive de itens encerrados, continuam protegidas. Logs isolados de criação/alteração não bloqueiam uma opção sem uso.

A exclusão exige motivo, confirmação e versão atual. Grafias equivalentes antigas são removidas juntas e ficam preservadas no log. É possível cadastrar uma opção novamente de forma explícita; um reenvio da exclusão anterior não apaga o novo cadastro. Não são alterados saldos por uma mudança no catálogo.

`sql/catalog-item-management.sql` contém a atualização das funções existentes, sem criar outras tabelas ou alterar perfis. Os testes SQL/DOM cobrem permissões, opções em uso, nomes equivalentes, reenvio, versão antiga e exclusão de caixas movimentadas preservando saldos/histórico.
