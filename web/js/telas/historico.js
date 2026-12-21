// Histórico do setor e detalhe de um checklist enviado (somente leitura + comentários)
import { sb, msgErro, urlsAssinadas } from '../supa.js';
import { estado, ehGerencia, setorNome, areaNome, aspectoNome, comMemoria } from '../estado.js';
import { NOME_SEMAFORO } from '../nota.js';
import { h, limpar, toast, verFoto, dataHora, dataBR, numBR, esqueleto, acao, avisoCache } from '../ui.js';
import { ic } from '../icones.js';

const POR_PAGINA = 30;
const filtro = { setor: '' };

export async function render(main, [execId]) {
  if (execId) return detalhe(main, execId);
  return lista(main);
}

async function lista(main, pagina = 0, acumulado = []) {
  const area = h('div', { class: 'lista' });
  const seletor = ehGerencia() ? h('label', { class: 'campo' }, h('span', null, 'Setor'),
    h('select', { onchange: (e) => { filtro.setor = e.target.value; lista(main); } },
      h('option', { value: '' }, 'Todos os setores'),
      estado.setores.map((s) => h('option', { value: s.id, selected: filtro.setor === s.id }, s.nome)))) : null;
  limpar(main, h('h1', null, 'Histórico'), seletor, area);

  if (!acumulado.length) limpar(area, esqueleto(76, 76, 76, 76));

  let q = sb.from('ck_execucoes')
    .select('id, data_ref, hora_aparelho, nota, semaforo, qtd_ok, qtd_problema, qtd_na, dentro_janela, setor_id, area_id, checklist:ck_checklists(nome, tipo), usuario:ck_perfis(nome)')
    .order('hora_aparelho', { ascending: false })
    .range(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA - 1);
  const setor = ehGerencia() ? filtro.setor : estado.perfil.setor_id;
  if (setor) q = q.eq('setor_id', setor);
  const desenhar = (data, _daMemoria, em) => {
    const todos = acumulado.concat(data);
    limpar(area,
      !navigator.onLine ? avisoCache(em) : null,
      todos.length ? todos.map((e) => h('a', { class: `item-ck ${e.semaforo === 'vermelho' ? 'atrasado' : e.semaforo === 'amarelo' ? 'fila' : 'feito'}`, href: `#/execucao/${e.id}` },
        h('div', { class: 'corpo' },
          h('div', { class: 'nome' }, e.area_id ? `${areaNome(e.area_id)}: ${e.checklist?.nome}` : e.checklist?.nome, ehGerencia() && !e.area_id ? h('span', { class: 'suave' }, ` (${setorNome(e.setor_id)})`) : null),
          h('div', { class: 'detalhe' }, `${dataHora(e.hora_aparelho)}, ${e.usuario?.nome || ''}`),
          e.checklist?.tipo === 'questionario'
            ? h('div', { class: 'detalhe' }, 'Questionário respondido')
            : e.checklist?.tipo === 'inspecao' ? h('div', { class: 'detalhe' }, `Inspeção: ${e.qtd_ok} conformes, ${e.qtd_problema} não conformes${e.qtd_na ? `, ${e.qtd_na} não se aplicam` : ''}`)
            : h('div', { class: 'detalhe' }, `${e.qtd_ok} OK, ${e.qtd_problema} com problema${e.qtd_na ? `, ${e.qtd_na} não usados` : ''}${e.dentro_janela ? '' : ', fora do horário'}`)),
        e.nota !== null ? h('span', { class: `semaforo ${e.semaforo}` }, numBR(e.nota)) : null))
        : h('div', { class: 'vazio' }, 'Nenhum checklist enviado ainda.'),
      data.length === POR_PAGINA && navigator.onLine ? h('button', { class: 'btn sec cheio', onclick: () => lista(main, pagina + 1, todos) }, 'Carregar mais') : null);
  };
  const buscar = async () => {
    const { data, error } = await q;
    if (error) throw error;
    return data;
  };
  try {
    if (pagina === 0) {
      await comMemoria(`hist:${setor || 'todos'}`, buscar, desenhar);
      if (!navigator.onLine && area.querySelector('.esq')) {
        limpar(area, h('div', { class: 'vazio' }, 'Sem internet e o histórico ainda não foi aberto neste celular. Ele aparece quando o sinal voltar.'));
      }
    } else desenhar(await buscar());
  } catch (e) {
    limpar(area, h('div', { class: 'erro-msg' }, msgErro(e)));
  }
}

async function detalhe(main, id) {
  limpar(main, esqueleto(18, 40, 220, 300));
  // sem internet: mostra a última versão guardada deste checklist (só consulta)
  let emCache = null;
  const dados = await comMemoria(`exec_det:${id}`, async () => {
    const [{ data: e0, error: er0 }, { data: r0 }, { data: c0 }, { data: p0 }, { data: a0 }] = await Promise.all([
      sb.from('ck_execucoes').select('*, checklist:ck_checklists(nome, tipo), usuario:ck_perfis(nome)').eq('id', id).maybeSingle(),
      sb.from('ck_respostas').select('*, fotos:ck_fotos(tipo, url)').eq('execucao_id', id).order('ordem_copia'),
      sb.from('ck_comentarios').select('id, texto, criado_em, usuario:ck_perfis(nome)').eq('execucao_id', id).order('criado_em'),
      sb.from('ck_pendencias').select('id, resposta_id, status, setor_responsavel').eq('execucao_id', id),
      sb.from('ck_execucao_aspectos').select('aspecto_id, nota, semaforo, qtd_problema, teve_critico').eq('execucao_id', id),
    ]);
    if (er0) throw er0;
    return { e: e0, respostas: r0, comentarios: c0, pends: p0, aspectos: a0 };
  }, (_d, daMemoria, em) => { if (daMemoria) emCache = em; });
  if (!dados) return limpar(main, h('a', { class: 'voltar-link', href: '#/historico' }, ic('voltar', 16), 'Histórico'), h('div', { class: 'vazio' }, 'Sem internet e este checklist ainda não foi aberto neste celular.'));
  const offline = !navigator.onLine;
  const { e, respostas, comentarios, pends, aspectos } = dados;
  if (!e) return limpar(main, h('a', { class: 'voltar-link', href: '#/historico' }, ic('voltar', 16), 'Histórico'), h('div', { class: 'vazio' }, 'Checklist não encontrado.'));

  const caminhos = (respostas || []).flatMap((r) => [...(r.fotos || []).map((f) => f.url), r.audio_url]);
  const urls = offline ? {} : await urlsAssinadas(caminhos);
  const caixa = h('textarea', { placeholder: 'Escreva um comentário' });
  const questionario = e.checklist?.tipo === 'questionario';
  const inspecao = e.checklist?.tipo === 'inspecao';
  const TIPOS_Q = ['texto', 'escolha', 'multipla', 'escala'];
  const atrasoTxt = e.atraso_envio_min > 10
    ? ` (enviado ${e.atraso_envio_min >= 120 ? `${Math.round(e.atraso_envio_min / 60)} h` : `${e.atraso_envio_min} min`} depois de preencher)` : '';

  const linha = (r) => {
        const marca = h('span', { class: `marca ${r.resposta === 'ok' || r.resposta === 'problema' ? r.resposta : ''}` }, ic(r.tipo_copia === 'informativo' || TIPOS_Q.includes(r.tipo_copia) ? 'numero' : { ok: 'ok', problema: 'problema', na: 'na' }[r.resposta] || 'na', 15));
        const pend = pends?.find((p) => p.resposta_id === r.id);
        return h('div', { class: 'linha-resp' },
          marca,
          h('div', { class: 'txt' },
            h('div', null, r.texto_pergunta_copia, r.critico_copia ? h('span', { class: 'suave pequeno' }, ' (crítico)') : null),
            r.tipo_copia === 'escala' && r.valor_numerico !== null ? h('b', null, `${numBR(r.valor_numerico, 0)} de ${numBR(r.valor_max_copia ?? 5, 0)}`)
              : r.valor_numerico !== null && !TIPOS_Q.includes(r.tipo_copia) ? h('b', null, `${numBR(r.valor_numerico, 2)} ${r.unidade_copia || ''}`) : null,
            r.valor_texto ? h('div', { class: 'pequeno', style: { whiteSpace: 'pre-wrap' } }, r.valor_texto) : null,
            r.opcoes_escolhidas?.length ? h('b', null, r.opcoes_escolhidas.join(', ')) : null,
            r.descricao ? h('div', { class: 'pequeno' }, r.descricao) : null,
            urls[r.audio_url] ? h('audio', { controls: true, src: urls[r.audio_url], style: { maxWidth: '100%', marginTop: '.3rem' } }) : null,
            r.resposta === 'problema' ? h('div', { class: 'pequeno suave' }, r.resolvido_na_hora ? 'Resolvido na hora' : (inspecao ? 'Não conforme: abriu pendência' : 'Abriu pendência'),
              pend && !r.resolvido_na_hora ? [' para ', setorNome(pend.setor_responsavel), ': ', h('a', { href: `#/pendencias/${pend.id}` }, 'ver')] : null) : null,
            (r.fotos || []).length ? h('div', { class: 'fotos-mini' }, r.fotos.map((f) => urls[f.url]
              ? h('img', { src: urls[f.url], alt: { problema: 'Foto do problema', depois: 'Como ficou', evidencia: 'Foto' }[f.tipo], title: { problema: 'Problema', depois: 'Como ficou', evidencia: 'Foto' }[f.tipo], onclick: () => verFoto(urls[f.url]) })
              : null)) : null));
  };

  // inspeção: respostas agrupadas por aspecto, cada um com a sua nota
  const agrupadas = () => {
    const ids = [...new Set((respostas || []).map((r) => r.aspecto_id || 'sem'))]
      .sort((x, y) => { const ix = estado.aspectos.findIndex((a) => a.id === x), iy = estado.aspectos.findIndex((a) => a.id === y); return (ix < 0 ? 999 : ix) - (iy < 0 ? 999 : iy); });
    return ids.map((id) => {
      const nota = (aspectos || []).find((a) => a.aspecto_id === id);
      return h('div', { style: { marginBottom: '1rem' } },
        h('h3', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '.8rem 0 .2rem' } },
          id === 'sem' ? 'Outras perguntas' : aspectoNome(id),
          nota && nota.nota !== null ? h('span', { class: `semaforo ${nota.semaforo}` }, numBR(nota.nota)) : null),
        (respostas || []).filter((r) => (r.aspecto_id || 'sem') === id).map(linha));
    });
  };

  limpar(main,
    h('a', { class: 'voltar-link', href: '#/historico' }, ic('voltar', 16), 'Histórico'),
    offline ? avisoCache(emCache) : null,
    h('h1', null, inspecao && e.area_id ? `${areaNome(e.area_id)}: ${e.checklist?.nome}` : e.checklist?.nome),
    h('div', { class: 'bloco' },
      questionario ? h('span', { class: 'etiqueta neutra' }, 'Questionário') : null,
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' } },
        e.nota !== null ? h('div', { class: 'nota-grande' }, numBR(e.nota)) : null,
        h('div', null,
          e.semaforo ? h('div', { class: `semaforo ${e.semaforo}` }, NOME_SEMAFORO[e.semaforo]) : null,
          e.teve_critico ? h('div', { class: 'pequeno', style: { color: 'var(--problema)', fontWeight: 700 } }, 'Teve item crítico com problema') : null)),
      h('p', { style: { marginTop: '.8rem' } },
        inspecao && e.area_id ? [h('b', null, 'Área inspecionada: '), areaNome(e.area_id), h('br')] : null,
        h('b', null, 'Setor: '), setorNome(e.setor_id), h('br'),
        h('b', null, 'Gestor: '), e.usuario?.nome, h('br'),
        h('b', null, 'Preenchido: '), dataHora(e.hora_aparelho), questionario ? '' : (e.dentro_janela ? ' (no horário)' : ' (fora do horário)'), h('br'),
        h('b', null, 'Recebido: '), dataHora(e.enviado_em), atrasoTxt, h('br'),
        h('b', null, 'Dia: '), dataBR(e.data_ref)),
      inspecao && (aspectos || []).length ? h('div', { class: 'grade-aspectos' }, aspectos.slice().sort((x, y) => estado.aspectos.findIndex((a) => a.id === x.aspecto_id) - estado.aspectos.findIndex((a) => a.id === y.aspecto_id)).map((a) =>
        h('div', { class: `cartao-aspecto ${a.semaforo || ''}` }, h('span', null, aspectoNome(a.aspecto_id)), h('b', null, a.nota === null ? '—' : numBR(a.nota)),
          a.qtd_problema ? h('small', null, `${a.qtd_problema} não conforme${a.qtd_problema > 1 ? 's' : ''}`) : h('small', null, 'Tudo conforme')))) : null,
      questionario && e.nota === null ? null
        : h('div', { class: 'resumo-numeros', style: { marginTop: '14px' } },
          h('div', { class: 'ok' }, h('b', null, e.qtd_ok), inspecao ? 'Conforme' : 'Está OK'),
          h('div', { class: 'prob' }, h('b', null, e.qtd_problema), inspecao ? 'Não conforme' : 'Com problema'),
          h('div', null, h('b', null, e.qtd_na), inspecao ? 'Não se aplica' : 'Não usamos'))),
    h('div', { class: 'bloco' },
      h('h2', null, 'Respostas'),
      inspecao ? agrupadas() : (respostas || []).map(linha)),
    h('div', { class: 'bloco' },
      h('h2', null, 'Comentários'),
      h('p', { class: 'suave pequeno' }, 'O checklist enviado não pode ser alterado. Use os comentários para observações.'),
      (comentarios || []).length ? comentarios.map((c) => h('div', { class: 'comentario' },
        h('div', { class: 'suave pequeno' }, `${c.usuario?.nome || ''}, ${dataHora(c.criado_em)}`), c.texto)) : null,
      offline ? null : caixa,
      offline ? null : h('div', { class: 'acoes' }, h('button', { class: 'btn sec', onclick: acao(async () => {
        if (!caixa.value.trim()) return;
        const { error: e2 } = await sb.from('ck_comentarios').insert({ execucao_id: id, texto: caixa.value.trim(), usuario_id: estado.sessao.user.id });
        if (e2) return toast(msgErro(e2), 5000);
        detalhe(main, id);
      }) }, 'Comentar'))));
}
