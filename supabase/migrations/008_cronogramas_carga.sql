-- =====================================================================
-- 008 - Carga inicial do Cronograma (exemplos EDITÁVEIS; frequências a confirmar)
-- e perguntas automáticas nos checklists diários de Limpeza e Manutenção.
-- Pode rodar mais de uma vez: não duplica.
-- =====================================================================

insert into ck_equipamentos (nome, tipo, setor_id, local)
select v.nome, v.tipo, ck_setor_por_codigo(v.setor), null
  from (values
    ('Girofreezer', 'maquina', 'producao'),
    ('Câmaras de congelados', 'area', 'producao'),
    ('Túnel de congelamento', 'maquina', 'producao'),
    ('Câmaras de fermentação', 'area', 'producao'),
    ('Forno', 'maquina', 'producao'),
    ('Coifas e exaustores', 'area', 'producao'),
    ('Forros, paredes altas e luminárias', 'area', 'producao'),
    ('Prateleiras e estruturas das câmaras', 'area', 'producao'),
    ('Carrinhos, racks e assadeiras', 'area', 'producao'),
    ('Caixa d''água e reservatórios', 'area', 'manutencao'),
    ('Masseira', 'maquina', 'producao'),
    ('Divisoras e modeladoras', 'maquina', 'producao'),
    ('Compressores de refrigeração', 'maquina', 'manutencao'),
    ('Seladoras e embaladoras', 'maquina', 'producao'),
    ('Compressor de ar', 'maquina', 'manutencao'),
    ('Painéis elétricos', 'area', 'manutencao')
  ) as v(nome, tipo, setor)
 where not exists (select 1 from ck_equipamentos e where lower(e.nome) = lower(v.nome));

-- tarefas (as datas de início são espalhadas na primeira quinzena para não cair tudo no mesmo dia)
insert into ck_tarefas (equipamento_id, tipo, titulo, passos, produtos_epi, frequencia, data_inicio, tolerancia_dias,
                        setor_executor_id, para_maquina, terceirizada, exige_verificacao, tempo_estimado_min)
select e.id, v.tipo, v.titulo, v.passos::jsonb, v.produtos, v.freq, ck_hoje() + v.dia, v.tol,
       ck_setor_por_codigo(v.executor), v.para, v.terc, v.verif, v.minutos
  from (values
  -- LIMPEZA PROGRAMADA
  ('Girofreezer', 'limpeza', 'Degelo, limpeza e sanitização da esteira e estrutura',
   '["Desligar e bloquear a máquina","Fazer o degelo completo","Retirar resíduos da esteira e da estrutura","Lavar com detergente","Enxaguar","Aplicar sanitizante","Secar e religar"]',
   'Detergente neutro e sanitizante (diluição conforme rótulo). Luva, bota, avental e óculos.', 'semanal', 0, 1, 'limpeza', true, false, true, 120),
  ('Câmaras de congelados', 'limpeza', 'Degelo e limpeza completa das câmaras',
   '["Transferir os produtos para outra câmara","Desligar e fazer o degelo","Limpar piso, paredes e teto","Sanitizar","Religar e conferir a temperatura antes de voltar os produtos"]',
   'Detergente e sanitizante. Roupa térmica, luva e bota.', 'mensal', 2, 3, 'limpeza', false, false, true, 240),
  ('Túnel de congelamento', 'limpeza', 'Degelo e limpeza completa do túnel',
   '["Desligar e fazer o degelo","Limpar piso, paredes e esteira","Sanitizar","Religar"]',
   'Detergente e sanitizante. Roupa térmica, luva e bota.', 'mensal', 3, 3, 'limpeza', true, false, true, 180),
  ('Câmaras de fermentação', 'limpeza', 'Limpeza profunda das câmaras de fermentação',
   '["Retirar carrinhos e racks","Limpar paredes, piso e bandejas de água","Sanitizar","Secar"]',
   'Detergente e sanitizante. Luva e bota.', 'semanal', 1, 1, 'limpeza', false, false, false, 60),
  ('Forno', 'limpeza', 'Limpeza profunda interna (câmara, esteira e dutos)',
   '["Desligar e esperar esfriar","Retirar resíduos da câmara e da esteira","Limpar os dutos","Conferir vedação","Religar e testar"]',
   'Desengordurante próprio para forno. Luva térmica, óculos e máscara.', 'quinzenal', 4, 2, 'limpeza', true, false, false, 150),
  ('Coifas e exaustores', 'limpeza', 'Limpeza de coifas e exaustores',
   '["Desligar exaustores","Retirar e lavar os filtros","Limpar a coifa por dentro e por fora","Recolocar os filtros"]',
   'Desengordurante. Luva, óculos e escada segura.', 'mensal', 5, 3, 'limpeza', false, false, false, 90),
  ('Forros, paredes altas e luminárias', 'limpeza', 'Limpeza de forros, paredes altas e luminárias',
   '["Proteger as bancadas e equipamentos","Limpar forro e paredes altas","Limpar luminárias e conferir as proteções","Retirar a proteção das bancadas"]',
   'Detergente neutro. Luva, óculos e escada/plataforma segura.', 'mensal', 6, 3, 'limpeza', false, false, false, 120),
  ('Prateleiras e estruturas das câmaras', 'limpeza', 'Limpeza das prateleiras e estruturas das câmaras',
   '["Retirar os produtos da prateleira","Lavar e sanitizar a estrutura","Secar e recolocar os produtos"]',
   'Detergente e sanitizante. Roupa térmica e luva.', 'mensal', 7, 3, 'limpeza', false, false, false, 90),
  ('Carrinhos, racks e assadeiras', 'limpeza', 'Limpeza profunda de carrinhos, racks e assadeiras',
   '["Separar os itens sujos","Lavar e desincrustar","Sanitizar","Secar e guardar"]',
   'Desengordurante e sanitizante. Luva e avental.', 'semanal', 2, 1, 'limpeza', false, false, false, 120),
  ('Caixa d''água e reservatórios', 'limpeza', 'Limpeza e desinfecção da caixa d''água e reservatórios',
   '["Agendar a empresa","Acompanhar o serviço","Receber e anexar o certificado"]',
   'Serviço da empresa terceirizada.', 'semestral', 8, 7, 'limpeza', false, true, true, 240),
  -- MANUTENÇÃO PREVENTIVA
  ('Girofreezer', 'preventiva', 'Preventiva da esteira, motores e rolamentos',
   '["Bloquear a máquina","Conferir tensão e desgaste da esteira","Verificar motores","Lubrificar rolamentos com produto próprio para alimento","Testar funcionamento"]',
   'Graxa própria para alimento. Luva e óculos.', 'mensal', 9, 3, 'manutencao', true, false, false, 120),
  ('Masseira', 'preventiva', 'Lubrificação, correias e trava da grade',
   '["Bloquear a máquina","Conferir correias","Lubrificar pontos indicados","Testar a trava da grade e o botão de emergência"]',
   'Lubrificante próprio para alimento. Luva.', 'mensal', 10, 3, 'manutencao', true, false, false, 60),
  ('Divisoras e modeladoras', 'preventiva', 'Rolos, lâminas e ajustes',
   '["Bloquear a máquina","Conferir rolos e lâminas","Ajustar regulagens","Testar com massa"]',
   'Luva anticorte.', 'quinzenal', 3, 2, 'manutencao', true, false, false, 60),
  ('Forno', 'preventiva', 'Queimadores, vedação e esteira',
   '["Conferir queimadores e chama","Conferir vedação das portas","Conferir esteira e tração","Testar"]',
   'Luva térmica e óculos.', 'mensal', 11, 3, 'manutencao', true, false, false, 90),
  ('Câmaras de congelados', 'preventiva', 'Condensadores, evaporadores e borrachas das portas',
   '["Limpar condensadores","Conferir evaporadores","Conferir borrachas e fechamento das portas","Testar alarme"]',
   'Luva e roupa térmica.', 'mensal', 12, 3, 'manutencao', false, false, false, 90),
  ('Túnel de congelamento', 'preventiva', 'Condensadores, evaporadores e borrachas das portas',
   '["Limpar condensadores","Conferir evaporadores","Conferir borrachas e fechamento das portas"]',
   'Luva e roupa térmica.', 'mensal', 12, 3, 'manutencao', true, false, false, 90),
  ('Compressores de refrigeração', 'preventiva', 'Pressão e gás dos compressores',
   '["Agendar a empresa","Acompanhar as medições","Receber e anexar o laudo"]',
   'Serviço da empresa terceirizada.', 'trimestral', 13, 7, 'manutencao', false, true, false, 120),
  ('Seladoras e embaladoras', 'preventiva', 'Resistências e teflon',
   '["Desligar e esfriar","Conferir resistências","Trocar teflon se gasto","Testar selagem"]',
   'Luva térmica.', 'mensal', 4, 3, 'manutencao', true, false, false, 45),
  ('Compressor de ar', 'preventiva', 'Dreno e filtros',
   '["Drenar o reservatório","Conferir e limpar filtros","Conferir pressão"]',
   'Luva e protetor auricular.', 'mensal', 5, 3, 'manutencao', false, false, false, 30),
  ('Painéis elétricos', 'preventiva', 'Reaperto e inspeção dos painéis elétricos',
   '["Desenergizar com bloqueio","Reapertar conexões","Inspecionar aquecimento e fios","Fechar e identificar o painel"]',
   'Luva isolante, óculos e ferramentas isoladas. Só eletricista habilitado.', 'semestral', 14, 7, 'manutencao', false, false, false, 180)
  ) as v(equip, tipo, titulo, passos, produtos, freq, dia, tol, executor, para, terc, verif, minutos)
  join ck_equipamentos e on lower(e.nome) = lower(v.equip)
 where not exists (select 1 from ck_tarefas t where t.equipamento_id = e.id and t.titulo = v.titulo);

-- gera a agenda das tarefas novas
select ck_cr_gerar(t.id, true) from ck_tarefas t
 where not exists (select 1 from ck_ocorrencias o where o.tarefa_id = t.id);

-- perguntas automáticas nos checklists diários
insert into ck_perguntas (checklist_id, ordem, texto, como_conferir, tipo, peso, critico, permite_na, foto_obrigatoria, automatica)
select c.id, (select coalesce(max(ordem), 0) + 1 from ck_perguntas q where q.checklist_id = c.id),
       v.texto, 'O sistema confere sozinho no Cronograma.', 'ok_problema', 2, false, false, 'nunca', v.auto
  from (values
    ('limpeza', 'As limpezas programadas estão em dia?', 'cr_limpeza'),
    ('manutencao', 'As preventivas programadas estão em dia?', 'cr_preventiva')
  ) as v(setor, texto, auto)
  join ck_checklists c on c.setor_id = ck_setor_por_codigo(v.setor) and c.nome = 'Diário'
 where not exists (select 1 from ck_perguntas q where q.checklist_id = c.id and q.automatica = v.auto);

-- sai do checklist semanal da Manutenção a pergunta manual de % de preventivas
update ck_perguntas q set ativo = false
  from ck_checklists c
 where c.id = q.checklist_id and c.setor_id = ck_setor_por_codigo('manutencao') and c.nome = 'Semanal'
   and q.texto like 'Quanto das manutenções preventivas%' and q.ativo;
