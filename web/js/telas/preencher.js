// Preenchimento do checklist: uma pergunta por tela.
// Tudo fica salvo no celular a cada toque (rascunho), inclusive fotos e áudio.
import { estado, carregarBase, checklist, setorNome, aspectoNome, aspectoPorId } from '../estado.js';
import { rascunhos } from '../idb.js';
import { enfileirar, sincronizar } from '../sync.js';
import { urlAssinada, sb } from '../supa.js';
import { tirarFoto, novoGravador, urlBlob } from '../media.js';
import { calcularNota, respostaEfetiva, dentroPadrao, ehTipoQuestionario, questionarioRespondido, calcularPorAspecto, perguntaDaArea, NOME_SEMAFORO } from '../nota.js';
import { rascunhoVigente } from '../rascunho.js';
import { h, limpar, toast, modal, verFoto, uuid, hojeISO, dataBR, confirmar } from '../ui.js';
import { carregarPendenciasSetor } from './inicio.js';
import { ic } from '../icones.js';

let ck, r, raiz, gravador, timerGravacao, baseEmTela, areaInsp, lista, chave;
const ehQuestionario = () => ck.tipo === 'questionario';
// inspeção da Qualidade: avalia uma ÁREA (Pão, Salgado...) em vários ASPECTOS (Higienização, Pragas...)
const ehInsp = () => ck.tipo === 'inspecao';
const ROTULO_INSP = { ok: 'Conforme', problema: 'Não conforme', na: 'Não se aplica' };
const ROTULO_CK = { ok: 'Está OK', problema: 'Tem problema', na: 'Não usamos hoje' };
const rotulo = (v) => (ehInsp() ? ROTULO_INSP : ROTULO_CK)[v];
const nomeDoItem = () => (ehQuestionario() ? 'questionário' : ehInsp() ? 'inspeção' : 'checklist');
// setor que resolve por padrão a não conformidade do aspecto da pergunta
const setorPadrao = (p) => aspectoPorId(p.aspecto_id)?.setor_responsavel_id || null;

export async function render(el, [checklistId, areaId]) {
  raiz = el;
  await carregarBase().catch(() => {});
  ck = checklist(checklistId);
  if (!ck) {
    limpar(el, h('main', null, h('div', { class: 'erro-msg' }, 'Checklist não encontrado neste celular. Abra o app com internet uma vez para baixar os checklists.'),
      h('a', { class: 'btn sec', href: '#/inicio' }, 'Voltar ao início')));
    return;
  }
  if (ehQuestionario() && ck.valido_ate && ck.valido_ate < hojeISO()) {
    limpar(el, h('main', null, h('div', { class: 'erro-msg' }, `Este questionário foi encerrado em ${dataBR(ck.valido_ate)}.`),
      h('a', { class: 'btn sec', href: '#/inicio' }, 'Voltar ao início')));
    return;
  }
  areaInsp = null; lista = ck.perguntas; chave = ck.id;
  if (ehInsp()) {
    areaInsp = estado.areas.find((a) => a.id === areaId && a.ativo);
    if (!areaInsp) {
      limpar(el, h('main', null, h('div', { class: 'erro-msg' }, 'Escolha a área que será inspecionada na tela inicial.'),
        h('a', { class: 'btn sec', href: '#/inicio' }, 'Voltar ao início')));
      return;
    }
    // só as perguntas que valem para esta área, agrupadas por aspecto (Higienização, Pragas...)
    const ordemAsp = (id) => { const i = estado.aspectos.findIndex((a) => a.id === id); return i < 0 ? 999 : i; };
    lista = ck.perguntas.filter((q) => perguntaDaArea(q, areaInsp.id))
      .sort((a, b) => ordemAsp(a.aspecto_id) - ordemAsp(b.aspecto_id) || a.ordem - b.ordem);
    chave = `insp:${ck.id}:${areaInsp.id}`; // um rascunho por área
  }
  // quando este celular baixou o cadastro: o servidor só exige as perguntas que já existiam nesse momento
  baseEmTela = estado.baseEm ? new Date(estado.baseEm).toISOString() : null;
  r = await rascunhos.get(chave);
  // rascunho de outro dia (ou de outra pessoa) não vale: começa um novo
  if (r && !rascunhoVigente(ck, r, { hoje: hojeISO(), usuarioId: estado.sessao?.user?.id })) {
    await rascunhos.del(chave);
    r = null;
    toast('O rascunho antigo deste checklist foi descartado. Comece de novo.', 5000);
  }
  if (!r) {
    r = { checklist_id: chave, ck_id: ck.id, area_id: areaInsp?.id || null, id: uuid(), setor_id: ck.setor_id, versao: ck.versao, criado_em: new Date().toISOString(),
      data_ref: hojeISO(), usuario_id: estado.sessao?.user?.id || null, idx: 0, respostas: {} };
    await salvar();
  }
  // perguntas que saíram do checklist depois que o rascunho começou
  const ids = new Set(lista.map((p) => p.id));
  Object.keys(r.respostas).forEach((k) => { if (!ids.has(k)) delete r.respostas[k]; });
  r.idx = Math.min(r.idx || 0, lista.length);
  desenhar();
}

const salvar = () => rascunhos.put(r);
const perguntas = () => lista;

// Gravação de áudio: guarda a resposta dona da gravação. Ao sair da tela (botão voltar do Android,
// troca de rota) a gravação é encerrada e salva NA PERGUNTA EM QUE COMEÇOU, e o microfone é desligado.
async function finalizarGravacao() {
  if (!gravador) return;
  clearInterval(timerGravacao);
  const g = gravador; gravador = null;
  try { g.resp.audio = await g.parar(); await salvar(); } catch (e) { console.warn('áudio', e); }
}
function cancelarGravacao() {
  if (!gravador) return;
  clearInterval(timerGravacao);
  try { gravador.cancelar(); } catch { /* */ }
  gravador = null;
}
export function aoSair() {
  if (gravador) finalizarGravacao().then(() => toast('A gravação de áudio foi encerrada e guardada.'));
}
const resp = (p) => (r.respostas[p.id] ||= { fotos: { problema: [], depois: [], evidencia: [] } });

// ------------------------------------------------------------------ regras
const MSG_QUESTIONARIO = { texto: 'Escreva a resposta', escolha: 'Escolha uma opção', multipla: 'Marque pelo menos uma opção', escala: 'Escolha uma nota' };

function falta(p) {
  if (p.automatica) return null;
  if (ehTipoQuestionario(p.tipo)) {
    if (questionarioRespondido(p, r.respostas[p.id])) return null;
    return p.obrigatoria === false ? null : MSG_QUESTIONARIO[p.tipo];
  }
  const x = r.respostas[p.id];
  if (!x) return p.tipo === 'informativo' ? 'Digite o número' : p.tipo === 'numero' ? 'Digite o número' : 'Escolha uma resposta';
  if (p.tipo === 'informativo') return (x.valor_numerico === '' || x.valor_numerico == null) ? 'Digite o número' : null;
  const e = respostaEfetiva(p, x);
  if (e === null) return p.tipo === 'numero' ? 'Digite o número' : 'Escolha uma resposta';
  if (e === 'na') return null;
  if (e === 'ok') return (p.foto_obrigatoria === 'sempre' && !x.fotos.evidencia.length) ? 'Falta a foto' : null;
  if (!x.descricao?.trim() && !x.audio) return 'Conte o que aconteceu';
  if (!x.fotos.problema.length) return 'Falta a foto do problema';
  if (ehInsp()) return (x.setor_responsavel || setorPadrao(p)) ? null : 'Escolha quem precisa resolver'; // quem inspeciona não resolve: abre pendência
  if (x.resolvido_na_hora === undefined || x.resolvido_na_hora === null) return 'Diga se conseguiu resolver';
  if (x.resolvido_na_hora && !x.fotos.depois.length) return 'Falta a foto de como ficou';
  if (!x.resolvido_na_hora && !x.setor_responsavel) return 'Escolha quem precisa resolver';
  return null;
}
const completa = (p) => !falta(p);
const primeiraIncompleta = () => { const i = perguntas().findIndex((p) => !completa(p)); return i < 0 ? perguntas().length : i; };

// ------------------------------------------------------------------ desenho
function desenhar() {
  const total = perguntas().length;
  const noResumo = r.idx >= total;
  const p = perguntas()[r.idx];

  const corpo = h('div', { class: 'preencher' },
    topo(total, noResumo),
    noResumo ? telaResumo() : telaPergunta(p));
  limpar(raiz, corpo, rodape(p, noResumo));
  window.scrollTo(0, 0);
  const t = raiz.querySelector('.pergunta .texto, h1');
  t && t.focus({ preventScroll: true });
}

function topo(total, noResumo) {
  const limite = primeiraIncompleta();
  return h('div', { class: 'preencher-topo' },
    h('div', { class: 'linha' },
      h('button', { class: 'btn-x', 'aria-label': 'Sair do checklist', onclick: sairDoChecklist }, ic('fechar', 18)),
      h('div', { class: 'titulo' }, ck.nome, h('small', null, ehInsp() ? areaInsp.nome : setorNome(ck.setor_id))),
      h('div', { class: 'contador' }, noResumo ? 'Resumo' : `${r.idx + 1} de ${total}`)),
    h('div', { class: 'fatias', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': perguntas().filter(completa).length },
      perguntas().map((p, i) => {
        const e = completa(p) ? (respostaEfetiva(p, r.respostas[p.id]) || (ehTipoQuestionario(p.tipo) ? 'info' : null)) : null;
        const cls = [e === 'info' ? 'info' : e || '', i === r.idx ? 'atual' : ''].join(' ');
        return h('button', { class: cls, disabled: i > limite, 'aria-label': `Pergunta ${i + 1}`, onclick: () => irPara(i) });
      })));
}

function telaPergunta(p) {
  const x = r.respostas[p.id];
  const area = h('div', { class: 'pergunta' },
    ehInsp() && p.aspecto_id ? h('div', { class: 'bloco-nome' }, `${areaInsp.nome} · ${aspectoNome(p.aspecto_id)}`) : p.bloco ? h('div', { class: 'bloco-nome' }, p.bloco) : null,
    ehInsp() && aspectoPorId(p.aspecto_id)?.quando_onde ? h('p', { class: 'suave pequeno', style: { margin: '-.2rem 0 .6rem' } }, `Quando: ${aspectoPorId(p.aspecto_id).quando_onde}`) : null,
    p.critico ? h('div', { class: 'critico-aviso' }, ic('alerta', 14), 'Item crítico') : null,
    h('h1', { class: 'texto', tabindex: '-1' }, p.texto),
    ehTipoQuestionario(p.tipo) && p.obrigatoria === false ? h('p', { class: 'suave pequeno' }, 'Opcional: pode pular.') : null,
    (p.como_conferir || p.foto_referencia_url) ? h('div', { class: 'como-conferir' },
      h('div', null,
        h('b', null, ehQuestionario() ? 'Orientação' : 'Como conferir'),
        p.como_conferir || null,
        p.foto_referencia_url ? h('div', null, h('button', { class: 'ver-certo', onclick: () => verCerto(p) }, ic('imagem', 16), 'Ver como é o certo')) : null)) : null);

  if (p.mostra_pendencias) area.append(listaPendencias());

  if (p.automatica) {
    area.append(respostaAutomatica(p));
    return area;
  }
  if (ehTipoQuestionario(p.tipo)) {
    area.append(campoQuestionario(p));
    return area;
  }
  if (p.tipo === 'ok_problema') {
    area.append(h('div', { class: 'respostas' },
      botaoResp(p, 'ok', '✅', rotulo('ok')),
      botaoResp(p, 'problema', '❌', rotulo('problema')),
      p.permite_na ? botaoResp(p, 'na', '➖', rotulo('na')) : null));
  } else {
    area.append(campoNumero(p));
    if (p.permite_na) area.append(h('div', { class: 'respostas' }, botaoResp(p, 'na', '➖', rotulo('na'))));
  }

  const dinamico = h('div', { id: 'dinamico' });
  area.append(dinamico);
  desenharDinamico(p, dinamico);
  if (x && p.tipo === 'informativo') { /* nada a mais */ }
  return area;
}

// ---- perguntas de questionário: texto livre, escolha única, múltipla escolha e escala ----
function campoQuestionario(p) {
  const y = resp(p);
  const opcoes = Array.isArray(p.opcoes) ? p.opcoes : [];

  if (p.tipo === 'texto') {
    const caixa = h('textarea', { 'aria-label': p.texto, placeholder: 'Escreva aqui', maxlength: 2000, rows: 5 });
    caixa.value = y.valor_texto || '';
    caixa.addEventListener('input', async () => { y.valor_texto = caixa.value; await salvar(); atualizarRodape(p); });
    return h('div', null, caixa);
  }

  if (p.tipo === 'escala') {
    const max = Number(p.valor_max) || 5;
    return h('div', null,
      h('div', { class: 'escala', role: 'radiogroup', 'aria-label': p.texto },
        Array.from({ length: max }, (_, i) => i + 1).map((n) => h('button', {
          type: 'button', class: 'opcao escala-n', role: 'radio', 'aria-checked': y.valor_numerico === n ? 'true' : 'false', 'aria-pressed': y.valor_numerico === n ? 'true' : 'false',
          onclick: async () => { y.valor_numerico = n; await salvar(); desenhar(); },
        }, String(n)))),
      h('div', { class: 'escala-legenda suave pequeno' }, h('span', null, '1 = pior'), h('span', null, `${max} = melhor`)));
  }

  const multipla = p.tipo === 'multipla';
  const escolhidas = () => (y.opcoes_escolhidas ||= []);
  return h('div', { class: 'opcoes-lista', role: multipla ? 'group' : 'radiogroup', 'aria-label': p.texto },
    multipla ? h('p', { class: 'suave pequeno' }, 'Pode marcar mais de uma.') : null,
    opcoes.map((o) => {
      const marcado = escolhidas().includes(o);
      return h('button', {
        type: 'button', class: 'opcao opcao-lista', 'aria-pressed': marcado ? 'true' : 'false',
        onclick: async () => {
          if (multipla) y.opcoes_escolhidas = marcado ? escolhidas().filter((x) => x !== o) : [...escolhidas(), o];
          else y.opcoes_escolhidas = [o];
          await salvar();
          desenhar();
          if (!multipla) setTimeout(() => proxima(), 280); // escolha única: passa sozinho para a próxima
        },
      }, h('span', { class: 'caixa-marca', 'aria-hidden': 'true' }, marcado ? ic('ok', 14) : null), o);
    }));
}

function botaoResp(p, valor, emoji, rotulo) {
  const x = r.respostas[p.id];
  const marcado = x?.resposta === valor;
  return h('button', {
    class: `resp ${valor}`, 'aria-pressed': marcado ? 'true' : 'false',
    onclick: async () => {
      const y = resp(p);
      y.resposta = valor;
      if (valor === 'na') y.valor_numerico = null;
      await salvar();
      // "Está OK" e "Não usamos hoje" já passam para a próxima quando não falta nada
      if (valor !== 'problema' && completa(p)) {
        desenhar();
        setTimeout(() => proxima(), 280);
      } else desenhar();
    },
  }, h('span', { class: 'bola', 'aria-hidden': 'true' }, ic(valor, valor === 'na' ? 18 : 22)), rotulo);
}

function campoNumero(p) {
  const x = r.respostas[p.id];
  const valorTxt = x && x.valor_numerico !== null && x.valor_numerico !== undefined ? String(x.valor_numerico).replace('.', ',') : '';
  const input = h('input', {
    type: 'text', inputmode: 'decimal', autocomplete: 'off', value: valorTxt,
    'aria-label': 'Digite o número', placeholder: '0',
  });
  const sinal = h('button', { class: 'btn-sinal', type: 'button', 'aria-label': 'Trocar sinal (negativo/positivo)', title: 'Negativo / positivo' }, '±');

  const aplicar = async () => {
    const limpo = input.value.replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, '');
    const y = resp(p);
    if (y.resposta === 'na') y.resposta = null;
    y.valor_numerico = limpo === '' || limpo === '-' || Number.isNaN(Number(limpo)) ? null : Number(limpo);
    await salvar();
    desenharDinamico(p, document.getElementById('dinamico'));
    atualizarRodape(p);
  };
  input.addEventListener('input', aplicar);
  sinal.addEventListener('click', () => {
    input.value = input.value.startsWith('-') ? input.value.slice(1) : '-' + input.value;
    aplicar(); input.focus();
  });

  const ehTemperatura = /°\s*c|ºc/i.test(p.unidade || '');
  return h('div', null,
    h('div', { class: 'padrao' }, ic('numero', 18), p.tipo === 'informativo' ? 'Digite o número' : `Digite o número${p.texto_padrao ? '. ' + juntarUnidade(p.texto_padrao) + '.' : ''}`),
    h('div', { class: 'numero-caixa' },
      (ehTemperatura || (p.valor_max !== null && Number(p.valor_max) < 0)) ? sinal : null,
      input,
      p.unidade ? h('span', { class: 'unidade' }, p.unidade) : null),
    p.tipo === 'informativo' ? h('p', { class: 'suave pequeno' }, 'Só para registro: não entra na nota.') : null);
}

// espaço que não quebra entre número e unidade: "-30 °C" fica sempre na mesma linha
const juntarUnidade = (t) => t.replace(/(\d) (°C|ºC|%|kg|mg\/L)/g, '$1\u00a0$2');

function desenharDinamico(p, el) {
  if (!el) return;
  const x = r.respostas[p.id];
  const partes = [];
  if (p.tipo === 'numero' && x && x.resposta !== 'na') {
    const d = dentroPadrao(x.valor_numerico, p.valor_min, p.valor_max);
    if (d !== null) partes.push(h('div', { class: `classificacao ${d ? 'dentro' : 'fora'}`, role: 'status' }, d ? 'Dentro do padrão' : 'Fora do padrão'));
  }
  const e = respostaEfetiva(p, x);
  if (e === 'ok' && p.foto_obrigatoria === 'sempre') {
    partes.push(passo(ic('camera', 14), 'Tire a foto', x.fotos.evidencia.length > 0, blocoFotos(p, 'evidencia', 'Tirar foto')));
  }
  if (e === 'problema') partes.push(passosProblema(p, x));
  limpar(el, partes);
}

function passo(n, titulo, feito, ...conteudo) {
  return h('div', { class: `passo ${feito ? 'feito' : ''}` },
    h('h3', null, h('span', { class: 'n', 'aria-hidden': 'true' }, feito ? ic('ok', 14) : n), titulo), conteudo);
}

function passosProblema(p, x) {
  if (ehInsp()) return passosNaoConformidade(p, x);
  const desc = h('textarea', { 'aria-label': 'O que aconteceu?', placeholder: 'Escreva curto, ou grave um áudio', maxlength: 600 });
  desc.value = x.descricao || '';
  desc.addEventListener('input', async () => { x.descricao = desc.value; await salvar(); atualizarRodape(p); marcarPasso1(); });
  const passo1 = passo('1', 'O que aconteceu?', !!(x.descricao?.trim() || x.audio), desc, blocoAudio(p, x));
  const marcarPasso1 = () => passo1.classList.toggle('feito', !!(x.descricao?.trim() || x.audio));

  const passo2 = passo('2', 'Foto do problema', x.fotos.problema.length > 0, blocoFotos(p, 'problema', 'Tirar foto do problema'));

  const opc = (valor, rotulo) => h('button', {
    class: 'opcao', 'aria-pressed': x.resolvido_na_hora === valor ? 'true' : 'false',
    onclick: async () => { x.resolvido_na_hora = valor; await salvar(); desenhar(); },
  }, rotulo);
  const passo3 = passo('3', 'Conseguiu resolver agora?', x.resolvido_na_hora !== undefined && x.resolvido_na_hora !== null,
    h('div', { class: 'opcoes-setor' }, opc(true, 'Sim, resolvi'), opc(false, 'Não, preciso de ajuda')));

  let passo4 = null;
  if (x.resolvido_na_hora === true) {
    passo4 = passo('4', 'Foto de como ficou', x.fotos.depois.length > 0, blocoFotos(p, 'depois', 'Tirar foto de como ficou'));
  } else if (x.resolvido_na_hora === false) {
    const setores = estado.setores.filter((s) => s.ativo);
    passo4 = passo('4', 'Quem precisa resolver?', !!x.setor_responsavel,
      h('div', { class: 'opcoes-setor' }, setores.map((s) => h('button', {
        class: 'opcao', 'aria-pressed': x.setor_responsavel === s.id ? 'true' : 'false',
        onclick: async () => { x.setor_responsavel = s.id; await salvar(); desenhar(); },
      }, s.nome))),
      x.setor_responsavel ? h('p', { class: 'suave pequeno', style: { marginTop: '.6rem' } }, `Vai abrir uma pendência para o gestor da ${setorNome(x.setor_responsavel)}.`) : null);
  }
  return h('div', null, passo1, passo2, passo3, passo4);
}

// inspeção: descrever, fotografar e dizer quem resolve (já vem o setor do aspecto). Vira pendência.
function passosNaoConformidade(p, x) {
  x.resolvido_na_hora = false;
  if (!x.setor_responsavel) { x.setor_responsavel = setorPadrao(p); salvar(); }
  const desc = h('textarea', { 'aria-label': 'O que está errado?', placeholder: 'Escreva curto, ou grave um áudio', maxlength: 600 });
  desc.value = x.descricao || '';
  desc.addEventListener('input', async () => { x.descricao = desc.value; await salvar(); atualizarRodape(p); marcarPasso1(); });
  const passo1 = passo('1', 'O que está errado?', !!(x.descricao?.trim() || x.audio), desc, blocoAudio(p, x));
  const marcarPasso1 = () => passo1.classList.toggle('feito', !!(x.descricao?.trim() || x.audio));
  const passo2 = passo('2', 'Foto do problema', x.fotos.problema.length > 0, blocoFotos(p, 'problema', 'Tirar foto do problema'));
  const padrao = setorPadrao(p);
  const passo3 = passo('3', 'Quem precisa resolver?', !!x.setor_responsavel,
    h('div', { class: 'opcoes-setor' }, estado.setores.filter((s) => s.ativo).map((s) => h('button', {
      class: 'opcao', 'aria-pressed': x.setor_responsavel === s.id ? 'true' : 'false',
      onclick: async () => { x.setor_responsavel = s.id; await salvar(); desenhar(); },
    }, s.nome, s.id === padrao ? h('small', { style: { display: 'block', fontWeight: 400, opacity: 0.75 } }, `padrão de ${aspectoNome(p.aspecto_id)}`) : null))),
    x.setor_responsavel ? h('p', { class: 'suave pequeno', style: { marginTop: '.6rem' } }, `Abre uma pendência para o gestor da ${setorNome(x.setor_responsavel)}.`) : null);
  return h('div', null, passo1, passo2, passo3);
}

function blocoFotos(p, tipo, rotulo) {
  const x = resp(p);
  const lista = x.fotos[tipo];
  return h('div', null,
    h('button', {
      class: 'foto-btn', onclick: async () => {
        const blob = await tirarFoto();
        if (!blob) return;
        lista.push(blob);
        await salvar();
        desenharDinamico(p, document.getElementById('dinamico'));
        atualizarRodape(p);
        atualizarFatias();
      },
    }, ic('camera', 22), lista.length ? 'Tirar outra foto' : rotulo),
    lista.length ? h('div', { class: 'fotos-mini' }, lista.map((b, i) => h('div', { class: 'mini' },
      h('img', { src: urlBlob(b), alt: `Foto ${i + 1}`, onclick: () => verFoto(urlBlob(b)) }),
      h('button', {
        class: 'tirar', 'aria-label': `Apagar foto ${i + 1}`, onclick: async () => {
          if (!await confirmar('Apagar esta foto?', null, 'Apagar', true)) return;
          lista.splice(i, 1); await salvar(); desenharDinamico(p, document.getElementById('dinamico')); atualizarRodape(p); atualizarFatias();
        },
      }, ic('fechar', 18))))) : null);
}

function blocoAudio(p, x) {
  const linha = h('div', { class: 'audio-linha' });
  const desenharAudio = () => {
    if (gravador && gravador.pid !== p.id) {
      limpar(linha, h('span', { class: 'suave pequeno' }, 'Há uma gravação em andamento em outra pergunta.'));
    } else if (gravador) {
      const seg = Math.floor((Date.now() - gravador.inicio) / 1000);
      limpar(linha,
        h('span', { class: 'gravando' }, `Gravando ${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}`),
        h('button', {
          class: 'btn perigo peq', onclick: async () => {
            await finalizarGravacao();
            desenharDinamico(p, document.getElementById('dinamico'));
            atualizarRodape(p);
          },
        }, ic('parar', 16), 'Parar'));
    } else if (x.audio) {
      limpar(linha,
        h('audio', { controls: true, src: urlBlob(x.audio), style: { maxWidth: '100%' } }),
        h('button', { class: 'btn sec peq', onclick: async () => { x.audio = null; await salvar(); desenharDinamico(p, document.getElementById('dinamico')); atualizarRodape(p); } }, 'Apagar áudio'));
    } else {
      limpar(linha, h('button', {
        class: 'btn sec peq', onclick: async () => {
          try {
            if (gravador) return toast('Pare a gravação que está em andamento primeiro.');
            gravador = await novoGravador();
            gravador.pid = p.id; gravador.resp = x; // a gravação pertence a ESTA pergunta
            timerGravacao = setInterval(desenharAudio, 1000);
            desenharAudio();
          } catch (e) { toast(e.message || 'Não foi possível usar o microfone.'); }
        },
      }, ic('mic', 18), 'Gravar áudio'));
    }
  };
  // tela redesenhada no meio de uma gravação desta pergunta: o contador passa a atualizar esta linha
  if (gravador && gravador.pid === p.id) { clearInterval(timerGravacao); timerGravacao = setInterval(desenharAudio, 1000); }
  desenharAudio();
  return linha;
}

// pergunta respondida pelo sistema: confere o cronograma (limpezas/preventivas atrasadas)
function respostaAutomatica(p) {
  const caixa = h('div', { class: 'auto-resp' }, h('p', { class: 'suave' }, 'Conferindo o cronograma…'));
  const y = resp(p);
  y.auto = true;
  const tipo = p.automatica === 'cr_limpeza' ? 'limpeza' : 'preventiva';
  const desenhar = (lista) => {
    if (lista === null) {
      y.resposta = null;
      return limpar(caixa, h('div', { class: 'classificacao' }, 'Sem internet: o sistema confere quando o checklist for enviado.'));
    }
    y.resposta = lista.length ? 'problema' : 'ok';
    limpar(caixa,
      h('div', { class: `classificacao ${lista.length ? 'fora' : 'dentro'}` }, lista.length ? `${lista.length} atrasada(s) no cronograma` : 'Tudo em dia no cronograma'),
      lista.length ? h('ul', { class: 'lista-auto' }, lista.map((x) => h('li', null, h('b', null, x.titulo), ` (${x.equip}, prevista ${String(x.data).split('-').reverse().join('/')})`))) : null,
      h('p', { class: 'suave pequeno' }, 'Respondido pelo sistema. Não precisa fazer nada aqui.'));
    salvar(); atualizarFatias();
  };
  if (!navigator.onLine) desenhar(null);
  else sb.rpc('ck_cr_atrasadas_tipo', { p_tipo: tipo }).then(({ data, error }) => desenhar(error ? null : data || [])).catch(() => desenhar(null));
  return caixa;
}

function listaPendencias() {
  const caixa = h('div', { class: 'bloco' }, h('p', { class: 'suave' }, 'Carregando pendências…'));
  carregarPendenciasSetor(ck.setor_id).then((lista) => {
    if (lista === null) return limpar(caixa, h('p', { class: 'suave' }, 'Sem internet: abra a aba Pendências quando o sinal voltar.'));
    const agora = new Date();
    limpar(caixa,
      h('b', null, `Pendências abertas para ${setorNome(ck.setor_id)}: ${lista.length}`),
      lista.length ? h('ul', { style: { margin: '.5rem 0 0', paddingLeft: '1.2rem' } }, lista.map((pe) => h('li', {
        style: new Date(pe.prazo) < agora ? { color: 'var(--problema)', fontWeight: 700 } : null,
      }, pe.titulo, new Date(pe.prazo) < agora ? ' (vencida)' : ''))) : h('p', { class: 'suave' }, 'Nenhuma aberta.'));
  }).catch(() => limpar(caixa, h('p', { class: 'suave' }, 'Não foi possível carregar as pendências.')));
  return caixa;
}

async function verCerto(p) {
  if (!navigator.onLine) return toast('A foto "Assim é o certo" precisa de internet.');
  const url = await urlAssinada(p.foto_referencia_url);
  if (url) verFoto(url); else toast('Foto não encontrada.');
}

// ------------------------------------------------------------------ rodapé
function rodape(p, noResumo) {
  const dentro = h('div', { class: 'dentro' });
  const voltar = h('button', { class: 'btn sec voltar', disabled: r.idx === 0, onclick: () => irPara(r.idx - 1) }, ic('voltar', 18), 'Voltar');
  if (noResumo) {
    const pronto = perguntas().every(completa);
    dentro.append(voltar, h('button', { class: 'btn', id: 'btn-enviar', disabled: !pronto, onclick: enviar }, `Enviar ${nomeDoItem()}`));
  } else {
    const ultima = r.idx === perguntas().length - 1;
    dentro.append(voltar, h('button', { class: 'btn', id: 'btn-proxima', onclick: proxima }, ultima ? 'Ver resumo' : 'Próxima', ic('seta', 18)));
  }
  const el = h('div', { class: 'rodape-fixo' }, h('div', { class: 'dentro', style: { display: 'block' } },
    h('div', { id: 'falta', class: 'pequeno', style: { textAlign: 'center', marginBottom: '.4rem', color: 'var(--problema)', fontWeight: 700 } }),
    dentro));
  setTimeout(() => atualizarRodape(p), 0);
  return el;
}

function atualizarRodape(p) {
  const b = document.getElementById('btn-proxima');
  const f = document.getElementById('falta');
  if (!b || !p) return;
  const msg = falta(p);
  b.disabled = !!msg;
  if (f) f.textContent = msg && r.respostas[p.id] ? msg : '';
  atualizarFatias();
}

function atualizarFatias() {
  const t = raiz.querySelector('.preencher-topo');
  if (t) t.replaceWith(topo(perguntas().length, r.idx >= perguntas().length));
}

async function irPara(i) {
  if (gravador) return toast('Pare a gravação primeiro.');
  r.idx = Math.max(0, Math.min(i, perguntas().length));
  await salvar();
  desenhar();
}

async function proxima() {
  const p = perguntas()[r.idx];
  if (p && !completa(p)) return toast(falta(p));
  await irPara(r.idx + 1);
}

// ------------------------------------------------------------------ resumo e envio
// resposta de questionário em uma linha (resumo)
function textoQuestionario(p, x) {
  if (!questionarioRespondido(p, x)) return p.obrigatoria === false ? ' (em branco)' : '';
  if (p.tipo === 'texto') return ' ' + (x.valor_texto.trim().length > 80 ? x.valor_texto.trim().slice(0, 80) + '…' : x.valor_texto.trim());
  if (p.tipo === 'escala') return ` ${x.valor_numerico} de ${Number(p.valor_max) || 5}`;
  return ' ' + x.opcoes_escolhidas.join(', ');
}

function telaResumo() {
  const n = calcularNota(perguntas(), r.respostas);
  const problemas = perguntas().filter((p) => respostaEfetiva(p, r.respostas[p.id]) === 'problema');
  const incompletas = perguntas().filter((p) => !completa(p));
  return h('div', null,
    h('h1', { tabindex: '-1', style: { marginTop: '.6rem' } }, 'Confira antes de enviar'),
    ehQuestionario() ? h('div', { class: 'bloco centro' },
      h('p', null, h('b', null, perguntas().filter((p) => questionarioRespondido(p, r.respostas[p.id])).length), ` de ${perguntas().length} perguntas respondidas.`))
    : [h('div', { class: 'bloco centro' },
      ehInsp() ? h('p', { class: 'suave', style: { marginBottom: '.4rem' } }, `Inspeção: ${areaInsp.nome}`) : null,
      n.nota === null ? h('p', { class: 'suave' }, 'Sem itens que contam nota.')
        : [h('div', { class: 'nota-grande' }, String(n.nota).replace('.', ',')),
          h('div', { class: `semaforo ${n.semaforo}`, style: { marginTop: '.4rem', fontSize: '1.2rem' } }, NOME_SEMAFORO[n.semaforo]),
          n.critico ? h('p', { class: 'pequeno', style: { color: 'var(--problema)', marginTop: '.5rem' } }, 'Teve item crítico com problema: a nota fica no máximo 74.') : null]),
    h('div', { class: 'resumo-numeros' },
      h('div', { class: 'ok' }, h('b', null, n.ok), 'Está OK'),
      h('div', { class: 'prob' }, h('b', null, n.problema), 'Com problema'),
      h('div', { class: 'na' }, h('b', null, n.na), ehInsp() ? 'Não se aplica' : 'Não usamos')),
    ehInsp() ? h('div', { class: 'grade-aspectos' }, Object.entries(calcularPorAspecto(perguntas(), r.respostas)).map(([id, a]) =>
      h('div', { class: `cartao-aspecto ${a.semaforo || ''}` },
        h('span', null, aspectoNome(id)),
        h('b', null, a.nota === null ? '—' : String(a.nota).replace('.', ',')),
        a.problema ? h('small', null, `${a.problema} não conforme${a.problema > 1 ? 's' : ''}`) : h('small', null, 'Tudo conforme')))) : null],
    incompletas.length ? h('div', { class: 'erro-msg' }, `Faltam ${incompletas.length} pergunta(s). Toque nelas abaixo para completar.`) : null,
    problemas.length ? h('div', { class: 'bloco' },
      h('h2', null, 'Problemas encontrados'),
      problemas.map((p) => {
        const x = r.respostas[p.id];
        return h('div', { class: 'linha-resp' },
          h('span', { class: `marca ${x.resolvido_na_hora ? 'ok' : 'problema'}` }, ic(x.resolvido_na_hora ? 'ok' : 'pendencia', 15)),
          h('div', { class: 'txt' }, h('b', null, p.texto),
            h('div', { class: 'suave pequeno' }, x.resolvido_na_hora ? 'Resolvido na hora' : `Pendência para ${setorNome(x.setor_responsavel || setorPadrao(p))}`)));
      })) : null,
    h('div', { class: 'bloco' },
      h('h2', null, 'Todas as respostas'),
      perguntas().map((p, i) => {
        const x = r.respostas[p.id];
        const e = completa(p) ? respostaEfetiva(p, x) : null;
        const opcionalVazio = !e && ehTipoQuestionario(p.tipo) && p.obrigatoria === false && completa(p);
        const marca = opcionalVazio ? h('span', { class: 'marca' }, ic('na', 15))
          : (!e && p.automatica) ? h('span', { class: 'marca' }, ic('nuvem', 15))
          : h('span', { class: `marca ${e === 'ok' || e === 'problema' ? e : !e ? 'falta' : ''}` }, ic({ ok: 'ok', problema: 'problema', na: 'na', info: 'numero' }[e] || 'alerta', 15));
        const valor = ehTipoQuestionario(p.tipo) ? textoQuestionario(p, x)
          : (p.tipo !== 'ok_problema' && x && x.valor_numerico != null) ? ` ${String(x.valor_numerico).replace('.', ',')} ${p.unidade || ''}` : '';
        return h('button', { class: 'linha-resp', style: { width: '100%', background: 'none', border: 0, borderBottom: '1px solid var(--linha)', textAlign: 'left', cursor: 'pointer' }, onclick: () => irPara(i) },
          marca,
          h('span', { class: 'txt' }, p.texto, valor ? h('b', null, valor) : null, !e ? h('div', { class: 'pequeno', style: { color: 'var(--problema)' } }, falta(p)) : null));
      })),
    h('p', { class: 'suave pequeno centro' }, `Depois de enviada, ${ehInsp() ? 'a inspeção' : 'o ' + nomeDoItem()} não pode ser alterad${ehInsp() ? 'a' : 'o'}. Só recebe comentários.`));
}

async function enviar() {
  const botao = document.getElementById('btn-enviar');
  if (botao?.disabled) return;
  const rotuloBotao = botao?.textContent;
  if (botao) { botao.disabled = true; botao.textContent = 'Salvando…'; }
  try {
    await montarEEnfileirar();
  } catch (e) {
    console.error(e);
    // o rascunho continua guardado: nada se perde
    if (botao && botao.isConnected) { botao.disabled = false; botao.textContent = rotuloBotao; }
    toast(/quota|space|storage/i.test(e?.message || '')
      ? 'O celular está sem espaço para guardar o envio. Libere espaço e toque em Enviar de novo.'
      : `Não foi possível salvar o envio: ${e?.message || e}. Suas respostas continuam guardadas.`, 7000);
  }
}

async function montarEEnfileirar() {
  const arquivos = [];
  const addArq = (blob, chave) => { arquivos.push({ chave, blob }); return chave; };

  const respostas = perguntas().map((p) => {
    const x = r.respostas[p.id];
    const e = respostaEfetiva(p, x);
    if (p.automatica) return { pergunta_id: p.id, resposta: null, fotos: [] };
    if (ehTipoQuestionario(p.tipo)) {
      return { pergunta_id: p.id, resposta: null, valor_texto: x?.valor_texto?.trim() || null,
        opcoes_escolhidas: x?.opcoes_escolhidas?.length ? x.opcoes_escolhidas : null, valor_numerico: x?.valor_numerico ?? null, fotos: [] };
    }
    const base = { pergunta_id: p.id, resposta: e === 'info' ? null : e, valor_numerico: x.valor_numerico ?? null, fotos: [] };
    if (e === 'na') base.valor_numerico = null;
    if (e === 'ok' && p.foto_obrigatoria === 'sempre') {
      x.fotos.evidencia.forEach((b, i) => base.fotos.push({ tipo: 'evidencia', chave: addArq(b, `${p.ordem}-evidencia-${i + 1}`) }));
    }
    if (e === 'problema') {
      base.descricao = x.descricao?.trim() || null;
      if (x.audio) base.audio_chave = addArq(x.audio, `${p.ordem}-audio`);
      base.resolvido_na_hora = ehInsp() ? false : !!x.resolvido_na_hora;
      base.setor_responsavel = x.resolvido_na_hora ? null : (x.setor_responsavel || (ehInsp() ? setorPadrao(p) : null));
      x.fotos.problema.forEach((b, i) => base.fotos.push({ tipo: 'problema', chave: addArq(b, `${p.ordem}-problema-${i + 1}`) }));
      if (x.resolvido_na_hora) x.fotos.depois.forEach((b, i) => base.fotos.push({ tipo: 'depois', chave: addArq(b, `${p.ordem}-depois-${i + 1}`) }));
    }
    return base;
  });

  const agora = new Date();
  await enfileirar({
    id: r.id,
    nome: ehInsp() ? `Inspeção: ${areaInsp.nome}` : `${setorNome(ck.setor_id)}: ${ck.nome}`,
    questionario: ehQuestionario(),
    inspecao: ehInsp(),
    setor_id: ck.setor_id,
    data_ref: hojeISO(agora),
    payload: { id: r.id, checklist_id: ck.id, area_id: areaInsp?.id || null, hora_aparelho: agora.toISOString(), base_em: baseEmTela, respostas },
    arquivos,
  });
  await rascunhos.del(chave);
  toast(navigator.onLine ? `Enviando ${nomeDoItem()}…` : 'Salvo no celular. Vai enviar sozinho quando a internet voltar.', 4500);
  location.hash = '#/inicio';
  sincronizar();
}

function sairDoChecklist() {
  // a gravação só é mexida depois que a pessoa escolhe: "Ficar" continua gravando
  modal((fechar) => h('div', null,
    h('h2', null, 'Sair do checklist?'),
    h('p', null, 'Suas respostas e fotos ficam guardadas neste celular. Você continua de onde parou.'),
    gravador ? h('p', { class: 'suave pequeno' }, 'A gravação de áudio em andamento será encerrada e guardada.') : null,
    h('div', { class: 'acoes' },
      h('button', { class: 'btn sec', onclick: fechar }, 'Ficar'),
      h('button', { class: 'btn', onclick: async () => { await finalizarGravacao(); fechar(); location.hash = '#/inicio'; } }, 'Continuar depois')),
    h('div', { class: 'acoes' },
      h('button', {
        class: 'btn perigo cheio', onclick: async () => {
          cancelarGravacao();
          await rascunhos.del(chave); fechar(); location.hash = '#/inicio';
        },
      }, 'Apagar respostas e sair'))));
}
