// Tela inicial: checklists de hoje e pendências do setor
import { sb, msgErro } from '../supa.js';
import { estado, carregarBase, ehGerencia, setorNome } from '../estado.js';
import { esqueleto } from '../ui.js';
import { kv, rascunhos } from '../idb.js';
import { itensFila, tentarDeNovo, descartar } from '../sync.js';
import { ic } from '../icones.js';
import { inicioPeriodo, rascunhoVigente } from '../rascunho.js';
import { h, limpar, agoraLocal, minutos, hhmm, dataHora, dataBR, confirmar, toast, NOMES_DIAS } from '../ui.js';

let avisouOffline = false;

export { inicioPeriodo };

export async function render(main) {
  carregarBase().catch(() => {});
  const hoje = agoraLocal().iso;
  const meus = meusChecklists().filter((c) => c.tipo !== 'questionario');
  const chavePend = 'pend_setor_' + estado.perfil.setor_id;

  // 1) mostra na hora o que está guardado no celular
  let execs = await kv.get('execs_mes');
  let pend = ehGerencia() ? [] : await kv.get(chavePend);
  if (execs) await desenhar(main, execs, pend ?? null);
  else limpar(main, esqueleto(36, 18, 76, 76, 76));
  if (!navigator.onLine) { if (!execs) await desenhar(main, [], pend ?? null); return; }

  // 2) busca o atual (as duas consultas juntas) e redesenha só se mudou
  const [e2, p2] = await Promise.all([
    meus.length ? sb.from('ck_execucoes').select('id, checklist_id, data_ref, nota, semaforo, enviado_em')
      .gte('data_ref', [inicioPeriodo({ frequencia: 'semanal' }, hoje), inicioPeriodo({ frequencia: 'mensal' }, hoje)].sort()[0])
      .in('checklist_id', meus.map((c) => c.id)).order('enviado_em', { ascending: false })
      .then((r) => r.data) : Promise.resolve([]),
    ehGerencia() ? Promise.resolve([]) : carregarPendenciasSetor().catch(() => null),
  ]);
  const novosExecs = e2 || execs || [];
  if (e2) kv.set('execs_mes', e2).catch(() => {});
  if (!execs || JSON.stringify(novosExecs) !== JSON.stringify(execs) || JSON.stringify(p2) !== JSON.stringify(pend)) {
    await desenhar(main, novosExecs, p2 ?? pend ?? null);
  }
}

const meusChecklists = () => (ehGerencia() ? estado.checklists : estado.checklists.filter((c) => c.setor_id === estado.perfil.setor_id));

async function desenhar(main, execs, pendLista) {
  const agora = agoraLocal();
  const hoje = agora.iso;
  const todos = meusChecklists();
  const meus = todos.filter((c) => c.tipo !== 'questionario');
  const questionarios = todos.filter((c) => c.tipo === 'questionario' && (!c.valido_ate || c.valido_ate >= hoje));
  const fila = await itensFila();
  const usuarioId = estado.sessao?.user?.id;
  // rascunho de outro dia ou de outra pessoa não aparece como "Continuar"
  const rasc = Object.fromEntries((await rascunhos.todos()).map((r) => [r.checklist_id, r])
    .filter(([id, r]) => { const ck = estado.checklists.find((c) => c.id === id); return ck && rascunhoVigente(ck, r, { hoje, usuarioId }); }));

  const status = (ck) => {
    const ini = inicioPeriodo(ck, hoje);
    const naFila = fila.find((f) => !f.rpc && f.payload.checklist_id === ck.id && f.data_ref >= ini);
    if (naFila) return { tipo: naFila.erro ? 'atrasado' : 'fila', texto: naFila.erro ? 'Não enviado' : 'Esperando internet' };
    const ex = execs.find((e) => e.checklist_id === ck.id && e.data_ref >= ini);
    if (ex) return { tipo: 'feito', texto: 'Feito', exec: ex };
    if (!ck.dias_semana.includes(agora.dow)) return { tipo: 'outro' };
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
    h('h1', null, ehGerencia() ? 'Checklists de hoje' : `Hoje, ${setorNome(estado.perfil.setor_id)}`),
    h('p', { class: 'suave' }, deHoje.length ? `${feitos} de ${deHoje.length} feitos.` : 'Nenhum checklist marcado para hoje.'),
  ];

  // envios com erro de regra
  const comErro = fila.filter((f) => f.erro);
  if (comErro.length) {
    conteudo.push(h('div', { class: 'bloco' },
      h('h2', null, 'Envio que não foi aceito'),
      comErro.map((f) => h('div', null,
        h('p', null, h('b', null, f.nome), ` (${dataHora(f.payload.hora_aparelho || f.payload.executado_em)})`),
        h('div', { class: 'erro-msg' }, f.erro),
        h('div', { class: 'acoes' },
          h('button', { class: 'btn sec', onclick: async () => { await tentarDeNovo(f.id); render(main); } }, 'Tentar de novo'),
          h('button', { class: 'btn perigo', onclick: async () => {
            if (await confirmar('Apagar este checklist?', 'As respostas e fotos dele serão perdidas.', 'Apagar', true)) { await descartar(f.id); render(main); }
          } }, 'Apagar'))))));
  }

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
