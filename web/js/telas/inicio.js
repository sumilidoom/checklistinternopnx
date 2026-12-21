// Tela inicial: checklists de hoje e pendências do setor
import { sb, msgErro } from '../supa.js';
import { estado, carregarBase, ehGerencia, setorNome, areaNome, aspectoNome } from '../estado.js';
import { esqueleto } from '../ui.js';
import { kv, rascunhos } from '../idb.js';
import { itensFila, tentarDeNovo, descartar } from '../sync.js';
import { ic } from '../icones.js';
import { inicioPeriodo, rascunhoVigente } from '../rascunho.js';
import { devendoNoPeriodo } from '../validar.js';
import { ativarPush, pushAtivo, pushPossivel } from '../app.js';
import { h, limpar, agoraLocal, minutos, hhmm, dataHora, dataBR, confirmar, toast, somarDias, numBR, NOMES_DIAS } from '../ui.js';

let avisouOffline = false;

export { inicioPeriodo };

export async function render(main) {
  carregarBase().catch(() => {});
  const hoje = agoraLocal().iso;
  const meus = meusChecklists().filter((c) => c.tipo === 'checklist');
  const insps = meusChecklists().filter((c) => c.tipo === 'inspecao');
  const chavePend = 'pend_setor_' + estado.perfil.setor_id;

  // 1) mostra na hora o que está guardado no celular
  let execs = await kv.get('execs_mes');
  let inspUlt = (await kv.get('insp_ult')) || [];
  let pend = ehGerencia() ? [] : await kv.get(chavePend);
  if (execs) await desenhar(main, execs, pend ?? null, inspUlt);
  else limpar(main, esqueleto(36, 18, 76, 76, 76));
  if (!navigator.onLine) { if (!execs) await desenhar(main, [], pend ?? null, inspUlt); return; }

  // 2) busca o atual (as consultas juntas) e redesenha só se mudou
  const [e2, p2, i2] = await Promise.all([
    meus.length ? sb.from('ck_execucoes').select('id, checklist_id, data_ref, nota, semaforo, enviado_em')
      .gte('data_ref', [inicioPeriodo({ frequencia: 'semanal' }, hoje), inicioPeriodo({ frequencia: 'mensal' }, hoje)].sort()[0])
      .in('checklist_id', meus.map((c) => c.id)).order('enviado_em', { ascending: false })
      .then((r) => r.data) : Promise.resolve([]),
    ehGerencia() ? Promise.resolve([]) : carregarPendenciasSetor().catch(() => null),
    // últimas inspeções por área, com a nota de cada aspecto (Higienização, Pragas...)
    insps.length ? sb.from('ck_execucoes')
      .select('id, checklist_id, area_id, data_ref, nota, semaforo, enviado_em, aspectos:ck_execucao_aspectos(aspecto_id, nota, semaforo)')
      .in('checklist_id', insps.map((c) => c.id)).gte('data_ref', somarDias(hoje, -60)).order('enviado_em', { ascending: false }).limit(120)
      .then((r) => r.data) : Promise.resolve([]),
  ]);
  const novosExecs = e2 || execs || [];
  if (e2) kv.set('execs_mes', e2).catch(() => {});
  if (i2) kv.set('insp_ult', i2).catch(() => {});
  const novasInsp = i2 || inspUlt;
  if (!execs || JSON.stringify(novosExecs) !== JSON.stringify(execs) || JSON.stringify(p2) !== JSON.stringify(pend)
      || JSON.stringify(novasInsp) !== JSON.stringify(inspUlt)) {
    await desenhar(main, novosExecs, p2 ?? pend ?? null, novasInsp);
  }
}

const meusChecklists = () => (ehGerencia() ? estado.checklists : estado.checklists.filter((c) => c.setor_id === estado.perfil.setor_id));

async function desenhar(main, execs, pendLista, inspExecs = []) {
  const agora = agoraLocal();
  const hoje = agora.iso;
  const todos = meusChecklists();
  const meus = todos.filter((c) => c.tipo === 'checklist');
  const inspecoes = todos.filter((c) => c.tipo === 'inspecao');
  const questionarios = todos.filter((c) => c.tipo === 'questionario' && (!c.valido_ate || c.valido_ate >= hoje));
  const fila = await itensFila();
  const usuarioId = estado.sessao?.user?.id;
  // rascunho de outro dia ou de outra pessoa não aparece como "Continuar"
  const rasc = Object.fromEntries((await rascunhos.todos()).map((r) => [r.checklist_id, r])
    .filter(([id, r]) => { const ck = estado.checklists.find((c) => c.id === (r.ck_id || id)); return ck && rascunhoVigente(ck, r, { hoje, usuarioId }); }));

  const status = (ck) => {
    const ini = inicioPeriodo(ck, hoje);
    const naFila = fila.find((f) => !f.rpc && f.payload.checklist_id === ck.id && f.data_ref >= ini);
    if (naFila) return { tipo: naFila.erro ? 'atrasado' : 'fila', texto: naFila.erro ? 'Não enviado' : 'Esperando internet' };
    const ex = execs.find((e) => e.checklist_id === ck.id && e.data_ref >= ini);
    if (ex) return { tipo: 'feito', texto: 'Feito', exec: ex };
    // semanal/mensal não feito e o dia marcado já passou: continua em destaque como atrasado
    if (!ck.dias_semana.includes(agora.dow)) return devendoNoPeriodo(ck, { hoje, feito: false }) ? { tipo: 'atrasado', texto: 'Atrasado' } : { tipo: 'outro' };
    if (agora.minutos > minutos(ck.janela_fim)) return { tipo: 'atrasado', texto: 'Atrasado' };
    return { tipo: 'pendente', texto: 'A fazer' };
  };

  const item = (ck, st) => {
    const r = rasc[ck.id];
    const qtdResp = r ? Object.keys(r.respostas || {}).length : 0;
    let detalhe = `${ck.perguntas.length} perguntas, das ${hhmm(ck.janela_inicio)} às ${hhmm(ck.janela_fim)}`;
    if (st.tipo === 'feito') detalhe = st.exec.nota === null ? 'Enviado' : `Enviado, nota ${String(st.exec.nota).replace('.', ',')}`;
    if (st.tipo === 'outro') detalhe = `${ck.frequencia === 'diario' ? 'Diário' : ck.frequencia === 'semanal' ? 'Semanal' : 'Mensal'}: ${ck.dias_semana.map((d) => NOMES_DIAS[d]).join(', ')}`;
    if (r && st.tipo !== 'feito') detalhe = `Continuar: ${qtdResp} de ${ck.perguntas.length} respondidas`;
    const href = st.tipo === 'feito' ? `#/execucao/${st.exec.id}` : st.tipo === 'fila' ? null : `#/preencher/${ck.id}`;
    return h(href ? 'a' : 'div', { class: `item-ck ${st.tipo === 'outro' ? '' : st.tipo}`, href },
      h('div', { class: 'corpo' },
        h('div', { class: 'nome' }, ck.nome, ehGerencia() ? h('span', { class: 'suave' }, ` (${setorNome(ck.setor_id)})`) : null),
        h('div', { class: 'detalhe' }, detalhe)),
      st.texto ? h('span', { class: `etiqueta ${st.tipo}` }, st.texto) : null,
      st.tipo === 'feito' && st.exec.semaforo ? h('span', { class: `semaforo ${st.exec.semaforo}`, 'aria-label': 'semáforo' }) : null,
      href ? ic('seta', 18) : null);
  };

  const comStatus = meus.map((ck) => ({ ck, st: status(ck) }));
  const deHoje = comStatus.filter((x) => x.st.tipo !== 'outro');
  const outros = comStatus.filter((x) => x.st.tipo === 'outro');
  const ordem = { atrasado: 0, pendente: 1, fila: 2, feito: 3 };
  deHoje.sort((a, b) => ordem[a.st.tipo] - ordem[b.st.tipo]);
  const feitos = deHoje.filter((x) => x.st.tipo === 'feito').length;

  const conteudo = [
    h('h1', null, ehGerencia() ? 'Início' : `Hoje, ${setorNome(estado.perfil.setor_id)}`),
    deHoje.length ? h('p', { class: 'suave' }, `${feitos} de ${deHoje.length} checklists feitos.`)
      : inspecoes.length ? null : h('p', { class: 'suave' }, 'Nenhum checklist marcado para hoje.'),
  ];
  // setores avaliados pela Qualidade acompanham o resultado das áreas
  const ehQualidade = estado.setores.find((x) => x.id === estado.perfil.setor_id)?.codigo === 'qualidade';
  if (!ehGerencia() && !ehQualidade && estado.areas.length) {
    conteudo.push(h('a', { class: 'item-ck', href: '#/resultados' },
      h('div', { class: 'corpo' }, h('div', { class: 'nome' }, 'Resultados das áreas'),
        h('div', { class: 'detalhe' }, 'Como a Qualidade avaliou cada módulo (Higienização, Pragas, Cadeia fria...) em cada área.')),
      ic('seta', 18)));
  }

  // envios com erro de regra
  const comErro = fila.filter((f) => f.erro);
  if (comErro.length) {
    conteudo.push(h('div', { class: 'bloco' },
      h('h2', null, 'Envio que não foi aceito'),
      comErro.map((f) => h('div', null,
        h('p', null, h('b', null, f.nome), ` (${dataHora(f.payload.hora_aparelho || f.payload.executado_em || f.criado_em || f.enfileirado_em)})`),
        h('div', { class: 'erro-msg' }, f.erro),
        h('div', { class: 'acoes' },
          h('button', { class: 'btn sec', onclick: async () => { await tentarDeNovo(f.id); render(main); } }, 'Tentar de novo'),
          h('button', { class: 'btn perigo', onclick: async () => {
            if (await confirmar('Apagar este checklist?', 'As respostas e fotos dele serão perdidas.', 'Apagar', true)) { await descartar(f.id); render(main); }
          } }, 'Apagar'))))));
  }

  // inspeção da Qualidade: um cartão por área, com a última nota de cada aspecto
  inspecoes.forEach((ck) => conteudo.push(...blocoInspecao(ck, { fila, rasc, inspExecs, hoje, agora })));

  if (ehGerencia()) {
    const porSetor = {};
    deHoje.forEach((x) => { (porSetor[x.ck.setor_id] ||= []).push(x); });
    conteudo.push(h('div', { class: 'lista' }, Object.entries(porSetor).map(([sid, xs]) => [
      h('h3', { style: { margin: '.8rem 0 0' } }, setorNome(sid)), xs.map((x) => item(x.ck, x.st))])));
  } else {
    conteudo.push(h('div', { class: 'lista' }, deHoje.length ? deHoje.map((x) => item(x.ck, x.st)) : h('div', { class: 'vazio' }, 'Nada para hoje. Bom trabalho.')));
  }

  if (outros.length) {
    conteudo.push(h('details', { style: { marginTop: '1rem' } },
      h('summary', { class: 'suave', style: { cursor: 'pointer', padding: '.5rem 0' } }, `Outros checklists (${outros.length})`),
      h('div', { class: 'lista' }, outros.map((x) => item(x.ck, x.st)))));
  }

  // questionários: sempre disponíveis, quantas vezes precisar
  if (questionarios.length) {
    const itemQuest = (ck) => {
      const r = rasc[ck.id];
      const esperando = fila.filter((f) => !f.rpc && f.payload.checklist_id === ck.id).length;
      let detalhe = r ? `Continuar: ${Object.keys(r.respostas || {}).length} de ${ck.perguntas.length} respondidas`
        : `${ck.perguntas.length} perguntas${ck.valido_ate ? `, até ${dataBR(ck.valido_ate)}` : ''}`;
      if (esperando) detalhe += `. ${esperando} esperando envio`;
      return h('a', { class: 'item-ck', href: `#/preencher/${ck.id}` },
        h('div', { class: 'corpo' },
          h('div', { class: 'nome' }, ck.nome, ehGerencia() ? h('span', { class: 'suave' }, ` (${setorNome(ck.setor_id)})`) : null),
          ck.descricao ? h('div', { class: 'detalhe' }, ck.descricao) : null,
          h('div', { class: 'detalhe' }, detalhe)),
        h('span', { class: 'etiqueta neutra' }, r ? 'Continuar' : 'Responder'), ic('seta', 18));
    };
    conteudo.push(h('div', { class: 'secao-titulo' }, h('h2', null, 'Questionários')),
      h('div', { class: 'lista' }, questionarios.map(itemQuest)));
  }

  // pendências do setor
  if (!ehGerencia()) {
    conteudo.push(h('div', { class: 'secao-titulo' }, h('h2', null, 'Pendências para o seu setor'), h('a', { href: '#/pendencias' }, 'Ver todas')));
    if (pendLista === null) {
      conteudo.push(navigator.onLine ? esqueleto(64, 64) : h('div', { class: 'vazio' }, 'Sem internet: as pendências aparecem quando o sinal voltar.'));
    } else {
      conteudo.push(h('div', { class: 'lista' }, pendLista.length ? pendLista.slice(0, 5).map(cartaoPendencia) : h('div', { class: 'vazio' }, 'Nenhuma pendência aberta para o seu setor.')));
    }
  }

  conteudo.splice(2, 0, conviteAvisos());
  limpar(main, conteudo);
  if (!navigator.onLine && !avisouOffline) { avisouOffline = true; toast('Sem internet. Você pode preencher normalmente: o envio acontece quando o sinal voltar.', 4500); }
}

// pendências abertas para o setor do usuário (cache para usar sem internet)
export async function carregarPendenciasSetor(setorId = estado.perfil?.setor_id) {
  const chave = 'pend_setor_' + setorId;
  if (!navigator.onLine) return (await kv.get(chave)) || null;
  const { data, error } = await sb.from('ck_pendencias')
    .select('id, titulo, status, prazo, critico, setor_origem, setor_responsavel')
    .eq('setor_responsavel', setorId).in('status', ['aberta', 'em_andamento', 'reaberta']).order('prazo');
  if (error) throw error;
  await kv.set(chave, data);
  return data;
}

export function cartaoPendencia(p) {
  const vencida = ['aberta', 'em_andamento', 'reaberta'].includes(p.status) && new Date(p.prazo) < new Date();
  return h('a', { class: `pend ${vencida ? 'vencida' : p.status}`, href: `#/pendencias/${p.id}` },
    h('div', { class: 'titulo' }, p.titulo),
    h('div', { class: 'meta' },
      h('span', null, `De ${setorNome(p.setor_origem)} para ${setorNome(p.setor_responsavel)}`),
      h('span', { style: vencida ? { color: 'var(--problema)', fontWeight: 700 } : null }, `${vencida ? 'Venceu' : 'Prazo'}: ${dataHora(p.prazo)}`),
      p.critico ? h('span', { class: 'etiqueta atrasado' }, 'Crítico') : null,
      h('span', { class: 'etiqueta neutra' }, { aberta: 'Aberta', em_andamento: 'Em andamento', resolvida: 'Resolvida', confirmada: 'Confirmada', reaberta: 'Reaberta' }[p.status])));
}

// ---- inspeção da Qualidade: um cartão por área, com a última nota de cada aspecto ----
function blocoInspecao(ck, { fila, rasc, inspExecs, hoje }) {
  const areas = estado.areas.filter((a) => a.ativo);
  const aspectos = estado.aspectos.filter((a) => a.ativo);
  if (!areas.length) return [h('div', { class: 'vazio' }, 'Nenhuma área cadastrada. A gerência cadastra em Cadastros > Áreas e aspectos.')];
  const ini = ck.frequencia === 'avulso' ? null : inicioPeriodo(ck, hoje);
  let feitas = 0;
  const cartoes = areas.map((a) => {
    const ult = inspExecs.find((e) => e.checklist_id === ck.id && e.area_id === a.id); // vem do mais novo para o mais antigo
    const noPeriodo = !!(ini && ult && ult.data_ref >= ini);
    const naFila = fila.find((f) => !f.rpc && f.payload.checklist_id === ck.id && f.payload.area_id === a.id);
    const r = rasc[`insp:${ck.id}:${a.id}`];
    if (noPeriodo || naFila) feitas++;
    const [tipo, texto] = naFila ? (naFila.erro ? ['atrasado', 'Não enviado'] : ['fila', 'Esperando internet'])
      : r ? ['pendente', 'Continuar'] : noPeriodo ? ['feito', 'Feita'] : ['pendente', 'Inspecionar'];
    const href = naFila ? null : `#/preencher/${ck.id}/${a.id}`;
    return h(href ? 'a' : 'div', { class: `area-card ${ult?.semaforo || ''}`, href },
      h('div', { class: 'area-topo' },
        h('b', null, a.nome),
        ult && ult.nota !== null ? h('span', { class: `semaforo ${ult.semaforo}` }, numBR(ult.nota)) : h('span', { class: 'suave pequeno' }, 'sem nota')),
      h('div', { class: 'area-aspectos' }, aspectos.map((asp) => {
        const x = ult?.aspectos?.find((y) => y.aspecto_id === asp.id);
        return h('span', { class: `chip-aspecto ${x?.semaforo || ''}` }, asp.nome, h('b', null, x && x.nota !== null ? numBR(x.nota, 0) : '—'));
      })),
      h('div', { class: 'area-rodape' },
        h('span', { class: 'suave pequeno' }, ult ? `Última: ${dataBR(ult.data_ref)}` : 'Ainda não inspecionada'),
        h('span', { class: `etiqueta ${tipo}` }, texto)));
  });
  return [
    h('div', { class: 'secao-titulo' }, h('h2', null, ck.nome), h('a', { href: '#/resultados' }, 'Ver resultados')),
    h('p', { class: 'suave' }, ck.descricao || 'Escolha a área e avalie cada módulo.'
      + (ini ? ` ${feitas} de ${areas.length} áreas feitas ${ck.frequencia === 'diario' ? 'hoje' : ck.frequencia === 'semanal' ? 'nesta semana' : 'neste mês'}.` : '')),
    h('div', { class: 'grade-areas' }, cartoes),
  ];
}


// convite para ligar os avisos no celular (primeiro acesso). Some quando ligar ou se a pessoa dispensar.
function conviteAvisos() {
  const caixa = h('div');
  (async () => {
    if (!navigator.onLine || !pushPossivel()) return;
    if (await kv.get('convite_avisos_dispensado')) return;
    if (await pushAtivo().catch(() => true)) return;
    limpar(caixa, h('div', { class: 'bloco convite-avisos' },
      h('b', null, 'Ligue os avisos neste celular'),
      h('p', { class: 'suave pequeno', style: { margin: '.3rem 0 .6rem' } },
        'Assim você recebe lembrete antes do checklist vencer, pendências novas e temperatura fora do padrão, mesmo com o app fechado. No iPhone, instale o app na Tela de Início primeiro.'),
      h('div', { class: 'acoes', style: { marginTop: 0 } },
        h('button', { class: 'btn', onclick: async (ev) => {
          const btn = ev.currentTarget; // currentTarget vira null depois do await
          btn.disabled = true;
          try { await ativarPush(); toast('Avisos ativados.'); limpar(caixa); } catch (e) { btn.disabled = false; toast(msgErro(e), 6000); }
        } }, ic('aviso', 18), 'Ativar avisos'),
        h('button', { class: 'btn sec', onclick: async () => { await kv.set('convite_avisos_dispensado', Date.now()); limpar(caixa); } }, 'Agora não'))));
  })().catch(() => {});
  return caixa;
}
