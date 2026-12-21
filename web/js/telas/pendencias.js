// Pendências (ações corretivas)
import { sb, msgErro, urlsAssinadas, enviarArquivo } from '../supa.js';
import { estado, ehGerencia, setorNome, areaNome, aspectoNome, comMemoria } from '../estado.js';
import { tirarFoto, urlBlob } from '../media.js';
import { h, limpar, toast, modal, verFoto, dataHora, uuid, STATUS_PEND, esqueleto, acao, avisoCache } from '../ui.js';
import { prazoLocalParaISO, isoParaLocal } from '../validar.js';
import { enfileirar, sincronizar } from '../sync.js';
import { cartaoPendencia } from './inicio.js';
import { ic } from '../icones.js';

const ABERTAS = ['aberta', 'em_andamento', 'reaberta'];
const filtro = { aba: 'para', status: 'abertas', setor: '', area: '', aspecto: '' };
// abre a lista já filtrada (usado pelos Resultados das áreas)
export function aplicarFiltro(novo) { Object.assign(filtro, { setor: '', area: '', aspecto: '' }, novo); }
const ROTULO_EVENTO = {
  aberta: 'Aberta', em_andamento: 'Em andamento', resolvida: 'Resolvida', confirmada: 'Confirmada', reaberta: 'Reaberta',
  prazo_alterado: 'Prazo alterado', reatribuida: 'Passada para outro setor',
};

export async function render(main, [id]) {
  if (id) return detalhe(main, id);
  return lista(main);
}

// ------------------------------------------------------------------ lista
async function lista(main) {
  if (ehGerencia() && filtro.aba !== 'todas') filtro.aba = 'todas';
  const area = h('div', { class: 'lista' });

  const abas = ehGerencia() ? null : h('div', { class: 'abas', role: 'tablist' },
    [['para', 'Para o meu setor'], ['abri', 'Que eu abri']].map(([v, nome]) => h('button', {
      role: 'tab', 'aria-selected': filtro.aba === v ? 'true' : 'false',
      onclick: () => { filtro.aba = v; lista(main); },
    }, nome)));

  const chips = h('div', { class: 'chips' },
    [['abertas', 'Abertas'], ['resolvida', 'Esperando confirmar'], ['confirmada', 'Confirmadas'], ['todas', 'Todas']].map(([v, nome]) =>
      h('button', { class: 'chip', 'aria-pressed': filtro.status === v ? 'true' : 'false', onclick: () => { filtro.status = v; lista(main); } }, nome)));

  const seletorSetor = ehGerencia() ? h('label', { class: 'campo' }, h('span', null, 'Setor responsável'),
    h('select', { onchange: (e) => { filtro.setor = e.target.value; lista(main); } },
      h('option', { value: '' }, 'Todos os setores'),
      estado.setores.map((s) => h('option', { value: s.id, selected: filtro.setor === s.id }, s.nome)))) : null;

  // filtros por área e aspecto (pendências abertas pela inspeção da Qualidade)
  const seletorArea = estado.areas.length ? h('div', { class: 'linha-campos', style: { maxWidth: '520px' } },
    h('label', { class: 'campo' }, h('span', null, 'Área'),
      h('select', { onchange: (e) => { filtro.area = e.target.value; lista(main); } },
        h('option', { value: '' }, 'Todas as áreas'),
        estado.areas.map((a) => h('option', { value: a.id, selected: filtro.area === a.id }, a.nome)))),
    h('label', { class: 'campo' }, h('span', null, 'Aspecto'),
      h('select', { onchange: (e) => { filtro.aspecto = e.target.value; lista(main); } },
        h('option', { value: '' }, 'Todos os aspectos'),
        estado.aspectos.map((a) => h('option', { value: a.id, selected: filtro.aspecto === a.id }, a.nome))))) : null;

  const nova = h('button', { class: 'btn', onclick: () => novaPendencia(main) }, ic('pendencia', 18), 'Nova pendência');
  limpar(main, h('div', { class: 'secao-titulo', style: { marginTop: 0 } }, h('h1', null, 'Pendências'), nova), abas, seletorSetor, seletorArea, chips, area);

  limpar(area, esqueleto(64, 64, 64));

  let q = sb.from('ck_pendencias').select('id, titulo, status, prazo, critico, setor_origem, setor_responsavel, aberta_por, criado_em, area_id, aspecto_id')
    .order('prazo', { ascending: true }).limit(150);
  if (filtro.aba === 'para') q = q.eq('setor_responsavel', estado.perfil.setor_id);
  if (filtro.aba === 'abri') q = q.eq('setor_origem', estado.perfil.setor_id);
  if (filtro.setor) q = q.eq('setor_responsavel', filtro.setor);
  if (filtro.area) q = q.eq('area_id', filtro.area);
  if (filtro.aspecto) q = q.eq('aspecto_id', filtro.aspecto);
  if (filtro.status === 'abertas') q = q.in('status', ABERTAS);
  else if (filtro.status !== 'todas') q = q.eq('status', filtro.status);
  if (filtro.status === 'confirmada' || filtro.status === 'todas') q = q.order('criado_em', { ascending: false });

  try {
    await comMemoria(`pend:${filtro.aba}:${filtro.status}:${filtro.setor}:${filtro.area}:${filtro.aspecto}`, async () => {
      const { data, error } = await q;
      if (error) throw error;
      return data;
    }, (data, daMemoria, em) => limpar(area,
      !navigator.onLine ? avisoCache(em) : null,
      data.length ? data.map(cartaoPendencia) : h('div', { class: 'vazio' }, 'Nenhuma pendência aqui.')));
    if (!navigator.onLine && area.querySelector('.carregando, .esq')) {
      limpar(area, h('div', { class: 'vazio' }, 'Sem internet e esta lista ainda não foi aberta neste celular. Ela aparece quando o sinal voltar.'));
    }
  } catch (e) {
    limpar(area, h('div', { class: 'erro-msg' }, msgErro(e)));
  }
}

// ------------------------------------------------------------------ nova pendência (avulsa)
// Abre uma pendência sem precisar de checklist. Vai pela fila: funciona sem internet.
function novaPendencia(main) {
  let blob = null;
  const meuSetor = estado.perfil.setor_id;
  modal((fechar) => {
    const setor = h('select', null, h('option', { value: '' }, 'Escolha o setor'),
      estado.setores.filter((x) => x.ativo).map((x) => h('option', { value: x.id }, x.nome + (x.id === meuSetor ? ' (meu setor)' : ''))));
    const titulo = h('input', { type: 'text', maxlength: 120, placeholder: 'Ex.: lâmpada queimada na câmara fria 2' });
    const desc = h('textarea', { placeholder: 'O que aconteceu, onde, o que precisa ser feito' });
    const critico = h('input', { type: 'checkbox' });
    const padrao = isoParaLocal(new Date(Date.now() + 72 * 3600_000).toISOString());
    const prazo = h('input', { type: 'datetime-local', value: padrao });
    let prazoMexido = false; // sem mexer, vale o prazo dos Ajustes (crítico/normal), calculado no servidor
    prazo.addEventListener('input', () => { prazoMexido = true; });
    critico.addEventListener('change', () => { if (!prazoMexido) prazo.value = isoParaLocal(new Date(Date.now() + (critico.checked ? 24 : 72) * 3600_000).toISOString()); });
    const prev = h('div', { class: 'fotos-mini' });
    const msg = h('div');
    const salvarBtn = h('button', { class: 'btn' }, 'Abrir pendência');
    salvarBtn.addEventListener('click', acao(async () => {
      const erro = (t) => limpar(msg, h('div', { class: 'erro-msg' }, t));
      if (!setor.value) return erro('Escolha quem precisa resolver.');
      if (titulo.value.trim().length < 4) return erro('Escreva um título curto para a pendência.');
      if (!desc.value.trim() && !blob) return erro('Conte o que aconteceu ou tire uma foto.');
      const pz = prazoMexido ? prazoLocalParaISO(prazo.value) : { iso: null };
      if (pz.erro) return erro(pz.erro);
      const id = uuid();
      const pasta = `${ehGerencia() ? setor.value : meuSetor}/pend-${id}`;
      await enfileirar({
        id, rpc: 'ck_pendencia_criar', nome: `Pendência: ${titulo.value.trim()}`, setor_id: meuSetor, pasta,
        criado_em: new Date().toISOString(),
        arquivos: blob ? [{ chave: 'foto_antes', blob }] : [],
        payload: {
          id, setor_responsavel: setor.value, titulo: titulo.value.trim(), descricao: desc.value.trim() || null,
          prazo: pz.iso, criado_em: new Date().toISOString(), critico: critico.checked, foto_antes_chave: blob ? 'foto_antes' : null, audio_chave: null,
        },
      });
      fechar();
      toast(navigator.onLine ? 'Enviando a pendência…' : 'Pendência guardada. Ela é enviada quando o sinal voltar.', 4000);
      await sincronizar();
      lista(main);
    }));
    return h('div', null,
      h('h2', null, 'Nova pendência'),
      h('p', { class: 'suave pequeno' }, 'Use para algo que precisa ser resolvido por outro setor (ou pelo seu) e não apareceu num checklist.'),
      msg,
      h('label', { class: 'campo' }, h('span', null, 'Quem precisa resolver?'), setor),
      h('label', { class: 'campo' }, h('span', null, 'Título'), titulo),
      h('label', { class: 'campo' }, h('span', null, 'Descrição'), desc),
      h('label', { class: 'check' }, critico, 'É crítico (segurança do alimento ou das pessoas)'),
      h('label', { class: 'campo' }, h('span', null, 'Prazo'), prazo),
      h('button', { class: 'foto-btn', type: 'button', onclick: async () => { blob = await tirarFoto(); if (blob) limpar(prev, h('img', { src: urlBlob(blob), alt: 'Foto do problema' })); } }, ic('camera', 20), 'Foto do problema (opcional)'),
      prev,
      h('div', { class: 'acoes' }, h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'), salvarBtn));
  });
}

// ------------------------------------------------------------------ detalhe
async function detalhe(main, id) {
  limpar(main, esqueleto(18, 40, 260, 120));
  // sem internet: mostra a última versão guardada (só para consulta)
  let emCache = null;
  const dados = await comMemoria(`pend_det:${id}`, async () => {
    const [{ data: p0, error: e0 }, { data: c0 }, { data: pe0 }, { data: ev0 }] = await Promise.all([
      sb.from('ck_pendencias').select('*').eq('id', id).maybeSingle(),
      sb.from('ck_comentarios').select('id, texto, criado_em, usuario_id').eq('pendencia_id', id).order('criado_em'),
      sb.from('ck_perfis').select('id, nome'),
      sb.from('ck_pendencia_eventos').select('id, tipo, detalhe, criado_em, usuario_id').eq('pendencia_id', id).order('criado_em'),
    ]);
    if (e0) throw e0;
    return { p: p0, comentarios: c0, pessoas: pe0, eventos: ev0 };
  }, (_d, daMemoria, em) => { if (daMemoria) emCache = em; });
  if (!dados) {
    return limpar(main, h('a', { class: 'voltar-link', href: '#/pendencias' }, ic('voltar', 16), 'Pendências'), h('div', { class: 'vazio' }, 'Sem internet e esta pendência ainda não foi aberta neste celular.'));
  }
  const offline = !navigator.onLine;
  const { p, comentarios, pessoas, eventos } = dados;
  if (!p) return limpar(main, h('a', { class: 'voltar-link', href: '#/pendencias' }, ic('voltar', 16), 'Pendências'), h('div', { class: 'vazio' }, 'Pendência não encontrada.'));

  const nome = (uid) => pessoas?.find((x) => x.id === uid)?.nome || '—';
  const urls = offline ? {} : await urlsAssinadas([p.foto_antes_url, p.foto_depois_url, p.audio_url]);

  const meuSetor = estado.perfil.setor_id;
  const souResponsavel = ehGerencia() || meuSetor === p.setor_responsavel;
  const souQuemAbriu = ehGerencia() || estado.sessao.user.id === p.aberta_por;
  const vencida = ABERTAS.includes(p.status) && new Date(p.prazo) < new Date();

  const foto = (url, legenda) => url ? h('figure', { style: { margin: 0 } },
    h('img', { src: url, alt: legenda, style: { borderRadius: '8px', maxHeight: '260px', objectFit: 'cover', cursor: 'zoom-in' }, onclick: () => verFoto(url) }),
    h('figcaption', { class: 'suave pequeno' }, legenda)) : null;

  const acoes = h('div', { class: 'acoes' });
  // sem internet: só consulta (nenhum botão de ação)
  if (!offline && souResponsavel && ['aberta', 'reaberta'].includes(p.status)) {
    acoes.append(h('button', { class: 'btn sec', onclick: acao(() => mudar('ck_pendencia_iniciar', { p_id: id }, 'Marcada como em andamento.')) }, 'Comecei a resolver'));
  }
  if (!offline && souResponsavel && ABERTAS.includes(p.status)) {
    acoes.append(h('button', { class: 'btn', onclick: () => resolver(p) }, 'Marcar como resolvida'));
  }
  if (!offline && souQuemAbriu && p.status === 'resolvida') {
    acoes.append(
      h('button', { class: 'btn', onclick: acao(() => mudar('ck_pendencia_confirmar', { p_id: id }, 'Pendência confirmada.')) }, 'Confirmar que resolveu'),
      h('button', { class: 'btn perigo', onclick: () => reabrir(p) }, 'Não resolveu: reabrir'));
  }
  if (!offline && souResponsavel && ABERTAS.includes(p.status)) {
    acoes.append(h('button', { class: 'btn sec', onclick: () => reatribuir(p) }, 'Passar para outro setor'));
  }
  if (!offline && ehGerencia() && ABERTAS.includes(p.status)) {
    acoes.append(h('button', { class: 'btn sec', onclick: () => alterarPrazo(p) }, 'Alterar prazo'));
  }

  async function mudar(funcao, args, ok) {
    const { error: e } = await sb.rpc(funcao, args);
    if (e) return toast(msgErro(e), 5000);
    toast(ok);
    detalhe(main, id);
  }

  function resolver(pend) {
    let blob = null;
    modal((fechar) => {
      const texto = h('textarea', { placeholder: 'O que foi feito?' });
      const prev = h('div', { class: 'fotos-mini' });
      const msg = h('div');
      const salvarBtn = h('button', { class: 'btn' }, 'Salvar como resolvida');
      salvarBtn.addEventListener('click', async () => {
        if (!texto.value.trim()) return limpar(msg, h('div', { class: 'erro-msg' }, 'Escreva o que foi feito.'));
        if (!blob) return limpar(msg, h('div', { class: 'erro-msg' }, 'Tire a foto de como ficou.'));
        salvarBtn.disabled = true; salvarBtn.textContent = 'Enviando…';
        try {
          const pasta = ehGerencia() ? pend.setor_responsavel : meuSetor;
          const caminho = await enviarArquivo(`${pasta}/pend-${pend.id}/${uuid()}.jpg`, blob);
          const { error: e } = await sb.rpc('ck_pendencia_resolver', { p_id: pend.id, p_texto: texto.value, p_foto_url: caminho });
          if (e) throw e;
          fechar(); toast('Pendência resolvida. Quem abriu vai conferir.'); detalhe(main, id);
        } catch (e) {
          salvarBtn.disabled = false; salvarBtn.textContent = 'Salvar como resolvida';
          limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e)));
        }
      });
      return h('div', null,
        h('h2', null, 'Marcar como resolvida'),
        msg,
        h('label', { class: 'campo' }, h('span', null, 'O que foi feito?'), texto),
        h('button', { class: 'foto-btn', onclick: async () => { blob = await tirarFoto(); if (blob) limpar(prev, h('img', { src: urlBlob(blob), alt: 'Foto de como ficou' })); } }, ic('camera', 20), 'Foto de como ficou'),
        prev,
        h('div', { class: 'acoes' }, h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'), salvarBtn));
    });
  }

  function reabrir(pend) {
    modal((fechar) => {
      const motivo = h('textarea', { placeholder: 'O que ainda está errado?' });
      return h('div', null,
        h('h2', null, 'Reabrir pendência'),
        h('label', { class: 'campo' }, h('span', null, 'Por que não ficou resolvido?'), motivo),
        h('div', { class: 'acoes' },
          h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
          h('button', { class: 'btn perigo', onclick: acao(async () => {
            if (!motivo.value.trim()) return toast('Escreva o que ainda está errado.');
            const { error: e } = await sb.rpc('ck_pendencia_reabrir', { p_id: pend.id, p_motivo: motivo.value.trim() });
            if (e) return toast(msgErro(e), 5000);
            fechar(); toast('Pendência reaberta.'); detalhe(main, id);
          }) }, 'Reabrir')));
    });
  }

  function alterarPrazo(pend) {
    const local = isoParaLocal(pend.prazo); // sempre no horário de Fortaleza, qualquer que seja o fuso do aparelho
    modal((fechar) => {
      const campo = h('input', { type: 'datetime-local', value: local });
      const motivo = h('textarea', { placeholder: 'Ex.: aguardando a chegada da peça' });
      return h('div', null,
        h('h2', null, 'Alterar prazo'),
        h('label', { class: 'campo' }, h('span', null, 'Novo prazo'), campo),
        h('label', { class: 'campo' }, h('span', null, 'Motivo (fica registrado)'), motivo),
        h('div', { class: 'acoes' },
          h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
          h('button', { class: 'btn', onclick: acao(async () => {
            const pz = prazoLocalParaISO(campo.value);
            if (pz.erro) return toast(pz.erro, 4000);
            if (!motivo.value.trim()) return toast('Escreva o motivo.');
            const { error: e } = await sb.rpc('ck_pendencia_alterar_prazo', { p_id: pend.id, p_prazo: pz.iso, p_motivo: motivo.value.trim() });
            if (e) return toast(msgErro(e), 5000);
            fechar(); toast('Prazo alterado.'); detalhe(main, id);
          }) }, 'Salvar')));
    });
  }

  function reatribuir(pend) {
    modal((fechar) => {
      const setor = h('select', null, h('option', { value: '' }, 'Escolha o setor'),
        estado.setores.filter((x) => x.ativo && x.id !== pend.setor_responsavel).map((x) => h('option', { value: x.id }, x.nome)));
      const motivo = h('textarea', { placeholder: 'Ex.: o problema é da parte elétrica' });
      return h('div', null,
        h('h2', null, 'Passar para outro setor'),
        h('label', { class: 'campo' }, h('span', null, 'Quem precisa resolver agora?'), setor),
        h('label', { class: 'campo' }, h('span', null, 'Por quê?'), motivo),
        h('div', { class: 'acoes' },
          h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
          h('button', { class: 'btn', onclick: acao(async () => {
            if (!setor.value) return toast('Escolha o setor.');
            if (!motivo.value.trim()) return toast('Escreva o motivo.');
            const { error: e } = await sb.rpc('ck_pendencia_reatribuir', { p_id: pend.id, p_setor: setor.value, p_motivo: motivo.value.trim() });
            if (e) return toast(msgErro(e), 5000);
            fechar(); toast('Pendência passada para outro setor.'); detalhe(main, id);
          }) }, 'Passar adiante')));
    });
  }

  const caixaComentario = h('textarea', { placeholder: 'Escreva um comentário' });
  limpar(main,
    h('a', { class: 'voltar-link', href: '#/pendencias' }, ic('voltar', 16), 'Pendências'),
    offline ? avisoCache(emCache) : null,
    h('h1', null, p.titulo),
    h('div', { class: 'chips' },
      h('span', { class: `etiqueta ${vencida ? 'atrasado' : p.status === 'confirmada' ? 'feito' : 'pendente'}` }, vencida ? 'Vencida' : STATUS_PEND[p.status]),
      p.critico ? h('span', { class: 'etiqueta atrasado' }, 'Item crítico') : null),
    h('div', { class: 'bloco' },
      p.area_id ? h('p', null, h('b', null, 'Área: '), areaNome(p.area_id), p.aspecto_id ? ` · ${aspectoNome(p.aspecto_id)}` : '') : null,
      h('p', null, h('b', null, 'De: '), setorNome(p.setor_origem), h('br'), h('b', null, 'Para: '), setorNome(p.setor_responsavel), h('br'),
        h('b', null, 'Prazo: '), h('span', { style: vencida ? { color: 'var(--problema)', fontWeight: 700 } : null }, dataHora(p.prazo))),
      p.descricao ? h('p', null, h('b', null, 'O que aconteceu: '), p.descricao) : null,
      urls[p.audio_url] ? h('audio', { controls: true, src: urls[p.audio_url], style: { width: '100%', marginBottom: '.8rem' } }) : null,
      h('div', { class: 'grade-2' }, foto(urls[p.foto_antes_url], 'Como estava'), foto(urls[p.foto_depois_url], 'Como ficou')),
      p.resolucao_texto ? h('p', { style: { marginTop: '.8rem' } }, h('b', null, 'O que foi feito: '), p.resolucao_texto) : null,
      p.execucao_id ? h('p', null, h('a', { href: `#/execucao/${p.execucao_id}` }, 'Ver o checklist de origem')) : null,
      acoes),
    h('div', { class: 'bloco' },
      h('h2', null, 'Andamento'),
      h('ul', { class: 'linha-tempo' }, (eventos || []).length
        ? eventos.map((ev) => h('li', null,
            h('b', null, ROTULO_EVENTO[ev.tipo] || ev.tipo), ` por ${nome(ev.usuario_id)} em ${dataHora(ev.criado_em)}`,
            ev.detalhe ? h('div', { class: 'suave pequeno' }, ev.detalhe) : null))
        : [h('li', null, h('b', null, 'Aberta'), ` por ${nome(p.aberta_por)} em ${dataHora(p.criado_em)}`),
          p.resolvida_em ? h('li', null, h('b', null, 'Resolvida'), ` por ${nome(p.resolvida_por)} em ${dataHora(p.resolvida_em)}`) : null,
          p.confirmada_em ? h('li', null, h('b', null, 'Confirmada'), ` por ${nome(p.confirmada_por)} em ${dataHora(p.confirmada_em)}`) : null])),
    h('div', { class: 'bloco' },
      h('h2', null, 'Comentários'),
      (comentarios || []).length ? comentarios.map((c) => h('div', { class: 'comentario' },
        h('div', { class: 'suave pequeno' }, `${nome(c.usuario_id)}, ${dataHora(c.criado_em)}`), c.texto)) : h('p', { class: 'suave' }, 'Nenhum comentário.'),
      offline ? null : caixaComentario,
      offline ? null : h('div', { class: 'acoes' }, h('button', { class: 'btn sec', onclick: acao(async () => {
        if (!caixaComentario.value.trim()) return;
        const { error: e } = await sb.from('ck_comentarios').insert({ pendencia_id: id, texto: caixaComentario.value.trim(), usuario_id: estado.sessao.user.id });
        if (e) return toast(msgErro(e), 5000);
        detalhe(main, id);
      }) }, 'Comentar'))));
}
