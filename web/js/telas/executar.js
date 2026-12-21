// Registrar a execução de uma tarefa do cronograma (tela cheia; salva no celular e envia quando houver internet)
import { sb, msgErro, urlAssinada } from '../supa.js';
import { comMemoria } from '../estado.js';
import { rascunhos } from '../idb.js';
import { enfileirar, sincronizar, itensFila } from '../sync.js';
import { tirarFoto, escolherArquivo, novoGravador, urlBlob } from '../media.js';
import { ic } from '../icones.js';
import { h, limpar, toast, modal, verFoto, uuid, hojeISO, dataBR, esqueleto, confirmar } from '../ui.js';
import { TIPO } from './cronogramas.js';

let raiz, o, t, r, gravador, timer;

// sem internet, a tela de detalhe da ocorrência não abre: volta para a agenda (que fica guardada)
const destinoSaida = () => (navigator.onLine && o ? `#/cronogramas/ocorrencia/${o.id}` : '#/cronogramas');

// gravação: ao sair da tela é encerrada e guardada no registro, e o microfone é desligado
async function finalizarGravacao() {
  if (!gravador) return;
  clearInterval(timer);
  const g = gravador; gravador = null;
  try { r.audio = await g.parar(); await salvar(); } catch (e) { console.warn('áudio', e); }
}
export function aoSair() {
  if (gravador) finalizarGravacao().then(() => toast('A gravação de áudio foi encerrada e guardada.'));
}

export async function render(el, [ocorrenciaId]) {
  raiz = el;
  limpar(el, h('main', { class: 'wrap' }, esqueleto(40, 200, 200)));
  try {
    o = await comMemoria(`cr_oc:${ocorrenciaId}`, async () => {
      const { data, error } = await sb.from('ck_ocorrencias').select('*, tarefa:ck_tarefas(*, equipamento:ck_equipamentos(id, nome))').eq('id', ocorrenciaId).maybeSingle();
      if (error) throw error;
      return data;
    }, () => {});
  } catch (e) {
    return limpar(el, h('main', { class: 'wrap' }, h('div', { class: 'erro-msg' }, msgErro(e)), h('a', { class: 'btn sec', href: '#/cronogramas' }, 'Voltar')));
  }
  if (!o) return limpar(el, h('main', { class: 'wrap' }, h('div', { class: 'vazio' }, 'Abra esta tarefa com internet uma vez para poder registrar sem sinal.'), h('a', { class: 'btn sec', href: '#/cronogramas' }, 'Voltar')));
  t = o.tarefa;
  // registro desta data já está na fila (sem internet): não deixa registrar de novo
  const naFila = (await itensFila()).find((f) => f.rpc === 'ck_cr_registrar_execucao' && f.payload?.ocorrencia_id === o.id);
  if (naFila) {
    return limpar(el, h('main', { class: 'wrap' },
      h('div', { class: naFila.erro ? 'erro-msg' : 'vazio' }, naFila.erro
        ? `Este registro não foi aceito: ${naFila.erro}. Veja em Início > Envio que não foi aceito.`
        : 'Esta data já foi registrada neste celular e está esperando internet para enviar.'),
      h('a', { class: 'btn sec', href: '#/cronogramas' }, 'Voltar à agenda')));
  }
  if (!['prevista', 'atrasada'].includes(o.status)) {
    return limpar(el, h('main', { class: 'wrap' }, h('div', { class: 'vazio' }, 'Esta data já foi registrada.'), h('a', { class: 'btn sec', href: `#/cronogramas/ocorrencia/${o.id}` }, 'Ver registro')));
  }
  const chave = 'cron:' + o.id;
  r = await rascunhos.get(chave);
  if (!r) {
    r = { checklist_id: chave, id: uuid(), executado_por: '', passos: (t.passos || []).map(() => false), obs: '', problema: null, desc: '', audio: null,
      fotos: { antes: [], depois: [], problema: [], certificado: [] } };
    await salvar();
  }
  desenhar();
}

const salvar = () => rascunhos.put(r);

function falta() {
  if (!r.executado_por.trim()) return 'Informe quem executou';
  if (!r.fotos.depois.length) return 'Falta a foto de como ficou';
  if (t.terceirizada && !r.fotos.certificado.length) return 'Anexe o certificado ou laudo';
  if (r.problema === null) return 'Responda se encontrou algum problema';
  if (r.problema && !r.desc.trim() && !r.audio) return 'Conte qual foi o problema';
  if (r.problema && !r.fotos.problema.length) return 'Falta a foto do problema';
  return null;
}

function desenhar() {
  const y = window.scrollY;
  const quem = h('input', { type: 'text', value: r.executado_por, placeholder: 'Nomes da equipe ou empresa terceirizada' });
  quem.addEventListener('input', async () => { r.executado_por = quem.value; await salvar(); atualizarRodape(); });
  const obs = h('textarea', { placeholder: 'Opcional' }); obs.value = r.obs;
  obs.addEventListener('input', async () => { r.obs = obs.value; await salvar(); });

  limpar(raiz,
    h('div', { class: 'preencher' },
      h('div', { class: 'preencher-topo' },
        h('div', { class: 'linha', style: { marginBottom: 0 } },
          h('button', { class: 'btn-x', 'aria-label': 'Sair', onclick: sair }, ic('fechar', 18)),
          h('div', { class: 'titulo' }, t.titulo, h('small', null, `${t.equipamento.nome}, ${TIPO[t.tipo]}`)),
          h('div', { class: 'contador' }, dataBR(o.data_prevista).slice(0, 5)))),
      h('div', { style: { paddingTop: '18px' } },
        o.status === 'atrasada' ? h('div', { class: 'aviso ruim' }, 'Esta tarefa está atrasada.') : null,
        t.produtos_epi ? h('div', { class: 'como-conferir' }, h('div', null, h('b', null, 'Produtos e EPI'), t.produtos_epi)) : null,
        t.foto_referencia_url ? h('button', { class: 'ver-certo', style: { marginBottom: '12px' }, onclick: async () => {
          const u = navigator.onLine ? await urlAssinada(t.foto_referencia_url) : null;
          if (u) verFoto(u); else toast('A foto de referência precisa de internet.');
        } }, ic('imagem', 16), 'Ver como fica o certo') : null,
        passo('1', 'Quem executou', !!r.executado_por.trim(), quem),
        (t.passos || []).length ? passo('2', 'Passo a passo', r.passos.every(Boolean),
          h('div', { class: 'checks-passos' }, t.passos.map((p, i) => h('label', null,
            h('input', { type: 'checkbox', checked: !!r.passos[i], onchange: async (e) => { r.passos[i] = e.target.checked; await salvar(); } }), p)))) : null,
        passo('3', 'Foto de como ficou', r.fotos.depois.length > 0, blocoFotos('depois', 'Tirar foto de como ficou')),
        passo('+', 'Foto do antes (opcional)', r.fotos.antes.length > 0, blocoFotos('antes', 'Tirar foto do antes')),
        t.terceirizada ? passo('4', 'Certificado ou laudo da empresa', r.fotos.certificado.length > 0, blocoCertificado()) : null,
        passo('5', 'Encontrou algum problema?', r.problema !== null,
          h('div', { class: 'opcoes-setor' },
            h('button', { class: 'opcao', 'aria-pressed': r.problema === false ? 'true' : 'false', onclick: async () => { r.problema = false; await salvar(); desenhar(); } }, 'Não'),
            h('button', { class: 'opcao', 'aria-pressed': r.problema === true ? 'true' : 'false', onclick: async () => { r.problema = true; await salvar(); desenhar(); } }, 'Sim')),
          r.problema ? blocoProblema() : null),
        h('label', { class: 'campo', style: { marginTop: '12px' } }, h('span', null, 'Observação'), obs),
        h('p', { class: 'suave pequeno centro' }, 'Depois de registrado, não pode ser alterado. Só recebe comentários.'))),
    h('div', { class: 'rodape-fixo' }, h('div', { class: 'dentro', style: { display: 'block' } },
      h('div', { id: 'falta', class: 'pequeno', style: { textAlign: 'center', marginBottom: '6px', color: 'var(--crit)', fontWeight: 700 } }),
      h('div', { class: 'dentro' },
        h('button', { class: 'btn sec voltar', onclick: sair }, 'Cancelar'),
        h('button', { class: 'btn', id: 'btn-registrar', onclick: enviar }, ic('ok', 18), 'Registrar')))));
  window.scrollTo(0, y);
  atualizarRodape();
}

function atualizarRodape() {
  const f = falta();
  const b = document.getElementById('btn-registrar');
  const m = document.getElementById('falta');
  if (b) b.disabled = !!f;
  if (m) m.textContent = f || '';
}

function passo(n, titulo, feito, ...conteudo) {
  return h('div', { class: `passo ${feito ? 'feito' : ''}` },
    h('h3', null, h('span', { class: 'n', 'aria-hidden': 'true' }, feito ? ic('ok', 14) : n), titulo), conteudo);
}

function blocoFotos(tipo, rotulo) {
  const lista = r.fotos[tipo];
  return h('div', null,
    h('button', { class: 'foto-btn', onclick: async () => { const b = await tirarFoto(); if (!b) return; lista.push(b); await salvar(); desenhar(); } },
      ic('camera', 22), lista.length ? 'Tirar outra foto' : rotulo),
    lista.length ? h('div', { class: 'fotos-mini' }, lista.map((b, i) => h('div', { class: 'mini' },
      h('img', { src: urlBlob(b), alt: `Foto ${i + 1}`, onclick: () => verFoto(urlBlob(b)) }),
      h('button', { class: 'tirar', 'aria-label': `Apagar foto ${i + 1}`, onclick: async () => { if (!await confirmar('Apagar esta foto?', null, 'Apagar', true)) return; lista.splice(i, 1); await salvar(); desenhar(); } }, ic('fechar', 18))))) : null);
}

function blocoCertificado() {
  const lista = r.fotos.certificado;
  return h('div', null,
    h('button', { class: 'foto-btn', onclick: async () => { const b = await escolherArquivo(); if (!b) return; lista.push(b); await salvar(); desenhar(); } },
      ic('clipe', 22), lista.length ? 'Anexar outro' : 'Foto ou PDF do certificado'),
    lista.length ? h('div', { class: 'fotos-mini' }, lista.map((b, i) => h('div', { class: 'mini' },
      (b.type || '').includes('pdf') ? h('div', { class: 'anexo-pdf' }, ic('clipe', 16), 'PDF') : h('img', { src: urlBlob(b), alt: 'Certificado' }),
      h('button', { class: 'tirar', 'aria-label': `Remover anexo ${i + 1}`, onclick: async () => { if (!await confirmar('Remover este anexo?', null, 'Remover', true)) return; lista.splice(i, 1); await salvar(); desenhar(); } }, ic('fechar', 18))))) : null);
}

function blocoProblema() {
  const desc = h('textarea', { placeholder: 'Escreva o problema, ou grave um áudio', maxlength: 800 });
  desc.value = r.desc;
  desc.addEventListener('input', async () => { r.desc = desc.value; await salvar(); atualizarRodape(); });
  const audio = h('div', { class: 'audio-linha' });
  const desenharAudio = () => {
    if (gravador) {
      const s = Math.floor((Date.now() - gravador.inicio) / 1000);
      limpar(audio, h('span', { class: 'gravando' }, `Gravando ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`),
        h('button', { class: 'btn perigo peq', onclick: async () => { await finalizarGravacao(); desenhar(); } }, ic('parar', 16), 'Parar'));
    } else if (r.audio) {
      limpar(audio, h('audio', { controls: true, src: urlBlob(r.audio), style: { maxWidth: '100%' } }),
        h('button', { class: 'btn sec peq', onclick: async () => { r.audio = null; await salvar(); desenhar(); } }, 'Apagar áudio'));
    } else {
      limpar(audio, h('button', { class: 'btn sec peq', onclick: async () => {
        try { if (gravador) return; gravador = await novoGravador(); timer = setInterval(desenharAudio, 1000); desenharAudio(); } catch (e) { toast(e.message || 'Não foi possível usar o microfone.'); }
      } }, ic('mic', 18), 'Gravar áudio'));
    }
  };
  if (gravador) { clearInterval(timer); timer = setInterval(desenharAudio, 1000); } // tela redesenhada no meio da gravação
  desenharAudio();
  return h('div', { style: { marginTop: '12px' } },
    h('p', { class: 'suave pequeno' }, 'Fica no histórico do equipamento e aparece em destaque no painel. Não abre chamado.'),
    desc, audio, h('div', { style: { marginTop: '10px' } }, blocoFotos('problema', 'Tirar foto do problema')));
}

async function enviar() {
  if (falta()) return toast(falta());
  const b = document.getElementById('btn-registrar');
  if (b?.disabled) return;
  const rotulo = b?.textContent;
  if (b) { b.disabled = true; b.textContent = 'Salvando…'; }
  try {
    await montarEEnfileirar();
  } catch (e) {
    console.error(e);
    if (b && b.isConnected) { b.disabled = false; b.textContent = rotulo; }
    toast(/quota|space|storage/i.test(e?.message || '')
      ? 'O celular está sem espaço para guardar o registro. Libere espaço e tente de novo.'
      : `Não foi possível salvar o registro: ${e?.message || e}. O que você preencheu continua guardado.`, 7000);
  }
}

async function montarEEnfileirar() {
  await finalizarGravacao();
  const arquivos = [];
  const anexos = [];
  for (const tipo of ['antes', 'depois', 'problema', 'certificado']) {
    if (tipo === 'problema' && !r.problema) continue;
    r.fotos[tipo].forEach((blob, i) => {
      const chave = `${tipo}-${i + 1}`;
      arquivos.push({ chave, blob });
      anexos.push({ tipo, chave });
    });
  }
  let audioChave = null;
  if (r.problema && r.audio) { audioChave = 'problema-audio'; arquivos.push({ chave: audioChave, blob: r.audio }); }
  await enfileirar({
    id: r.id,
    rpc: 'ck_cr_registrar_execucao',
    pasta: `cron/exec/${r.id}`,
    nome: `Cronograma: ${t.titulo}`,
    setor_id: t.setor_executor_id,
    data_ref: hojeISO(),
    payload: {
      id: r.id, ocorrencia_id: o.id, executado_em: new Date().toISOString(), executado_por: r.executado_por.trim(),
      passos_marcados: r.passos, observacao: r.obs, teve_problema: !!r.problema,
      problema_descricao: r.problema ? r.desc : null, problema_audio_chave: audioChave, anexos,
    },
    arquivos,
  });
  await rascunhos.del(r.checklist_id);
  toast(navigator.onLine ? 'Registrando…' : 'Salvo no celular. Vai enviar quando a internet voltar.', 4500);
  location.hash = destinoSaida();
  sincronizar();
}

function sair() {
  // a gravação só é mexida depois que a pessoa escolhe: "Ficar" continua gravando
  modal((fechar) => h('div', null,
    h('h2', null, 'Sair do registro?'),
    h('p', null, 'O que você já preencheu fica guardado neste celular.'),
    gravador ? h('p', { class: 'suave pequeno' }, 'A gravação de áudio em andamento será encerrada e guardada.') : null,
    h('div', { class: 'acoes' },
      h('button', { class: 'btn sec', onclick: fechar }, 'Ficar'),
      h('button', { class: 'btn', onclick: async () => { await finalizarGravacao(); fechar(); location.hash = destinoSaida(); } }, 'Continuar depois')),
    h('div', { class: 'acoes' }, h('button', { class: 'btn perigo cheio', onclick: async () => {
      if (gravador) { clearInterval(timer); try { gravador.cancelar(); } catch { /* */ } gravador = null; }
      await rascunhos.del('cron:' + o.id); fechar(); location.hash = destinoSaida();
    } }, 'Apagar o que preenchi e sair'))));
}
