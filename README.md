# Checklist dos Gestores – Pannemix

App web (PWA, instalável no celular) para os gestores de Produção, Qualidade, Manutenção e
Limpeza preencherem checklists diários e semanais com respostas, fotos, áudio e pontuação.
Todo problema encontrado vira registro com responsável, prazo e solução.

- **Frontend:** HTML + JavaScript puro (sem etapa de build), hospedado no Cloudflare Pages.
- **Backend:** Supabase (Auth, Postgres com RLS, Storage, Edge Functions, pg_cron).
- **Offline:** respostas, fotos e áudios ficam no celular (IndexedDB) e sobem sozinhos quando a
  internet volta. O app abre sem internet (service worker).

## Estrutura

```
supabase/
  migrations/
    <versão>_ck_NNN_<nome>.sql  uma migração por arquivo, com o MESMO número de versão registrado
                                no projeto de produção (supabase_migrations.schema_migrations).
                                001 tabelas · 002 segurança/RLS/Storage · 003 regras · 004 carga inicial
                                006 desempenho · 007a–d cronogramas · 008 carga dos cronogramas
                                009 checklist automático · 011 questionários e painel · 012 pendências
                                013 push e storage · 014a–c áreas, aspectos e inspeção · 015/016 push no Vault
                                017 agendamento do push · 018 módulos da Inspeção
                                019 permissões fechadas (auditoria 21/12/2026)
                                020 ajustes da auditoria: avisos, push por aparelho, pendência avulsa, storage
  tests/database/            testes do banco (pgTAP): supabase test db
  functions/
    ck-admin-usuarios/       cria usuários e redefine PIN (só gerência)
    ck-push/                 envia as notificações push
tests/                       testes do app (Node): npm test
scripts/gerar-vapid.mjs      gera as chaves das notificações push
web/                         o app (pasta publicada no Cloudflare Pages)
  js/config.js               URL e chave do Supabase  <- preencher
```

Todas as tabelas usam o prefixo `ck_`, então o sistema pode ficar no mesmo projeto Supabase
de outros sistemas (ex.: `epi_*` do Estoque PI) sem conflito.

## Instalação

### 1. Banco de dados
Com o Supabase CLI ligado ao projeto (`supabase link`), rode `supabase db push`: as migrações
são aplicadas em ordem de versão. Os nomes dos arquivos seguem o histórico de produção, então em
produção o `db push` só aplica o que for novo. Para conferir antes: `supabase migration list`.
**Aplique as migrações antes de publicar o app.**

Ao criar uma migração nova pelo painel ou pelo MCP do Supabase, renomeie o arquivo do repositório
com a versão que ficou registrada em produção, para os dois históricos continuarem iguais.

### 2. Edge Functions
Com o [Supabase CLI](https://supabase.com/docs/guides/cli) instalado, na pasta do repositório:

```bash
supabase login
supabase link --project-ref <PROJETO>

# chaves para notificações push (rode uma vez e guarde)
npx web-push generate-vapid-keys

supabase secrets set VAPID_PUBLIC_KEY=<publica> VAPID_PRIVATE_KEY=<privada> VAPID_SUBJECT=mailto:ti@pannemix.com.br
supabase functions deploy ck-admin-usuarios
supabase functions deploy ck-push --no-verify-jwt
```

### 3. Agendamentos
Em **Database > Extensions**, ative `pg_cron` e `pg_net`. Os agendamentos são criados pelas migrações
`017` (envio do push, já com a URL do projeto de produção — troque se instalar em outro projeto) e
`020` (rotinas a cada 10 min, cronogramas de hora em hora e limpeza diária dos avisos).

### 4. Configurar o app
Edite `web/js/config.js`:
- `SUPABASE_URL` e `SUPABASE_ANON_KEY` (Project Settings > API)
- `VAPID_PUBLIC_KEY` (a chave pública gerada no passo 2)

### 5. Publicar no Cloudflare Pages
**Workers & Pages > Create > Pages > Connect to Git**, escolha este repositório e configure:
- Framework preset: **None**
- Build command: *(vazio)*
- Build output directory: **web**

A cada `git push` na `main`, o Cloudflare publica a nova versão. Ao mudar arquivos do app, troque o número de `VERSAO` em `web/sw.js`: é isso que faz os celulares baixarem a versão nova (o app recarrega sozinho, menos no meio de um checklist).

### 6. Primeiro usuário da gerência
1. No Supabase, **Authentication > Users > Add user**, com e-mail e senha, marcando
   *Auto Confirm User*.
2. No SQL Editor:
   ```sql
   insert into ck_perfis (id, nome, perfil)
   select id, 'Rossi', 'gerencia' from auth.users where email = 'SEU@EMAIL';
   ```
3. Entre no app com esse e-mail. Os gestores são cadastrados em **Admin > Usuários**, com
   usuário e PIN (o login vira `usuario@checklist.pannemix.local` por baixo).
4. Em **Admin > Setores**, defina o gestor de cada setor.

## Ajustes iniciais a fazer no Admin
- **Janelas de horário e dias** de cada checklist: os valores carregados são provisórios.
- **Câmaras da Qualidade:** a carga traz "Câmara 1 (congelados)" e "Câmara 2 (resfriados)".
  Renomeie e crie uma pergunta por câmara real.
- **Valores a confirmar pela Qualidade:** túnel -30 °C, câmara de resfriados 0 a 5 °C, cloro
  0,2 a 2,0 mg/L, preventivas 90%.
- **Fotos "Assim é o certo":** cadastre em cada pergunta pelo Admin.
- **Prazos das pendências:** Admin > Ajustes (24 h crítico, 72 h demais).

## Inspeção da Qualidade por área e aspecto
A Qualidade inspeciona cada **área** (Pão, Salgado, Confeitaria/Bolos, Estoque geral, Expedição) avaliando cinco
**módulos** do "Checklist Qualidade Pannemix": **Higienização**, **BPF e pessoas**, **Pragas**,
**Recebimento/estoque** e **Cadeia fria**. No sistema os módulos são os "aspectos". Cada módulo tem o campo
"quando / onde verificar" (ex.: Higienização: antes de liberar cada área e rondas; Pragas: diariamente), que aparece para
quem inspeciona. Áreas, módulos e perguntas são editáveis no Admin (migração `018`).
- **Início** (para a Qualidade e a gerência): um cartão por área, com a última nota de cada aspecto. Tocar no cartão abre a
  inspeção daquela área. As perguntas são agrupadas por aspecto, e há perguntas que valem só para algumas áreas
  (ex.: o transporte refrigerado só na Expedição). Todas aceitam "Não se aplica", por exemplo temperatura de câmara numa
  área que não tem câmara.
- Cada pergunta é **Conforme / Não conforme / Não se aplica**. Não conformidade pede descrição (texto ou áudio) e foto e
  **vira pendência** para o setor responsável pelo módulo (padrão: Higienização e Pragas -> Limpeza; BPF e pessoas e
  Recebimento/estoque -> Produção; Cadeia fria -> Manutenção). A Qualidade pode escolher outro setor na hora. Quem inspeciona não "resolve na hora".
- A inspeção tem **nota geral e uma nota por aspecto** (mesma regra: item crítico não conforme limita a 74).
- **Resultados das áreas** (menu, para todos os usuários): matriz áreas x aspectos com a média do período, pendências em
  aberto por célula, pontos de atenção, evolução por área e últimas inspeções. A gerência vê o mesmo mapa no Painel.
  Setores avaliados (Limpeza, Manutenção, Produção) acompanham como a Qualidade avaliou o aspecto deles.
- **Pendências** podem ser filtradas por área e aspecto; o título já traz "Área · Aspecto".
- **Periodicidade** (Admin > Checklists, inspeções e questionários > Editar a inspeção): "sempre que a Qualidade inspecionar"
  (padrão, sem exigir nada), ou uma inspeção por área por dia, semana ou mês. Com periodicidade, uma área não inspecionada
  no prazo gera aviso para a Qualidade e, depois, para a gerência, e o servidor aceita só uma inspeção por área no período.
- As perguntas vieram do campo "O que verificar" do PDF, uma por item, e são **provisórias** (temperaturas: -18 °C e 0 a 5 °C
  a confirmar pela Qualidade): ajuste em Admin > Checklists, inspeções e questionários > Perguntas.
  Os checklists antigos **Qualidade Diário e Semanal foram desativados** (o histórico fica); os de Produção, Manutenção e Limpeza
  continuam, e você pode desativar os que não fizerem mais sentido.

## Questionários
Além dos checklists (com dia, horário, nota e pendências), a gerência cria **questionários**: formulários avulsos para
coletar respostas, que os usuários preenchem quando quiserem, quantas vezes precisar.
- **Admin > Checklists e questionários > + Novo questionário**: nome, setor, descrição e, se quiser, a data final.
  Cada questionário pertence a um setor (é esse setor que vê as respostas); use **Duplicar** para oferecê-lo a outros setores.
- Tipos de pergunta: **resposta escrita**, **escolher uma opção**, **marcar várias opções** e **nota em escala** (1 a 5 ou 1 a 10).
  Dá para marcar a pergunta como opcional. Os tipos de checklist (Está OK / Tem problema, número com padrão) também funcionam.
- Aparece na tela inicial, em **Questionários**. Não tem janela de horário, não gera atraso, não entra na nota
  nem no painel de aderência. As respostas ficam no **Histórico**, nos **Relatórios** (Excel/PDF) e funcionam offline como o resto.

## Regras principais
- **Nota** = soma dos pesos "Está OK" ÷ soma dos pesos respondidos × 100 (sem "Não usamos hoje"
  e sem itens informativos). Item crítico com problema limita a nota a 74.
  Semáforo: 90 ou mais verde, 75 a 89 amarelo, abaixo de 75 vermelho.
- A nota é calculada no banco (`ck_enviar_execucao`), que também valida: problema exige
  descrição (texto ou áudio), foto e decisão "resolvi / preciso de ajuda".
- O checklist enviado não pode ser editado (não existe permissão de update), só comentado.
- O servidor só aceita o envio quando **todas as perguntas ativas foram respondidas** (as criadas depois que o celular
  baixou o cadastro não contam), quando o preenchimento tem **no máximo 48 horas** (Admin > Ajustes) e quando o
  checklist **ainda não foi enviado no período** (dia, semana ou mês). O atraso entre preencher e enviar fica registrado.
- Rascunho de outro dia (ou de outra pessoa) é descartado. A fila de envio é presa ao usuário: no mesmo celular, o
  checklist de uma pessoa só sai quando ela entrar de novo.
- Fotos e áudios de checklist enviado não podem ser sobrescritos (só a gerência sobrescreve arquivos no Storage).
- As respostas guardam cópia do texto, peso e crítico da pergunta: editar no Admin não altera
  o histórico.
- "No horário" usa a hora em que o gestor concluiu no celular (vale para envio offline).
- Gestor só vê o próprio setor e as pendências ligadas a ele; gerência vê tudo.

## Alertas
| Situação | Quem recebe |
|---|---|
| Pendência aberta para um setor | Gestor do setor responsável |
| Temperatura fora do padrão | Qualidade + Manutenção + gestor do setor + Gerência |
| Item crítico com problema | Gestor do setor + Gerência |
| Checklist não enviado até o fim da janela | Gestor do setor; após 2 h, Gerência também |
| Pendência vencida | Gestor responsável + Gerência |
| Comentário em pendência | Quem abriu + gestor do setor responsável |
| Comentário em checklist | Gestor do setor + quem enviou (+ Gerência, se o autor não for dela) |

Os alertas ficam na aba **Avisos** do app e chegam como push em quem ativou os avisos no
celular (ver **Ativar as notificações push** abaixo). No iPhone, o push só funciona com o app instalado pela opção
"Adicionar à Tela de Início" do Safari (iOS 16.4 ou mais novo).

## Notificações push
Já vêm ligadas pela migração `016` e pela Edge Function `ck-push`, sem digitar nenhuma chave:
- O segredo do agendador é sorteado pela migração e fica no Vault (`ck_push_secret`).
- Na primeira execução, a função `ck-push` gera o par de chaves VAPID **dentro do Supabase**: a privada fica no Vault
  (`ck_vapid_private`) e a pública em `ck_config` (`vapid_public_key`), que o app lê sozinho. Nada vai para o repositório.
- Os segredos são próprios dos checklists. **Não** use os segredos de função `VAPID_*` do projeto: outros sistemas
  (agenda, transferências) usam esses nomes.
- Para instalar em outro projeto: aplique as migrações, publique `supabase/functions/ck-push` **com verificação de JWT
  desligada** (a função se autentica pelo segredo) e agende o `ck-push` (modelo na migração `017_agendar_push`).
- Cada usuário toca em **Ativar avisos** na aba Avisos, no próprio celular. No iPhone, só com o app instalado pela tela de início.

A função tenta de novo quando o serviço de push falha por erro passageiro (até 5 vezes) e remove sozinha os aparelhos
desinscritos. `scripts/gerar-vapid.mjs` só serve se você quiser gerar chaves à mão.

## Temperaturas
Menu **Temperaturas**: todas as leituras em °C dos checklists (câmaras, túnel, água...), com gráfico por ponto de medição,
a faixa do padrão, as leituras fora do padrão e exportação para Excel. Serve de registro para auditoria. Cada gestor vê o
próprio setor; a gerência vê todos.

## Pendências: trilha, prazo e reatribuição
- Cada pendência tem uma linha do tempo (aberta, em andamento, resolvida, confirmada, reaberta, prazo alterado, passada
  para outro setor), com quem fez e quando.
- Alterar o prazo (gerência) exige o motivo, que fica registrado como comentário.
- O setor responsável (ou a gerência) pode **passar a pendência para outro setor**, também com motivo.

## Testes
```bash
npm test             # app: regras de nota (inclusive por aspecto), rascunho, chaves VAPID (Node 20+)
supabase test db     # banco: envio, questionários, inspeção por área, pendências, comentários, Storage (precisa do Supabase CLI e Docker)
```
Os testes do banco ficam em `supabase/tests/database/`. A cada `git push` o GitHub Actions roda os dois
(`.github/workflows/testes.yml`).

## Módulo Cronogramas (limpeza programada + manutenção preventiva)
Aba **Cronogramas** no mesmo site, com o mesmo login, fotos, modo offline e avisos.
- **Agenda** (Hoje, Esta semana, Mês, Atrasadas): gerada sozinha a partir da frequência de cada tarefa.
- **Plano**: cadastrar, editar, duplicar para vários equipamentos, pausar (com ou sem data), excluir/arquivar
  e restaurar tarefas. Prévia das próximas 6 datas antes de salvar. Exportar e importar pela planilha (com conferência).
- **Equipamentos e áreas**: cadastro, pausa, arquivo e ficha com tarefas e histórico com fotos.
- **Alterações** (gerência): quem mudou o quê, quando, antes e depois.
- Mudou frequência/datas: só as datas futuras ainda não registradas são recalculadas.
- Reprogramar "Só esta data" (motivo obrigatório; o indicador usa a data original) ou "Esta e as próximas" (abre o plano).
- Registro da execução: foto de como ficou obrigatória, certificado se terceirizada, problema com foto e texto/áudio.
  Não pode ser editado, só comentado. Verificação da Qualidade quando a tarefa exigir (reprovada volta para atrasada).
- Checklist diário da Limpeza e da Manutenção ganhou a pergunta respondida pelo sistema ("estão em dia?").
- Permissões: gerência pode tudo; gestores de Limpeza e Manutenção editam as tarefas do próprio setor
  (chave liga/desliga em Admin > Ajustes); Qualidade e Produção só visualizam.
- Rotina de hora em hora (`ck_cr_rotina`, pg_cron): marca atrasadas e gera os avisos (tarefas do dia, máquina que vai parar,
  atraso). Migrações `007a` a `009`.

## Fase 2 (estrutura já pronta)
- `ck_pendencias.referencia_externa`: para enviar pendências da Manutenção como chamado ao
  futuro app de manutenção.
- WhatsApp: a tabela `ck_alertas` funciona como caixa de saída; basta outra função que leia dela.
- Auditoria cruzada mensal: criar checklists de frequência mensal no Admin.
