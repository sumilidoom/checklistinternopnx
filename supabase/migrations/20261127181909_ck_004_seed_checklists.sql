-- =====================================================================
-- 004 - Carga inicial: setores, checklists e perguntas
-- Janelas de horário e dias são valores iniciais: ajuste no Admin.
-- Valores marcados "(confirmar)" no documento serão validados pela Qualidade.
-- Pode rodar mais de uma vez: não duplica.
-- =====================================================================

insert into ck_setores (codigo, nome) values
  ('producao',   'Produção'),
  ('qualidade',  'Qualidade'),
  ('manutencao', 'Manutenção'),
  ('limpeza',    'Limpeza')
on conflict (codigo) do nothing;

-- dias_semana: 0=dom 1=seg 2=ter 3=qua 4=qui 5=sex 6=sáb
insert into ck_checklists (setor_id, nome, frequencia, janela_inicio, janela_fim, dias_semana, ordem)
select s.id, v.nome, v.freq, v.ini::time, v.fim::time, v.dias::smallint[], v.ordem
  from (values
    ('producao',   'Início do turno',         'diario',  '05:30', '08:00', '{1,2,3,4,5,6}', 1),
    ('producao',   'Durante e fim do turno',  'diario',  '12:00', '18:00', '{1,2,3,4,5,6}', 2),
    ('qualidade',  'Diário',                  'diario',  '07:00', '11:00', '{1,2,3,4,5,6}', 1),
    ('qualidade',  'Semanal',                 'semanal', '08:00', '17:00', '{5}',           2),
    ('manutencao', 'Diário',                  'diario',  '07:00', '10:00', '{1,2,3,4,5,6}', 1),
    ('manutencao', 'Semanal',                 'semanal', '08:00', '17:00', '{5}',           2),
    ('limpeza',    'Diário',                  'diario',  '06:00', '18:00', '{1,2,3,4,5,6}', 1),
    ('limpeza',    'Semanal',                 'semanal', '08:00', '17:00', '{6}',           2)
  ) as v(codigo, nome, freq, ini, fim, dias, ordem)
  join ck_setores s on s.codigo = v.codigo
 where not exists (select 1 from ck_checklists c where c.setor_id = s.id and c.nome = v.nome);

-- Colunas: setor, checklist, ordem, texto, como conferir, tipo, unidade, mín, máx,
--          texto do padrão, peso, crítico, permite "não usamos", foto
insert into ck_perguntas (checklist_id, ordem, texto, como_conferir, tipo, unidade, valor_min, valor_max,
                          texto_padrao, peso, critico, permite_na, foto_obrigatoria, mostra_pendencias)
select c.id, v.ordem, v.texto, v.como, v.tipo, v.unid, v.vmin, v.vmax, v.padrao, v.peso, v.crit, v.na,
       v.foto, v.pend
  from (values
  -- ---------------- PRODUÇÃO – Início do turno ----------------
  ('producao','Início do turno', 1, 'A equipe do turno está completa? Quantas pessoas faltaram?', 'Conte as pessoas presentes.', 'informativo', 'pessoas', null::numeric, null::numeric, null, 1, false, false, 'nunca', false),
  ('producao','Início do turno', 2, 'Todos estão de farda, touca, sem brinco, anel ou relógio e com unhas curtas?', 'Olhe cada pessoa na entrada.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('producao','Início do turno', 3, 'Todos estão em condição de saúde para mexer com alimento?', 'Ninguém com ferida aberta, gripe forte ou diarreia.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('producao','Início do turno', 4, 'A área foi entregue limpa pela equipe de limpeza?', 'Confirme antes de ligar as máquinas.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('producao','Início do turno', 5, 'Os ingredientes da produção de hoje estão separados, com etiqueta e na validade?', 'Usar primeiro o que vence primeiro.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('producao','Início do turno', 6, 'A pesagem está seguindo a receita?', 'Confira uma receita na balança.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('producao','Início do turno', 7, 'As máquinas do setor estão funcionando, com proteções e botão de emergência OK?', 'Ande pelo setor e teste os botões.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),

  -- ---------------- PRODUÇÃO – Durante e fim do turno ----------------
  ('producao','Durante e fim do turno', 1, 'Temperatura do túnel de congelamento', 'Leia o visor do túnel e tire foto.', 'numero', '°C', null, -30, 'Precisa estar em -30 °C ou mais frio', 3, true, false, 'sempre', false),
  ('producao','Durante e fim do turno', 2, 'O produto pronto está indo direto para o congelamento, sem ficar esperando fora?', 'Nada parado em temperatura ambiente.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('producao','Durante e fim do turno', 3, 'O lote e a validade estão saindo certos na embalagem?', 'Tire foto de uma embalagem.', 'ok_problema', null, null, null, null, 3, true, false, 'sempre', false),
  ('producao','Durante e fim do turno', 4, 'As embalagens estão bem fechadas e com o rótulo do produto certo?', 'Confira algumas embalagens.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('producao','Durante e fim do turno', 5, 'O peso do produto está dentro do padrão?', 'Pese 5 unidades e compare com a ficha do produto.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('producao','Durante e fim do turno', 6, 'Perdas do turno', 'Some o que foi descartado.', 'informativo', 'kg', null, null, null, 1, false, false, 'nunca', false),
  ('producao','Durante e fim do turno', 7, 'Quanto da produção planejada foi feita?', 'Compare com a ordem de produção.', 'informativo', '%', null, null, null, 1, false, false, 'nunca', false),
  ('producao','Durante e fim do turno', 8, 'O turno foi sem acidente e sem quase acidente?', 'Se teve, descreva o que aconteceu.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('producao','Durante e fim do turno', 9, 'As pendências foram passadas para o próximo turno?', 'Anote o que ficou.', 'ok_problema', null, null, null, null, 1, false, false, 'se_problema', false),

  -- ---------------- QUALIDADE – Diário ----------------
  ('qualidade','Diário', 1, 'Temperatura da Câmara 1 (congelados)', 'Leia o termômetro da câmara e tire foto do visor.', 'numero', '°C', null, -18, 'Precisa estar em -18 °C ou mais frio', 3, true, false, 'sempre', false),
  ('qualidade','Diário', 2, 'Temperatura da Câmara 2 (resfriados)', 'Leia o termômetro da câmara e tire foto do visor.', 'numero', '°C', 0, 5, 'Precisa estar entre 0 °C e 5 °C', 3, true, false, 'sempre', false),
  ('qualidade','Diário', 3, 'A matéria-prima que chegou hoje foi conferida?', 'Temperatura, embalagem, validade e laudo.', 'ok_problema', null, null, null, null, 3, true, true, 'se_problema', false),
  ('qualidade','Diário', 4, 'A primeira produção de cada linha foi aprovada?', 'Foto do primeiro produto do dia.', 'ok_problema', null, null, null, null, 2, false, false, 'sempre', false),
  ('qualidade','Diário', 5, 'Os produtos com leite, ovo ou outro alergênico estão separados e identificados?', 'Olhe o estoque e a produção.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('qualidade','Diário', 6, 'A área está sem nenhum sinal de praga?', 'Inseto, rato, fezes ou armadilha mexida.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('qualidade','Diário', 7, 'Cloro da água', 'Faça o teste com o kit.', 'numero', 'mg/L', 0.2, 2.0, 'Precisa estar entre 0,2 e 2,0 mg/L', 3, true, false, 'se_problema', false),
  ('qualidade','Diário', 8, 'O produto com defeito está separado com a placa "NÃO USAR"?', 'Olhe a área de separação.', 'ok_problema', null, null, null, null, 2, false, false, 'sempre', false),
  ('qualidade','Diário', 9, 'A área está sem risco de corpo estranho?', 'Vidro, plástico duro ou lâmina quebrada.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('qualidade','Diário',10, 'Os lotes de ontem foram liberados antes de ir para a expedição?', 'Confira a liberação de cada lote.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('qualidade','Diário',11, 'As planilhas do dia estão preenchidas?', 'Temperaturas e higienização.', 'ok_problema', null, null, null, null, 1, false, false, 'se_problema', false),
  ('qualidade','Diário',12, 'A amostra de cada lote foi guardada?', 'Contraprova na câmara.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),

  -- ---------------- QUALIDADE – Semanal ----------------
  ('qualidade','Semanal', 1, 'Termômetros e balanças estão com calibração em dia?', 'Confira etiquetas e certificados.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('qualidade','Semanal', 2, 'Os rótulos conferem com a ficha técnica?', 'Compare alguns produtos por amostragem.', 'ok_problema', null, null, null, null, 2, false, false, 'sempre', false),
  ('qualidade','Semanal', 3, 'As reclamações de clientes da semana foram registradas e respondidas?', 'Confira o registro de reclamações.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),

  -- ---------------- MANUTENÇÃO – Diário ----------------
  ('manutencao','Diário', 1, 'Todas as máquinas principais estão funcionando?', 'Se não, descreva qual está parada.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('manutencao','Diário', 2, 'As portas das câmaras estão fechando bem, com borracha boa e alarme funcionando?', 'Teste o fechamento e o alarme.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('manutencao','Diário', 3, 'Os botões de emergência e as proteções das máquinas estão funcionando?', 'Aperte e teste.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('manutencao','Diário', 4, 'Os painéis elétricos estão fechados e sem fio solto ou gambiarra?', 'Olhe cada painel.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('manutencao','Diário', 5, 'O gás está sem cheiro e sem vazamento, com abastecimento OK?', 'Forno e central de gás.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('manutencao','Diário', 6, 'Os motores e compressores das câmaras estão sem barulho estranho e sem vazamento?', 'Escute e olhe.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('manutencao','Diário', 7, 'A fábrica está sem vazamento de água, óleo ou ar?', 'Ande pela fábrica.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('manutencao','Diário', 8, 'As ferramentas foram conferidas e nada ficou esquecido nas máquinas?', 'Conte as ferramentas no fim do dia.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('manutencao','Diário', 9, 'A lubrificação foi feita com produto próprio para alimento?', 'Confira o produto usado.', 'ok_problema', null, null, null, null, 2, false, true, 'se_problema', false),
  ('manutencao','Diário',10, 'As pendências enviadas para a Manutenção estão dentro do prazo?', 'Veja a lista de pendências abertas logo abaixo.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', true),

  -- ---------------- MANUTENÇÃO – Semanal ----------------
  ('manutencao','Semanal', 1, 'Quanto das manutenções preventivas da semana foi feito?', 'Compare o feito com o planejado da semana.', 'numero', '%', 90, null, 'Precisa ser 90% ou mais', 2, false, false, 'se_problema', false),
  ('manutencao','Semanal', 2, 'As luminárias têm proteção e as telas das janelas estão inteiras?', 'Olhe luminárias e janelas de cada área.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('manutencao','Semanal', 3, 'Tem peça de reposição para as máquinas principais (correias, resistências etc.)?', 'Confira o estoque de peças.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),

  -- ---------------- LIMPEZA – Diário ----------------
  ('limpeza','Diário', 1, 'A área de produção foi limpa e entregue antes do início?', 'Tire foto da área pronta.', 'ok_problema', null, null, null, null, 3, true, false, 'sempre', false),
  ('limpeza','Diário', 2, 'As máquinas e bancadas foram limpas depois da produção?', 'Foto de uma máquina.', 'ok_problema', null, null, null, null, 3, true, false, 'sempre', false),
  ('limpeza','Diário', 3, 'Os pisos e ralos estão limpos e com tampa?', 'Olhe cada ralo.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Diário', 4, 'Os produtos de limpeza estão com rótulo, diluídos certo e longe dos alimentos?', 'Confira o rótulo e onde estão guardados.', 'ok_problema', null, null, null, null, 3, true, false, 'se_problema', false),
  ('limpeza','Diário', 5, 'O material de limpeza está separado por cor, área suja x área limpa?', 'Vassouras, rodos e panos.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Diário', 6, 'As lixeiras estão com tampa e o lixo foi retirado?', 'Olhe as lixeiras de cada área.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Diário', 7, 'As câmaras estão sem gelo acumulado e sem sujeira no chão?', 'Entre em cada câmara.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Diário', 8, 'Banheiros e vestiários estão limpos, com sabão, papel e álcool?', 'Entre em cada banheiro e vestiário.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Diário', 9, 'As pias de lavar as mãos estão abastecidas?', 'Sabonete, papel e álcool.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Diário',10, 'A área externa e o lixo de fora estão limpos?', 'Dê uma volta do lado de fora.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Diário',11, 'O piso molhado está sinalizado com placa?', 'Segurança contra queda.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Diário',12, 'Tem produto de limpeza suficiente para amanhã?', 'Confira o estoque de produtos.', 'ok_problema', null, null, null, null, 1, false, false, 'se_problema', false),

  -- ---------------- LIMPEZA – Semanal ----------------
  ('limpeza','Semanal', 1, 'Paredes, teto e exaustores estão sem sujeira ou mofo?', 'Olhe paredes, teto e exaustores de cada área.', 'ok_problema', null, null, null, null, 2, false, false, 'se_problema', false),
  ('limpeza','Semanal', 2, 'A limpeza das superfícies que tocam o alimento foi verificada (lanterna ou teste ATP)?', 'Passe a lanterna ou faça o teste nas superfícies.', 'ok_problema', null, null, null, null, 3, true, false, 'sempre', false)
  ) as v(codigo, checklist, ordem, texto, como, tipo, unid, vmin, vmax, padrao, peso, crit, na, foto, pend)
  join ck_setores s on s.codigo = v.codigo
  join ck_checklists c on c.setor_id = s.id and c.nome = v.checklist
 where not exists (select 1 from ck_perguntas q where q.checklist_id = c.id and q.ordem = v.ordem);

-- a carga inicial não conta como edição
update ck_checklists c set versao = 1
 where not exists (select 1 from ck_execucoes e where e.checklist_id = c.id);
