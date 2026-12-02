// Pendências (ações corretivas)
import { sb, msgErro, urlsAssinadas, enviarArquivo } from '../supa.js';
import { estado, ehGerencia, setorNome, areaNome, aspectoNome, comMemoria } from '../estado.js';
import { tirarFoto, urlBlob } from '../media.js';
import { h, limpar, toast, modal, verFoto, dataHora, uuid, STATUS_PEND, esqueleto } from '../ui.js';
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

  limpar(main, h('h1', null, 'Pendências'), abas, seletorSetor, seletorArea, chips, area);

  if (!navigator.onLine) return limpar(area, h('div', { class: 'vazio' }, 'As pendências precisam de internet. Assim que o sinal voltar, elas aparecem aqui.'));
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
    }, (data) => limpar(area, data.length ? data.map(cartaoPendencia) : h('div', { class: 'vazio' }, 'Nenhuma pendência aqui.')));
  } catch (e) {
    limpar(area, h('div', { class: 'erro-msg' }, msgErro(e)));
  }
}

// ------------------------------------------------------------------ detalhe
async function detalhe(main, id) {
  if (!navigator.onLine) {
    return limpar(main, h('a', { class: 'voltar-link', href: '#/pendencias' }, ic('voltar', 16), 'Pendências'), h('div', { class: 'vazio' }, 'Precisa de internet para abrir a pendência.'));
  }
  limpar(main, esqueleto(18, 40, 260, 120));
  const [{ data: p, error }, { data: comentarios }, { data: pessoas }, { data: eventos }] = await Promise.all([
    sb.from('ck_pendencias').select('*').eq('id', id).maybeSingle(),
    sb.from('ck_comentarios').select('id, texto, criado_em, usuario_id').eq('pendencia_id', id).order('criado_em'),
    sb.from('ck_perfis').select('id, nome'),
    sb.from('ck_pendencia_eventos').select('id, tipo, detalhe, criado_em, usuario_id').eq('pendencia_id', id).order('criado_em'),
  ]);
  if (error) throw error;
  if (!p) return limpar(main, h('a', { class: 'voltar-link', href: '#/pendencias' }, ic('voltar', 16), 'Pendências'), h('div', { class: 'vazio' }, 'Pendência não encontrada.'));

  const nome = (uid) => pessoas?.find((x) => x.id === uid)?.nome || '—';
  const urls = await urlsAssinadas([p.foto_antes_url, p.foto_depois_url, p.audio_url]);

  const meuSetor = estado.perfil.setor_id;
  const souResponsavel = ehGerencia() || meuSetor === p.setor_responsavel;
  const souQuemAbriu = ehGerencia() || estado.sessao.user.id === p.aberta_por;
  const vencida = ABERTAS.includes(p.status) && new Date(p.prazo) < new Date();

  const foto = (url, legenda) => url ? h('figure', { style: { margin: 0 } },
    h('img', { src: url, alt: legenda, style: { borderRadius: '8px', maxHeight: '260px', objectFit: 'cover', cursor: 'zoom-in' }, onclick: () => verFoto(url) }),
    h('figcaption', { class: 'suave pequeno' }, legenda)) : null;

  const acoes = h('div', { class: 'acoes' });
  if (souResponsavel && ['aberta', 'reaberta'].includes(p.status)) {
    acoes.append(h('button', { class: 'btn sec', onclick: () => mudar('ck_pendencia_iniciar', { p_id: id }, 'Marcada como em andamento.') }, 'Comecei a resolver'));
  }
  if (souResponsavel && ABERTAS.includes(p.status)) {
    acoes.append(h('button', { class: 'btn', onclick: () => resolver(p) }, 'Marcar como resolvida'));
  }
  if (souQuemAbriu && p.status === 'resolvida') {
    acoes.append(
      h('button', { class: 'btn', onclick: () => mudar('ck_pendencia_confirmar', { p_id: id }, 'Pendência confirmada.') }, 'Confirmar que resolveu'),
      h('button', { class: 'btn perigo', onclick: () => reabrir(p) }, 'Não resolveu: reabrir'));
  }
  if (souResponsavel && ABERTAS.includes(p.status)) {
    acoes.append(h('button', { class: 'btn sec', onclick: () => reatribuir(p) }, 'Passar para outro setor'));
  }
  if (ehGerencia() && ABERTAS.includes(p.status)) {
    acoes.append(h('button', { class: 'btn sec', onclick: () => alterarPrazo(p) }, 'Alterar prazo'));
  }

  async function mudar(funcao, args, ok) {
    const { error: e } = await sb.rpc(funcao, args);
    if (e) return toast(msgErro(e));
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
          h('button', { class: 'btn perigo', onclick: async () => {
            const { error: e } = await sb.rpc('ck_pendencia_reabrir', { p_id: pend.id, p_motivo: motivo.value });
            if (e) return toast(msgErro(e));
            fechar(); toast('Pendência reaberta.'); detalhe(main, id);
          } }, 'Reabrir')));
    });
  }

  function alterarPrazo(pend) {
    const local = new Date(new Date(pend.prazo).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    modal((fechar) => {
      const campo = h('input', { type: 'datetime-local', value: local });
      const motivo = h('textarea', { placeholder: 'Ex.: aguardando a chegada da peça' });
      return h('div', null,
        h('h2', null, 'Alterar prazo'),
        h('label', { class: 'campo' }, h('span', null, 'Novo prazo'), campo),
        h('label', { class: 'campo' }, h('span', null, 'Motivo (fica registrado)'), motivo),
        h('div', { class: 'acoes' },
          h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
          h('button', { class: 'btn', onclick: async () => {
            if (!motivo.value.trim()) return toast('Escreva o motivo.');
            const { error: e } = await sb.rpc('ck_pendencia_alterar_prazo', { p_id: pend.id, p_prazo: new Date(campo.value).toISOString(), p_motivo: motivo.value });
            if (e) return toast(msgErro(e));
            fechar(); toast('Prazo alterado.'); detalhe(main, id);
          } }, 'Salvar')));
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
          h('button', { class: 'btn', onclick: async () => {
            if (!setor.value) return toast('Escolha o setor.');
            if (!motivo.value.trim()) return toast('Escreva o motivo.');
            const { error: e } = await sb.rpc('ck_pendencia_reatribuir', { p_id: pend.id, p_setor: setor.value, p_motivo: motivo.value });
            if (e) return toast(msgErro(e));
            fechar(); toast('Pendência passada para outro setor.'); detalhe(main, id);
          } }, 'Passar adiante')));
    });
  }

  const caixaComentario = h('textarea', { placeholder: 'Escreva um comentário' });
  limpar(main,
    h('a', { class: 'voltar-link', href: '#/pendencias' }, ic('voltar', 16), 'Pendências'),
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
      caixaComentario,
      h('div', { class: 'acoes' }, h('button', { class: 'btn sec', onclick: async () => {
        if (!caixaComentario.value.trim()) return;
        const { error: e } = await sb.from('ck_comentarios').insert({ pendencia_id: id, texto: caixaComentario.value.trim(), usuario_id: estado.sessao.user.id });
        if (e) return toast(msgErro(e));
        detalhe(main, id);
      } }, 'Comentar'))));
}
