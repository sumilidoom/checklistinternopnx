-- =====================================================================
-- 017 - Inspeção da Qualidade: módulos do "Checklist Qualidade Pannemix"
--
-- Os 5 módulos substituem os 4 aspectos iniciais (Limpeza, Organização, Manutenção, Produção):
--   Higienização | BPF e pessoas | Pragas | Recebimento/estoque | Cadeia fria
-- Cada módulo tem "quando / onde" (ck_aspectos.quando_onde) e as perguntas vêm do campo "O que verificar".
--
-- Limpeza do que existia: as perguntas e aspectos antigos da inspeção são APAGADOS quando nunca foram
-- respondidos e apenas DESATIVADOS quando já têm resposta (o histórico de inspeções enviadas fica intacto).
-- Os checklists antigos do setor Qualidade (Diário e Semanal) são desativados, nunca apagados.
-- Pode rodar mais de uma vez.
-- =====================================================================

alter table ck_aspectos add column if not exists quando_onde text;

-- ---------------------------------------------------------------------
-- 1) Limpa as perguntas e os aspectos antigos da inspeção
-- ---------------------------------------------------------------------
delete from ck_perguntas p using ck_checklists c
 where c.id = p.checklist_id and c.tipo = 'inspecao'
   and p.aspecto_id in (select id from ck_aspectos where codigo in ('limpeza', 'organizacao', 'manutencao', 'producao'))
   and not exists (select 1 from ck_respostas r where r.pergunta_id = p.id);

update ck_perguntas p set ativo = false
  from ck_checklists c
 where c.id = p.checklist_id and c.tipo = 'inspecao'
   and p.aspecto_id in (select id from ck_aspectos where codigo in ('limpeza', 'organizacao', 'manutencao', 'producao'));

delete from ck_aspectos a
 where a.codigo in ('limpeza', 'organizacao', 'manutencao', 'producao')
   and not exists (select 1 from ck_perguntas  x where x.aspecto_id = a.id)
   and not exists (select 1 from ck_respostas  x where x.aspecto_id = a.id)
   and not exists (select 1 from ck_pendencias x where x.aspecto_id = a.id)
   and not exists (select 1 from ck_execucao_aspectos x where x.aspecto_id = a.id);
update ck_aspectos set ativo = false where codigo in ('limpeza', 'organizacao', 'manutencao', 'producao');

-- ---------------------------------------------------------------------
-- 2) Os 5 módulos (quem resolve por padrão é ajustável no Admin)
-- ---------------------------------------------------------------------
insert into ck_aspectos (codigo, nome, ordem, setor_responsavel_id, quando_onde) values
  ('higienizacao',        'Higienização',        1, ck_setor_por_codigo('limpeza'),    'Antes de liberar cada área e rondas.'),
  ('bpf-pessoas',         'BPF e pessoas',       2, ck_setor_por_codigo('producao'),   'Início e durante a produção.'),
  ('pragas',              'Pragas',              3, ck_setor_por_codigo('limpeza'),    'Diariamente.'),
  ('recebimento-estoque', 'Recebimento/estoque', 4, ck_setor_por_codigo('producao'),   'No recebimento e inspeção diária.'),
  ('cadeia-fria',         'Cadeia fria',         5, ck_setor_por_codigo('manutencao'), 'Câmaras.')
on conflict (codigo) do update
  set nome = excluded.nome, ordem = excluded.ordem, setor_responsavel_id = excluded.setor_responsavel_id,
      quando_onde = excluded.quando_onde, ativo = true;

update ck_checklists
   set descricao = 'Avalie os 5 módulos da área escolhida: Higienização, BPF e pessoas, Pragas, Recebimento/estoque e Cadeia fria.',
       atualizado_em = now()
 where tipo = 'inspecao' and nome = 'Inspeção das áreas';

-- ---------------------------------------------------------------------
-- 3) Perguntas, a partir de "O que verificar" de cada módulo
--    módulo, ordem, texto, como conferir, tipo, unidade, mín, máx, texto do padrão, peso, crítico, foto, áreas (vazio = todas)
--    Todas aceitam "Não se aplica". Temperaturas: valores provisórios, a Qualidade confirma.
-- ---------------------------------------------------------------------
insert into ck_perguntas (checklist_id, aspecto_id, area_ids, ordem, bloco, texto, como_conferir, tipo, unidade,
                          valor_min, valor_max, texto_padrao, peso, critico, permite_na, foto_obrigatoria)
select ck.id, a.id,
       case when v.areas is null then null else array(select id from ck_areas where codigo = any(string_to_array(v.areas, ','))) end,
       v.ordem::int, a.nome, v.texto, v.como, v.tipo, v.unid, v.vmin::numeric, v.vmax::numeric, v.padrao,
       v.peso::smallint, v.crit::boolean, true, v.foto
  from (values
    -- ---------------- HIGIENIZAÇÃO ----------------
    ('higienizacao', 101, 'A área, os pisos e as bancadas estão visivelmente limpos?', 'Olhe pisos, cantos, bancadas e embaixo dos equipamentos.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('higienizacao', 102, 'Equipamentos, utensílios e superfícies estão limpos e higienizados?', 'Veja principalmente as partes que encostam no alimento.', 'ok_problema', null, null, null, null, 3, false, 'se_problema', null),
    ('higienizacao', 103, 'Não há resíduos, água parada ou condensação?', 'Olhe ralos, piso, teto e tubulações.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('higienizacao', 104, 'Telas, portas e ralos estão limpos?', 'Sem sujeira acumulada nem mau cheiro.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('higienizacao', 105, 'Os produtos químicos estão identificados e afastados dos alimentos?', 'Rótulo legível e guardados em local próprio, longe de alimentos e embalagens.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    -- ---------------- BPF E PESSOAS ----------------
    ('bpf-pessoas', 201, 'Uniforme completo e proteção de cabelos e barba conforme a regra?', 'Touca ou rede e protetor de barba cobrindo tudo.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('bpf-pessoas', 202, 'Unhas e adornos estão de acordo com a regra aprovada?', 'Sem brinco, anel, relógio ou pulseira; unhas curtas e limpas, conforme a regra.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('bpf-pessoas', 203, 'As mãos estão higienizadas (ao entrar e durante o trabalho)?', 'Observe a lavagem e a antissepsia na entrada e depois de sujar as mãos.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('bpf-pessoas', 204, 'A conduta das pessoas segue as regras?', 'Sem comer, fumar, mascar ou usar celular na área.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('bpf-pessoas', 205, 'Visitantes e terceiros estão seguindo as regras?', 'Uniforme, higiene e circulação conforme a regra.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    -- ---------------- PRAGAS ----------------
    ('pragas', 301, 'Não há insetos, roedores ou vestígios (fezes, roídos, ninhos)?', 'Se encontrar, tire foto e diga em que local da área foi.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('pragas', 302, 'Os dispositivos de controle (armadilhas, iscas, luminosos) estão íntegros e identificados?', 'Estão no lugar, numerados e sem danos?', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('pragas', 303, 'Telas, portas e ralos estão íntegros e protegidos?', 'Sem furos nem frestas, ralos fechados e portas vedando bem.', 'ok_problema', null, null, null, null, 3, false, 'se_problema', null),
    ('pragas', 304, 'Resíduos e pontos de entrada estão sem risco de atrair pragas?', 'Lixo tampado e retirado, sem restos de alimento nem água parada perto das entradas.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    -- ---------------- RECEBIMENTO / ESTOQUE ----------------
    ('recebimento-estoque', 401, 'As embalagens estão íntegras?', 'Sem rasgos, amassados, furos ou vazamentos.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('recebimento-estoque', 402, 'Lote e validade estão visíveis e dentro do prazo?', 'Confira alguns produtos ao acaso.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('recebimento-estoque', 403, 'Não há sinal de infestação nos produtos?', 'Insetos, teias, roídos ou farelo suspeito.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('recebimento-estoque', 404, 'Não há umidade nem mofo nos produtos e no local?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('recebimento-estoque', 405, 'Os produtos estão identificados (nome, lote e validade)?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('recebimento-estoque', 406, 'Há segregação correta (matéria-prima, produto pronto, alérgenos, embalagens e químicos separados)?', null, 'ok_problema', null, null, null, null, 3, false, 'se_problema', null),
    ('recebimento-estoque', 407, 'O FEFO está sendo respeitado (primeiro que vence, primeiro que sai)?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('recebimento-estoque', 408, 'Não há produtos vencidos ou fora de condição misturados com os bons?', 'Vencido ou impróprio precisa estar separado e identificado.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', null),
    ('recebimento-estoque', 409, 'As câmaras e locais de estoque estão em boa condição?', 'Limpos, organizados, sem gelo em excesso nem condensação.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    -- ---------------- CADEIA FRIA ----------------
    ('cadeia-fria', 501, 'Temperatura da câmara de congelados', 'Leia o termômetro da câmara e tire foto do visor.', 'numero', '°C', null, -18, 'Precisa estar em -18 °C ou mais frio', 3, true, 'sempre', null),
    ('cadeia-fria', 502, 'Temperatura da câmara de resfriados', 'Leia o termômetro da câmara e tire foto do visor.', 'numero', '°C', 0, 5, 'Precisa estar entre 0 °C e 5 °C', 3, true, 'sempre', null),
    ('cadeia-fria', 503, 'Os equipamentos de frio (câmaras e freezers) funcionam bem, com portas vedando e sem gelo em excesso?', null, 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('cadeia-fria', 504, 'Termômetros e instrumentos funcionam e estão calibrados?', 'Veja a etiqueta de calibração.', 'ok_problema', null, null, null, null, 2, false, 'se_problema', null),
    ('cadeia-fria', 505, 'O transporte refrigerado está em ordem (veículo limpo e temperatura adequada)?', 'Confira o veículo e a temperatura do produto na saída.', 'ok_problema', null, null, null, null, 3, true, 'se_problema', 'expedicao')
  ) as v(aspecto, ordem, texto, como, tipo, unid, vmin, vmax, padrao, peso, crit, foto, areas)
  join ck_aspectos a on a.codigo = v.aspecto
  cross join (select id from ck_checklists where tipo = 'inspecao' and nome = 'Inspeção das áreas' limit 1) ck
 where not exists (select 1 from ck_perguntas p where p.checklist_id = ck.id and p.texto = v.texto);

-- ---------------------------------------------------------------------
-- 4) Checklists antigos do setor Qualidade: desativados (o histórico fica)
-- ---------------------------------------------------------------------
update ck_checklists set ativo = false, atualizado_em = now()
 where tipo = 'checklist' and ativo and setor_id = ck_setor_por_codigo('qualidade');
