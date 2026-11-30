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
    001_tabelas.sql          tabelas (prefixo ck_)
    002_seguranca.sql        funções de apoio, RLS e Storage (bucket ck-evidencias)
    003_regras.sql           envio do checklist, nota, pendências, alertas, painel
    004_seed_checklists.sql  setores, 8 checklists e 58 perguntas iniciais
    005_agendamentos.sql     rotinas a cada 10 min e envio de push a cada 1 min
  functions/
    ck-admin-usuarios/       cria usuários e redefine PIN (só gerência)
    ck-push/                 envia as notificações push
web/                         o app (pasta publicada no Cloudflare Pages)
  js/config.js               URL e chave do Supabase  <- preencher
```

Todas as tabelas usam o prefixo `ck_`, então o sistema pode ficar no mesmo projeto Supabase
de outros sistemas (ex.: `epi_*` do Estoque PI) sem conflito.

## Instalação

### 1. Banco de dados
No Supabase, abra **SQL Editor** e rode, nesta ordem:
`001_tabelas.sql`, `002_seguranca.sql`, `003_regras.sql`, `004_seed_checklists.sql`.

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
Em **Database > Extensions**, ative `pg_cron` e `pg_net`. Abra `005_agendamentos.sql`, troque
`<PROJETO>` e `<CHAVE_SERVICE_ROLE>` e rode no SQL Editor.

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

## Regras principais
- **Nota** = soma dos pesos "Está OK" ÷ soma dos pesos respondidos × 100 (sem "Não usamos hoje"
  e sem itens informativos). Item crítico com problema limita a nota a 74.
  Semáforo: 90 ou mais verde, 75 a 89 amarelo, abaixo de 75 vermelho.
- A nota é calculada no banco (`ck_enviar_execucao`), que também valida: problema exige
  descrição (texto ou áudio), foto e decisão "resolvi / preciso de ajuda".
- O checklist enviado não pode ser editado (não existe permissão de update), só comentado.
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

Os alertas ficam na aba **Avisos** do app e chegam como push em quem ativou os avisos no
celular. No iPhone, o push só funciona com o app instalado pela opção
"Adicionar à Tela de Início" do Safari (iOS 16.4 ou mais novo).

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
  atraso). Migrações `007` a `010`.

## Fase 2 (estrutura já pronta)
- `ck_pendencias.referencia_externa`: para enviar pendências da Manutenção como chamado ao
  futuro app de manutenção.
- WhatsApp: a tabela `ck_alertas` funciona como caixa de saída; basta outra função que leia dela.
- Auditoria cruzada mensal: criar checklists de frequência mensal no Admin.
