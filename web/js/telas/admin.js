// Admin da Gerência: cadastros sem precisar de código
import { sb, msgErro, enviarArquivo, urlAssinada } from '../supa.js';
import { estado, carregarBase, setorNome, aspectoNome, areaNome } from '../estado.js';
import { tirarFoto } from '../media.js';
import { ic } from '../icones.js';
import { h, limpar, toast, modal, confirmar, hhmm, uuid, NOMES_DIAS, dataHora } from '../ui.js';
import { inteiroValido } from '../validar.js';

const ABAS = [['checklists', 'Checklists, inspeções e questionários'], ['areas', 'Áreas e aspectos'], ['setores', 'Setores'], ['usuarios', 'Usuários'], ['ajustes', 'Ajustes']];
let main, abertoChecklist = null;

export async function render(el, [aba = 'checklists']) {
  main = el;
  if (!navigator.onLine) return limpar(main, h('h1', null, 'Cadastros'), h('div', { class: 'vazio' }, 'Os cadastros precisam de internet.'));
  const corpo = h('div', null, h('p', { class: 'suave' }, 'Carregando…'));
  limpar(main,
    h('h1', null, 'Cadastros'),
    h('div', { class: 'abas', role: 'tablist' }, ABAS.map(([id, nome]) => h('button', {
      role: 'tab', 'aria-selected': aba === id ? 'true' : 'false', onclick: () => { abertoChecklist = null; location.hash = `#/admin/${id}`; },
    }, nome))),
    corpo);
  await ({ checklists: abaChecklists, areas: abaAreas, setores: abaSetores, usuarios: abaUsuarios, ajustes: abaAjustes }[aba] || abaChecklists)(corpo);
}

const recarregar = async () => { await carregarBase({ forcar: true }).catch(() => {}); render(main, [location.hash.split('/')[2] || 'checklists']); };
const campo = (rotulo, input, dica) => h('label', { class: 'campo' }, h('span', null, rotulo), input, dica ? h('small', { class: 'suave' }, dica) : null);
const FREQ = { diario: 'Diário', semanal: 'Semanal', mensal: 'Mensal' };
// limites dos números de Ajustes > Prazos e avisos (vazio ou zero derrubava os envios)
const LIMITES_CFG = {
  limite_envio_horas: { min: 1, max: 168 }, atraso_gerencia_horas: { min: 1, max: 72 },
  prazo_critico_horas: { min: 1, max: 720 }, prazo_normal_horas: { min: 1, max: 2160 },
  cr_horizonte_dias: { min: 30, max: 800 }, lembrete_antes_min: { min: 5, max: 600 },
  alertas_retencao_dias: { min: 7, max: 730 },
};
const FREQ_INSP = { avulso: 'Sempre que a Qualidade inspecionar (sem exigir periodicidade)', diario: 'Uma inspeção por área por dia', semanal: 'Uma inspeção por área por semana', mensal: 'Uma inspeção por área por mês' };
const TIPO = {
  ok_problema: 'Está OK / Tem problema', numero: 'Número com padrão', informativo: 'Número só para registro',
  texto: 'Resposta escrita (texto livre)', escolha: 'Escolher uma opção', multipla: 'Marcar várias opções', escala: 'Nota em escala (1 a 5 ou 1 a 10)',
};
// tipos que só existem para coletar resposta (não entram na nota nem abrem pendência)
const TIPOS_Q = ['texto', 'escolha', 'multipla', 'escala'];

// ================================================================== CHECKLISTS
async function abaChecklists(corpo) {
  if (abertoChecklist) return telaPerguntas(corpo, abertoChecklist);
  const { data: cks, error } = await sb.from('ck_checklists').select('*, perguntas:ck_perguntas(id, ativo)').order('ordem');
  if (error) throw error;
  limpar(corpo,
    h('div', { class: 'acoes', style: { marginTop: 0 } },
      h('button', { class: 'btn', onclick: () => formChecklist({}, 'checklist') }, '+ Novo checklist'),
      h('button', { class: 'btn sec', onclick: () => formChecklist({}, 'questionario') }, '+ Novo questionário'),
      h('button', { class: 'btn sec', onclick: () => formChecklist({}, 'inspecao') }, '+ Nova inspeção')),
    h('p', { class: 'suave pequeno' }, 'Checklist: tem dia e horário, nota e pendências. Inspeção: a Qualidade avalia uma área por vez, em vários aspectos, com nota por aspecto. Questionário: formulário avulso para coletar respostas (texto, escolhas, notas), sem horário, que os usuários preenchem quando quiserem.'),
    estado.setores.map((s) => {
      const meus = cks.filter((c) => c.setor_id === s.id);
      return h('div', { class: 'bloco' },
        h('h2', null, s.nome),
        meus.length ? meus.map((c) => h('div', { class: `admin-perg ${c.ativo ? '' : 'inativa'}` },
          h('div', { class: 'txt' },
            h('b', null, c.nome), c.tipo !== 'checklist' ? h('span', { class: 'etiqueta neutra', style: { marginLeft: '.5rem' } }, c.tipo === 'inspecao' ? 'Inspeção' : 'Questionário') : null,
            h('div', { class: 'suave pequeno' }, c.tipo === 'questionario'
              ? `Avulso${c.valido_ate ? `, até ${c.valido_ate.split('-').reverse().join('/')}` : ', sem data final'}. ${c.perguntas.filter((p) => p.ativo).length} perguntas ativas.${c.ativo ? '' : ' Desativado.'}`
              : c.tipo === 'inspecao'
              ? `${c.frequencia === 'avulso' ? 'Sempre que a Qualidade inspecionar' : `Uma por área ${{ diario: 'por dia', semanal: 'por semana', mensal: 'por mês' }[c.frequencia]}, ${c.dias_semana.map((d) => NOMES_DIAS[d]).join(' ')} até ${hhmm(c.janela_fim)}`}. ${c.perguntas.filter((p) => p.ativo).length} perguntas ativas.${c.ativo ? '' : ' Desativada.'}`
              : `${FREQ[c.frequencia]}, ${c.dias_semana.map((d) => NOMES_DIAS[d]).join(' ')}, das ${hhmm(c.janela_inicio)} às ${hhmm(c.janela_fim)}. ${c.perguntas.filter((p) => p.ativo).length} perguntas ativas. Versão ${c.versao}.`)),
          h('button', { class: 'btn sec peq', onclick: () => formChecklist(c) }, 'Editar'),
          h('button', { class: 'btn sec peq', onclick: () => duplicarChecklist(c) }, 'Duplicar'),
          h('button', { class: 'btn peq', onclick: () => { abertoChecklist = c.id; abaChecklists(corpo); } }, 'Perguntas')))
          : h('p', { class: 'suave' }, 'Nenhum checklist.'));
    }));
}

function formChecklist(c = {}, tipoNovo = 'checklist') {
  const tipo = c.tipo || tipoNovo;
  const questionario = tipo === 'questionario';
  const inspecao = tipo === 'inspecao';
  const rotulo = questionario ? 'questionário' : inspecao ? 'inspeção' : 'checklist';
  modal((fechar) => {
    const nome = h('input', { type: 'text', value: c.nome || '' });
    const setor = h('select', null, estado.setores.map((s) => h('option', { value: s.id, selected: c.setor_id === s.id }, s.nome)));
    const descricao = h('textarea', { rows: 2, placeholder: 'Para que serve (aparece na tela inicial)' }); descricao.value = c.descricao || '';
    const validoAte = h('input', { type: 'date', value: c.valido_ate || '' });
    const freq = h('select', null, Object.entries(inspecao ? FREQ_INSP : FREQ).map(([v, n]) => h('option', { value: v, selected: (c.frequencia || (inspecao ? 'avulso' : 'diario')) === v }, n)));
    const ini = h('input', { type: 'time', value: hhmm(c.janela_inicio) || '06:00' });
    const fim = h('input', { type: 'time', value: hhmm(c.janela_fim) || '18:00' });
    const ordem = h('input', { type: 'number', value: c.ordem ?? 0 });
    const ativo = h('input', { type: 'checkbox', checked: c.ativo !== false });
    const diasSel = new Set(c.dias_semana || [1, 2, 3, 4, 5, 6]);
    const dias = h('div', { class: 'dias' }, NOMES_DIAS.map((n, i) => h('label', null,
      h('input', { type: 'checkbox', checked: diasSel.has(i), onchange: (e) => (e.target.checked ? diasSel.add(i) : diasSel.delete(i)) }), n)));
    const msg = h('div');
    return h('div', null,
      h('h2', null, c.id ? `Editar ${rotulo}` : `Novo ${rotulo}`), msg,
      campo('Nome', nome), campo('Setor', setor, questionario ? 'O setor que vê as respostas. Use "Duplicar" para oferecer o mesmo questionário a outros setores.' : null),
      questionario ? [campo('Descrição', descricao), campo('Pode ser respondido até', validoAte, 'Vazio = sem data final')]
        : [inspecao ? campo('Descrição', descricao) : null, campo(inspecao ? 'Periodicidade' : 'Frequência', freq, inspecao ? 'Com periodicidade, o sistema avisa quando uma área não foi inspecionada no prazo (usa os dias e o horário abaixo).' : null),
          h('div', { class: 'linha-campos' }, campo('Janela: início', ini), campo('Janela: fim', fim)),
          h('div', { class: 'campo' }, h('span', { style: { fontWeight: 700 } }, 'Dias'), dias)],
      campo('Ordem na tela', ordem),
      h('label', { class: 'check' }, ativo, 'Ativo'),
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', { class: 'btn', onclick: async () => {
          if (!nome.value.trim()) return limpar(msg, h('div', { class: 'erro-msg' }, `Dê um nome ao ${rotulo}.`));
          if (!questionario) {
            if (!diasSel.size) return limpar(msg, h('div', { class: 'erro-msg' }, 'Escolha pelo menos um dia.'));
            if (fim.value <= ini.value) return limpar(msg, h('div', { class: 'erro-msg' }, 'O fim da janela precisa ser depois do início.'));
          }
          const reg = { nome: nome.value.trim(), setor_id: setor.value, ordem: Number(ordem.value) || 0, ativo: ativo.checked, atualizado_em: new Date().toISOString() };
          if (questionario) {
            Object.assign(reg, { tipo: 'questionario', frequencia: 'avulso', janela_inicio: '00:00', janela_fim: '23:59', dias_semana: [0, 1, 2, 3, 4, 5, 6],
              descricao: descricao.value.trim() || null, valido_ate: validoAte.value || null });
          } else {
            Object.assign(reg, { tipo: inspecao ? 'inspecao' : 'checklist', frequencia: freq.value, janela_inicio: ini.value, janela_fim: fim.value, dias_semana: [...diasSel].sort(),
              descricao: inspecao ? descricao.value.trim() || null : null });
          }
          if (c.id) { delete reg.tipo; } // o tipo não muda depois de criado
          const { error } = c.id ? await sb.from('ck_checklists').update(reg).eq('id', c.id) : await sb.from('ck_checklists').insert(reg);
          if (error) return limpar(msg, h('div', { class: 'erro-msg' }, msgErro(error)));
          fechar(); toast(`${questionario ? 'Questionário' : 'Checklist'} salvo.`); recarregar();
        } }, 'Salvar')));
  });
}

// copia checklist/questionário (com todas as perguntas) para outros setores, ou para o mesmo setor
function duplicarChecklist(c) {
  modal((fechar) => {
    const marcados = new Set();
    const msg = h('div');
    const lista = estado.setores.filter((s) => s.ativo).map((s) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? marcados.add(s.id) : marcados.delete(s.id)) }),
      s.id === c.setor_id ? `${s.nome} (cópia no mesmo setor)` : s.nome));
    return h('div', null,
      h('h2', null, `Duplicar "${c.nome}"`),
      h('p', { class: 'suave pequeno' }, 'Cria uma cópia com todas as perguntas para cada setor marcado. Depois você pode editar cada cópia.'),
      msg, lista,
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', { class: 'btn', onclick: async (ev) => {
          if (!marcados.size) return limpar(msg, h('div', { class: 'erro-msg' }, 'Marque pelo menos um setor.'));
          ev.target.disabled = true;
          try {
            const { data: pergs, error: e0 } = await sb.from('ck_perguntas').select('*').eq('checklist_id', c.id).order('ordem');
            if (e0) throw e0;
            for (const setorId of marcados) {
              const novoId = uuid();
              const { id: _i, versao: _v, criado_em: _c, atualizado_em: _a, perguntas: _p, ...base } = c;
              const { error: e1 } = await sb.from('ck_checklists').insert({
                ...base, id: novoId, setor_id: setorId, nome: setorId === c.setor_id ? `${c.nome} (cópia)` : c.nome });
              if (e1) throw e1;
              if (pergs.length) {
                const { error: e2 } = await sb.from('ck_perguntas').insert(pergs.map(({ id: _x, checklist_id: _y, criado_em: _z, atualizado_em: _w, ...q }) => ({ ...q, checklist_id: novoId })));
                if (e2) throw e2;
              }
            }
            fechar(); toast('Cópia criada.'); recarregar();
          } catch (e) {
            ev.target.disabled = false; limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e)));
          }
        } }, 'Duplicar')));
  });
}

async function telaPerguntas(corpo, checklistId) {
  const [{ data: c }, { data: pergs, error }] = await Promise.all([
    sb.from('ck_checklists').select('*').eq('id', checklistId).single(),
    sb.from('ck_perguntas').select('*').eq('checklist_id', checklistId).order('ordem'),
  ]);
  if (error) throw error;
  const mover = async (i, d) => {
    const a = pergs[i], b = pergs[i + d];
    if (!b) return;
    await sb.from('ck_perguntas').update({ ordem: b.ordem }).eq('id', a.id);
    await sb.from('ck_perguntas').update({ ordem: a.ordem === b.ordem ? a.ordem + d : a.ordem }).eq('id', b.id);
    telaPerguntas(corpo, checklistId);
  };
  limpar(corpo,
    h('button', { class: 'btn sec peq', onclick: () => { abertoChecklist = null; abaChecklists(corpo); } }, '‹ Todos os checklists'),
    h('h2', { style: { marginTop: '1rem' } }, `${setorNome(c.setor_id)}: ${c.nome}`),
    h('p', { class: 'suave pequeno' }, 'Editar uma pergunta não muda os checklists já enviados: eles guardam o texto, o peso e o crítico de quando foram preenchidos. Pergunta que já foi respondida não pode ser apagada, só desativada.'),
    h('div', { class: 'acoes' }, h('button', { class: 'btn', onclick: () => formPergunta(c, { ordem: (pergs.at(-1)?.ordem || 0) + 1 }, () => telaPerguntas(corpo, checklistId)) }, '+ Nova pergunta')),
    h('div', { class: 'bloco' }, pergs.length ? pergs.map((p, i) => h('div', { class: `admin-perg ${p.ativo ? '' : 'inativa'}` },
      h('div', { class: 'mover' },
        h('button', { 'aria-label': 'Subir', disabled: i === 0, onclick: () => mover(i, -1) }, '▲'),
        h('button', { 'aria-label': 'Descer', disabled: i === pergs.length - 1, onclick: () => mover(i, 1) }, '▼')),
      h('div', { class: 'txt' },
        h('div', null, h('b', null, `${i + 1}. `), p.texto),
        h('div', { class: 'suave pequeno' }, [c.tipo === 'inspecao' ? `Aspecto: ${aspectoNome(p.aspecto_id)}` : null,
          c.tipo === 'inspecao' ? (p.area_ids?.length ? `só em ${p.area_ids.map(areaNome).join(', ')}` : 'todas as áreas') : null,
          TIPO[p.tipo], TIPOS_Q.includes(p.tipo) ? (p.obrigatoria === false ? 'opcional' : 'obrigatória') : null,
          p.tipo === 'escolha' || p.tipo === 'multipla' ? `${(p.opcoes || []).length} opções` : null,
          p.tipo !== 'informativo' && !TIPOS_Q.includes(p.tipo) ? `peso ${p.peso}` : null, p.critico ? 'crítico' : null,
          p.permite_na ? 'aceita "Não usamos hoje"' : null, p.foto_obrigatoria === 'sempre' ? 'foto sempre' : null,
          p.foto_referencia_url ? 'tem foto do certo' : null].filter(Boolean).join(', '))),
      h('button', { class: 'btn sec peq', onclick: () => formPergunta(c, p, () => telaPerguntas(corpo, checklistId)) }, 'Editar'),
      h('button', { class: 'btn sec peq', onclick: async () => {
        await sb.from('ck_perguntas').update({ ativo: !p.ativo }).eq('id', p.id);
        toast(p.ativo ? 'Pergunta desativada.' : 'Pergunta ativada.'); telaPerguntas(corpo, checklistId); carregarBase({ forcar: true }).catch(() => {});
      } }, p.ativo ? 'Desativar' : 'Ativar'))) : h('p', { class: 'suave' }, 'Nenhuma pergunta.')));
}

function formPergunta(c, p, depois) {
  const novo = !p.id;
  const id = p.id || uuid();
  let fotoRef = p.foto_referencia_url || null;
  let fotoNova = null;
  modal((fechar) => {
    const texto = h('textarea', { placeholder: 'Escreva de forma que "Sim / Está OK" seja o resultado bom' }); texto.value = p.texto || '';
    const como = h('input', { type: 'text', value: p.como_conferir || '', placeholder: 'O que olhar para responder' });
    const bloco = h('input', { type: 'text', value: p.bloco || '', placeholder: 'Opcional (ex.: Câmaras)' });
    const tipo = h('select', null, Object.entries(TIPO).map(([v, n]) => h('option', { value: v, selected: (p.tipo || 'ok_problema') === v }, n)));
    const unidade = h('input', { type: 'text', value: p.unidade || '', placeholder: '°C, kg, %, mg/L' });
    const vmin = h('input', { type: 'text', inputmode: 'decimal', value: p.valor_min ?? '' });
    const vmax = h('input', { type: 'text', inputmode: 'decimal', value: p.valor_max ?? '' });
    const padrao = h('input', { type: 'text', value: p.texto_padrao || '', placeholder: 'Precisa estar em -18 °C ou mais frio' });
    const peso = h('select', null, [[1, '1 (normal)'], [2, '2 (importante)'], [3, '3 (crítico)']].map(([v, n]) => h('option', { value: v, selected: (p.peso || 1) === v }, n)));
    const critico = h('input', { type: 'checkbox', checked: !!p.critico });
    const na = h('input', { type: 'checkbox', checked: !!p.permite_na });
    const foto = h('select', null, [['nunca', 'Nunca (só a do problema)'], ['se_problema', 'Só quando tem problema'], ['sempre', 'Sempre, como evidência']]
      .map(([v, n]) => h('option', { value: v, selected: (p.foto_obrigatoria || 'se_problema') === v }, n)));
    const pend = h('input', { type: 'checkbox', checked: !!p.mostra_pendencias });
    const ativo = h('input', { type: 'checkbox', checked: p.ativo !== false });
    const opcoesTxt = h('textarea', { rows: 5, placeholder: 'Uma opção por linha, por exemplo:\nManhã\nTarde\nNoite' });
    opcoesTxt.value = Array.isArray(p.opcoes) ? p.opcoes.join('\n') : '';
    const escalaSel = h('select', null, [[5, '1 a 5'], [10, '1 a 10']].map(([v, n]) => h('option', { value: v, selected: Number(p.valor_max || 5) === v }, n)));
    const obrig = h('input', { type: 'checkbox', checked: p.obrigatoria !== false });
    // inspeção: a pergunta pertence a um aspecto e pode valer só para algumas áreas
    const insp = c.tipo === 'inspecao';
    const aspSel = h('select', null, estado.aspectos.filter((a) => a.ativo || a.id === p.aspecto_id).map((a) => h('option', { value: a.id, selected: p.aspecto_id === a.id }, a.nome)));
    const areasEsc = new Set(p.area_ids || []);
    const todasAreas = h('input', { type: 'checkbox', checked: !(p.area_ids || []).length });
    const listaAreas = h('div', { class: 'dias' }, estado.areas.filter((a) => a.ativo || areasEsc.has(a.id)).map((a) => h('label', null,
      h('input', { type: 'checkbox', checked: areasEsc.has(a.id), onchange: (e) => (e.target.checked ? areasEsc.add(a.id) : areasEsc.delete(a.id)) }), a.nome)));
    listaAreas.classList.toggle('oculto', todasAreas.checked);
    todasAreas.addEventListener('change', () => listaAreas.classList.toggle('oculto', todasAreas.checked));
    const blocoInsp = insp ? h('div', null,
      campo('Módulo', aspSel, 'Define o grupo da pergunta, a nota do módulo e quem resolve por padrão.'),
      h('label', { class: 'check' }, todasAreas, 'Vale para todas as áreas'),
      listaAreas) : null;
    const camposOpcoes = h('div', null, campo('Opções de resposta', opcoesTxt, 'Pelo menos duas. Quem responde escolhe entre elas.'));
    const camposEscala = h('div', null, campo('Escala', escalaSel, '1 = pior, o maior número = melhor'));
    const linhaObrig = h('label', { class: 'check' }, obrig, 'Resposta obrigatória (desmarque para permitir pular)');
    const camposNumero = h('div', null,
      h('div', { class: 'linha-campos' }, campo('Unidade', unidade), campo('Mínimo', vmin, 'vazio = sem mínimo'), campo('Máximo', vmax, 'vazio = sem máximo')),
      campo('Texto do padrão (aparece na tela)', padrao));
    const msg = h('div');
    const prevRef = h('div', { class: 'fotos-mini' });
    const mostrarRef = async () => {
      if (fotoNova) return limpar(prevRef, h('img', { src: URL.createObjectURL(fotoNova), alt: 'Assim é o certo' }));
      if (fotoRef) { const u = await urlAssinada(fotoRef); return limpar(prevRef, u ? h('img', { src: u, alt: 'Assim é o certo' }) : null); }
      limpar(prevRef);
    };
    mostrarRef();
    // campos de checklist (peso, crítico, foto...) ficam escondidos nas perguntas de questionário
    const blocoChecklist = [];
    const ajustarTipo = () => {
      const t = tipo.value;
      const q = TIPOS_Q.includes(t);
      camposNumero.classList.toggle('oculto', !['numero', 'informativo'].includes(t));
      camposOpcoes.classList.toggle('oculto', !['escolha', 'multipla'].includes(t));
      camposEscala.classList.toggle('oculto', t !== 'escala');
      linhaObrig.classList.toggle('oculto', !q);
      blocoChecklist.forEach((el) => el.classList.toggle('oculto', q));
    };
    tipo.addEventListener('change', ajustarTipo); ajustarTipo();
    critico.addEventListener('change', () => { if (critico.checked) peso.value = '3'; });

    return h('div', null,
      h('h2', null, novo ? 'Nova pergunta' : 'Editar pergunta'), msg,
      campo('Pergunta', texto, 'Uma coisa por pergunta, sem siglas.'),
      campo('Como conferir', como),
      campo('Bloco', bloco),
      blocoInsp,
      campo('Tipo', tipo),
      camposNumero, camposOpcoes, camposEscala, linhaObrig,
      ...(() => {
        const els = [
          h('div', { class: 'linha-campos' }, campo('Peso', peso), campo('Foto', foto)),
          h('label', { class: 'check' }, critico, 'Item crítico (problema deixa a nota vermelha e avisa a gerência)'),
          h('label', { class: 'check' }, na, 'Aceita "Não usamos hoje"'),
          h('label', { class: 'check' }, pend, 'Mostrar a lista de pendências abertas do setor nesta pergunta')];
        blocoChecklist.push(...els);
        ajustarTipo();
        return els;
      })(),
      h('label', { class: 'check' }, ativo, 'Ativa'),
      h('div', { class: 'campo' },
        h('span', { style: { fontWeight: 700 } }, 'Foto "Assim é o certo"'),
        h('div', { class: 'acoes', style: { marginTop: '.3rem' } },
          h('button', { class: 'btn sec peq', onclick: async () => { fotoNova = await tirarFoto(); mostrarRef(); } }, ic('camera', 16), 'Escolher foto'),
          (fotoRef || fotoNova) ? h('button', { class: 'btn sec peq', onclick: (e) => { fotoRef = null; fotoNova = null; mostrarRef(); e.target.remove(); } }, 'Remover foto') : null),
        prevRef),
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        !novo ? h('button', { class: 'btn perigo', onclick: async () => {
          if (!await confirmar('Apagar a pergunta?', 'Se ela já foi respondida, não será possível apagar: desative em vez disso.', 'Apagar', true)) return;
          const { error } = await sb.from('ck_perguntas').delete().eq('id', id);
          if (error) return toast('Esta pergunta já tem respostas. Use "Desativar".', 5000);
          fechar(); toast('Pergunta apagada.'); depois(); carregarBase({ forcar: true }).catch(() => {});
        } }, 'Apagar') : null,
        h('button', { class: 'btn', onclick: async (ev) => {
          const num = (v) => (String(v).trim() === '' ? null : Number(String(v).replace(',', '.')));
          if (!texto.value.trim()) return limpar(msg, h('div', { class: 'erro-msg' }, 'Escreva a pergunta.'));
          if (tipo.value === 'numero' && num(vmin.value) === null && num(vmax.value) === null) {
            return limpar(msg, h('div', { class: 'erro-msg' }, 'Pergunta de número com padrão precisa de mínimo ou máximo.'));
          }
          const ehQ = TIPOS_Q.includes(tipo.value);
          if (insp && !aspSel.value) return limpar(msg, h('div', { class: 'erro-msg' }, 'Escolha o aspecto da pergunta.'));
          if (insp && !todasAreas.checked && !areasEsc.size) return limpar(msg, h('div', { class: 'erro-msg' }, 'Marque pelo menos uma área, ou use "Vale para todas as áreas".'));
          let opcoes = null;
          if (['escolha', 'multipla'].includes(tipo.value)) {
            opcoes = [...new Set(opcoesTxt.value.split('\n').map((x) => x.trim()).filter(Boolean))];
            if (opcoes.length < 2) return limpar(msg, h('div', { class: 'erro-msg' }, 'Escreva pelo menos duas opções diferentes, uma por linha.'));
          }
          ev.target.disabled = true;
          try {
            if (fotoNova) fotoRef = await enviarArquivo(`referencia/${id}.jpg`, fotoNova, { sobrescrever: true });
            const reg = {
              id, checklist_id: c.id, ordem: p.ordem ?? 0, texto: texto.value.trim(), como_conferir: como.value.trim() || null,
              bloco: bloco.value.trim() || null, tipo: tipo.value,
              unidade: ['numero', 'informativo'].includes(tipo.value) ? unidade.value.trim() || null : null,
              valor_min: tipo.value === 'numero' ? num(vmin.value) : tipo.value === 'escala' ? 1 : null,
              valor_max: tipo.value === 'numero' ? num(vmax.value) : tipo.value === 'escala' ? Number(escalaSel.value) : null,
              texto_padrao: tipo.value === 'numero' ? padrao.value.trim() || null : null,
              opcoes, obrigatoria: ehQ ? obrig.checked : true,
              aspecto_id: insp ? aspSel.value : (p.aspecto_id ?? null),
              area_ids: insp && !todasAreas.checked && areasEsc.size ? [...areasEsc] : null,
              peso: ehQ ? 1 : Number(peso.value), critico: ehQ ? false : critico.checked, permite_na: ehQ ? false : na.checked,
              foto_obrigatoria: ehQ || tipo.value === 'informativo' ? 'nunca' : foto.value, mostra_pendencias: ehQ ? false : pend.checked, ativo: ativo.checked,
              foto_referencia_url: fotoRef,
            };
            const { error } = novo ? await sb.from('ck_perguntas').insert(reg) : await sb.from('ck_perguntas').update(reg).eq('id', id);
            if (error) throw error;
            fechar(); toast('Pergunta salva.'); depois(); carregarBase({ forcar: true }).catch(() => {});
          } catch (e) {
            ev.target.disabled = false;
            limpar(msg, h('div', { class: 'erro-msg' }, msgErro(e)));
          }
        } }, 'Salvar')));
  });
}

// ================================================================== ÁREAS E ASPECTOS
const slug = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function abaAreas(corpo) {
  const [{ data: areas, error }, { data: aspectos, error: e2 }] = await Promise.all([
    sb.from('ck_areas').select('*').order('ordem'), sb.from('ck_aspectos').select('*').order('ordem'),
  ]);
  if (error || e2) throw error || e2;
  const salvar = async (tabela, id, reg) => {
    const { error: e } = id ? await sb.from(tabela).update(reg).eq('id', id) : await sb.from(tabela).insert({ ...reg, codigo: slug(reg.nome) });
    if (e) return toast(/duplicate|unique/i.test(e.message) ? 'Já existe um item com esse nome.' : msgErro(e), 5000);
    toast('Salvo.'); recarregar();
  };
  const linhaArea = (a) => {
    const nome = h('input', { type: 'text', value: a?.nome || '', placeholder: 'Ex.: Pão' });
    const ordem = h('input', { type: 'number', value: a?.ordem ?? ((areas.at(-1)?.ordem || 0) + 1) });
    const ativo = h('input', { type: 'checkbox', checked: a ? a.ativo : true });
    return h('div', { class: 'admin-perg' },
      h('div', { class: 'txt' }, h('div', { class: 'linha-campos' }, campo('Nome', nome), campo('Ordem', ordem)), h('label', { class: 'check' }, ativo, 'Ativa')),
      h('button', { class: 'btn sec peq', onclick: () => {
        if (!nome.value.trim()) return toast('Dê um nome à área.');
        salvar('ck_areas', a?.id, { nome: nome.value.trim(), ordem: Number(ordem.value) || 0, ativo: ativo.checked });
      } }, a ? 'Salvar' : 'Adicionar'));
  };
  const linhaAspecto = (a) => {
    const nome = h('input', { type: 'text', value: a?.nome || '', placeholder: 'Ex.: Higienização' });
    const quando = h('input', { type: 'text', value: a?.quando_onde || '', placeholder: 'Ex.: Antes de liberar cada área e rondas.' });
    const ordem = h('input', { type: 'number', value: a?.ordem ?? ((aspectos.at(-1)?.ordem || 0) + 1) });
    const setor = h('select', null, h('option', { value: '' }, 'Sem setor padrão'),
      estado.setores.filter((s) => s.ativo).map((s) => h('option', { value: s.id, selected: a?.setor_responsavel_id === s.id }, s.nome)));
    const ativo = h('input', { type: 'checkbox', checked: a ? a.ativo : true });
    return h('div', { class: 'admin-perg' },
      h('div', { class: 'txt' }, h('div', { class: 'linha-campos' }, campo('Nome', nome), campo('Ordem', ordem)),
        campo('Quando / onde verificar', quando, 'Aparece para quem inspeciona, junto das perguntas do módulo.'),
        campo('Quem resolve por padrão', setor, 'A não conformidade deste aspecto vira pendência para este setor (a Qualidade pode escolher outro na hora).'),
        h('label', { class: 'check' }, ativo, 'Ativo')),
      h('button', { class: 'btn sec peq', onclick: () => {
        if (!nome.value.trim()) return toast('Dê um nome ao aspecto.');
        salvar('ck_aspectos', a?.id, { nome: nome.value.trim(), ordem: Number(ordem.value) || 0, ativo: ativo.checked, setor_responsavel_id: setor.value || null, quando_onde: quando.value.trim() || null });
      } }, a ? 'Salvar' : 'Adicionar'));
  };
  limpar(corpo,
    h('p', { class: 'suave' }, 'A Qualidade inspeciona cada ÁREA e avalia os MÓDULOS (aspectos) de cada uma, como Higienização, BPF e pessoas, Pragas, Recebimento/estoque e Cadeia fria. Aqui você cadastra as áreas, os módulos, quando verificar e quem resolve cada um. As perguntas ficam em "Checklists, inspeções e questionários" > Perguntas da inspeção.'),
    h('div', { class: 'bloco' }, h('h2', null, 'Áreas'), areas.map(linhaArea), h('h3', { style: { marginTop: '1rem' } }, 'Nova área'), linhaArea(null)),
    h('div', { class: 'bloco' }, h('h2', null, 'Módulos de inspeção (aspectos)'), aspectos.map(linhaAspecto), h('h3', { style: { marginTop: '1rem' } }, 'Novo módulo'), linhaAspecto(null)));
}

// ================================================================== SETORES
async function abaSetores(corpo) {
  const [{ data: setores, error }, { data: perfis }] = await Promise.all([
    sb.from('ck_setores').select('*').order('nome'),
    sb.from('ck_perfis').select('id, nome, setor_id, perfil, ativo').eq('ativo', true).order('nome'),
  ]);
  if (error) throw error;
  limpar(corpo,
    h('p', { class: 'suave' }, 'O gestor do setor é quem aparece no painel de aderência. Os quatro setores são usados pelas regras de alerta e não podem ser apagados, só renomeados ou desativados.'),
    setores.map((s) => {
      const nome = h('input', { type: 'text', value: s.nome });
      const gestor = h('select', null, h('option', { value: '' }, 'Sem gestor definido'),
        perfis.filter((p) => p.setor_id === s.id).map((p) => h('option', { value: p.id, selected: s.gestor_id === p.id }, p.nome)));
      const ativo = h('input', { type: 'checkbox', checked: s.ativo });
      return h('div', { class: 'bloco' },
        h('div', { class: 'linha-campos' }, campo('Nome', nome), campo('Gestor', gestor)),
        h('label', { class: 'check' }, ativo, 'Ativo'),
        h('button', { class: 'btn sec peq', onclick: async () => {
          const { error: e } = await sb.from('ck_setores').update({ nome: nome.value.trim(), gestor_id: gestor.value || null, ativo: ativo.checked }).eq('id', s.id);
          if (e) return toast(msgErro(e));
          toast('Setor salvo.'); recarregar();
        } }, 'Salvar'));
    }));
}

// ================================================================== USUÁRIOS
async function abaUsuarios(corpo) {
  const [{ data: perfis, error }, acesso] = await Promise.all([
    sb.from('ck_perfis').select('*').order('nome'),
    sb.rpc('ck_usuarios_acesso'),
  ]);
  if (error) throw error;
  // último acesso e avisos no celular de cada usuário (só a gerência vê)
  const info = Object.fromEntries((acesso.data || []).map((x) => [x.id, x]));
  const semGestor = estado.setores.filter((s) => s.ativo && !perfis.some((p) => p.ativo && p.perfil === 'gestor' && p.setor_id === s.id));
  limpar(corpo,
    semGestor.length ? h('div', { class: 'erro-msg' }, `Sem gestor cadastrado: ${semGestor.map((s) => s.nome).join(', ')}. Ninguém desses setores consegue preencher checklist.`) : null,
    h('div', { class: 'acoes', style: { marginTop: 0 } }, h('button', { class: 'btn', onclick: () => formUsuario() }, '+ Novo usuário')),
    h('div', { class: 'bloco tabela-wrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Nome'), h('th', null, 'Login'), h('th', null, 'Perfil'), h('th', null, 'Setor'), h('th', null, 'Situação'),
        h('th', null, 'Último acesso'), h('th', null, 'Avisos no celular'), h('th', null, ''))),
      h('tbody', null, perfis.map((p) => {
        const x = info[p.id];
        return h('tr', null,
          h('td', null, p.nome), h('td', null, p.usuario || '—'), h('td', null, p.perfil === 'gerencia' ? 'Gerência' : 'Gestor'),
          h('td', null, p.setor_id ? setorNome(p.setor_id) : '—'), h('td', null, p.ativo ? 'Ativo' : 'Desativado'),
          h('td', null, acesso.error ? '—' : x?.ultimo_acesso ? dataHora(x.ultimo_acesso) : 'Nunca entrou'),
          h('td', null, acesso.error ? '—' : x?.tem_push ? 'Ativados' : h('span', { style: { color: 'var(--problema)' } }, 'Sem avisos')),
          h('td', null, h('button', { class: 'btn sec peq', onclick: () => formUsuario(p) }, 'Editar')));
      })))),
    acesso.error ? h('p', { class: 'suave pequeno' }, `Último acesso indisponível: ${msgErro(acesso.error)}`) : null);
}

function formUsuario(p = null) {
  modal((fechar) => {
    const nome = h('input', { type: 'text', value: p?.nome || '' });
    const usuario = h('input', { type: 'text', value: p?.usuario || '', autocapitalize: 'none', disabled: !!p, placeholder: 'ex.: joao.producao' });
    const senha = h('input', { type: 'text', inputmode: 'numeric', placeholder: p ? 'Deixe vazio para não mudar' : 'Pelo menos 6 dígitos' });
    const perfil = h('select', null, h('option', { value: 'gestor', selected: p?.perfil !== 'gerencia' }, 'Gestor de setor'), h('option', { value: 'gerencia', selected: p?.perfil === 'gerencia' }, 'Gerência'));
    const setor = h('select', null, h('option', { value: '' }, '—'), estado.setores.map((s) => h('option', { value: s.id, selected: p?.setor_id === s.id }, s.nome)));
    const ativo = h('input', { type: 'checkbox', checked: p ? p.ativo : true });
    const msg = h('div');
    const erro = (t) => limpar(msg, h('div', { class: 'erro-msg' }, t));
    return h('div', null,
      h('h2', null, p ? 'Editar usuário' : 'Novo usuário'), msg,
      campo('Nome', nome),
      campo('Usuário (login)', usuario, p ? null : 'O gestor entra com este usuário e o PIN.'),
      campo(p ? 'Novo PIN ou senha' : 'PIN ou senha', senha),
      h('div', { class: 'linha-campos' }, campo('Perfil', perfil), campo('Setor', setor)),
      p ? h('label', { class: 'check' }, ativo, 'Ativo') : null,
      h('div', { class: 'acoes' },
        h('button', { class: 'btn sec', onclick: fechar }, 'Cancelar'),
        h('button', { class: 'btn', onclick: async (ev) => {
          if (!nome.value.trim()) return erro('Informe o nome.');
          if (perfil.value === 'gestor' && !setor.value) return erro('Escolha o setor do gestor.');
          if ((!p || senha.value) && senha.value.length < 6) return erro('O PIN ou senha precisa ter pelo menos 6 dígitos.');
          ev.target.disabled = true;
          try {
            if (!p) {
              if (!/^[a-z0-9._-]{3,}$/i.test(usuario.value.trim())) throw new Error('Usuário só com letras, números, ponto ou traço (mínimo 3).');
              const { data, error } = await sb.functions.invoke('ck-admin-usuarios', { body: {
                acao: 'criar', nome: nome.value.trim(), usuario: usuario.value.trim().toLowerCase(), senha: senha.value,
                perfil: perfil.value, setor_id: perfil.value === 'gestor' ? setor.value : null } });
              if (error || data?.erro) throw new Error(data?.erro || await erroDaFuncao(error));
            } else {
              const { error } = await sb.from('ck_perfis').update({
                nome: nome.value.trim(), perfil: perfil.value, setor_id: perfil.value === 'gestor' ? setor.value : null, ativo: ativo.checked }).eq('id', p.id);
              if (error) throw error;
              if (senha.value) {
                const { data, error: e2 } = await sb.functions.invoke('ck-admin-usuarios', { body: { acao: 'redefinir_senha', id: p.id, senha: senha.value } });
                if (e2 || data?.erro) throw new Error(data?.erro || await erroDaFuncao(e2));
              }
            }
            fechar(); toast('Usuário salvo.'); recarregar();
          } catch (e) {
            ev.target.disabled = false; erro(msgErro(e));
          }
        } }, 'Salvar')));
  });
}

// mensagem de erro devolvida pela Edge Function
async function erroDaFuncao(error) {
  try { const corpo = await error.context.json(); if (corpo?.erro) return corpo.erro; } catch { /* sem corpo */ }
  return error?.message || 'Não foi possível salvar.';
}

// ================================================================== AJUSTES
async function abaAjustes(corpo) {
  const { data, error } = await sb.from('ck_config').select('*').order('chave');
  if (error) throw error;
  const cfg = Object.fromEntries(data.map((c) => [c.chave, c.valor]));
  const ckGestor = h('input', { type: 'checkbox', checked: cfg.cr_gestor_pode_editar !== 'false' });
  let motivos = [];
  try { motivos = JSON.parse(cfg.cr_motivos_reprogramacao || '[]'); } catch { motivos = []; }
  const txtMotivos = h('textarea', { rows: 6 }); txtMotivos.value = motivos.join('\n');
  const vapidInput = h('input', { type: 'text', value: cfg.vapid_public_key || '', placeholder: 'Cole a chave pública (começa com B...)', autocomplete: 'off' });
  const salvarCfg = async (chave, valor) => {
    const { error: e } = await sb.from('ck_config').update({ valor }).eq('chave', chave);
    if (e) return toast(msgErro(e));
    toast('Salvo.');
  };
  limpar(corpo,
    h('div', { class: 'bloco' },
      h('h2', null, 'Cronogramas'),
      h('label', { class: 'check' }, ckGestor, 'Gestores de Limpeza e Manutenção podem adicionar e editar as tarefas do próprio setor'),
      h('p', { class: 'suave pequeno' }, 'Desligado: só a gerência mexe no plano. Pausar, arquivar e excluir são sempre só da gerência.'),
      h('button', { class: 'btn sec peq', onclick: () => salvarCfg('cr_gestor_pode_editar', ckGestor.checked ? 'true' : 'false') }, 'Salvar'),
      h('label', { class: 'campo', style: { marginTop: '18px' } }, h('span', null, 'Motivos para reprogramar (um por linha)'), txtMotivos),
      h('button', { class: 'btn sec peq', onclick: () => {
        const lista = txtMotivos.value.split('\n').map((x) => x.trim()).filter(Boolean);
        if (!lista.length) return toast('Deixe pelo menos um motivo.');
        salvarCfg('cr_motivos_reprogramacao', JSON.stringify(lista));
      } }, 'Salvar motivos')),
    h('div', { class: 'bloco' },
      h('h2', null, 'Avisos no celular (push)'),
      h('p', { class: 'suave pequeno' }, cfg.vapid_public_key
        ? 'Chave cadastrada. Os usuários já podem ativar os avisos na aba Avisos, desde que a Edge Function ck-push e o agendamento estejam ligados (ver README).'
        : 'Ainda sem chave: os avisos só aparecem dentro do app. Gere a chave com scripts/gerar-vapid.mjs e cole a chave PÚBLICA aqui.'),
      campo('Chave pública VAPID', vapidInput),
      h('button', { class: 'btn sec peq', onclick: () => salvarCfg('vapid_public_key', vapidInput.value.trim()) }, 'Salvar chave')),
    h('div', { class: 'bloco' },
      h('h2', null, 'Prazos e avisos'),
      data.filter((c) => !['cr_gestor_pode_editar', 'cr_motivos_reprogramacao', 'vapid_public_key'].includes(c.chave)).map((c) => {
        const lim = LIMITES_CFG[c.chave] || { min: 1, max: 100000 };
        const v = h('input', { type: 'number', min: lim.min, max: lim.max, step: 1, inputmode: 'numeric', value: c.valor, required: true });
        return h('div', { class: 'admin-perg' },
          h('div', { class: 'txt' }, c.descricao || c.chave, h('small', { class: 'suave', style: { display: 'block' } }, `Entre ${lim.min} e ${lim.max}.`)),
          h('div', { style: { width: '110px' } }, v),
          h('button', { class: 'btn sec peq', onclick: async (ev) => {
            // valor vazio ou zero aqui derrubava todos os envios: só salva inteiro dentro dos limites
            const ok = inteiroValido(v.value, lim);
            if (ok.erro) { v.focus(); return toast(ok.erro, 4000); }
            const btn = ev.currentTarget; // currentTarget vira null depois do await
            btn.disabled = true;
            const { error: e } = await sb.from('ck_config').update({ valor: String(ok.valor) }).eq('chave', c.chave);
            btn.disabled = false;
            if (e) return toast(msgErro(e));
            v.value = ok.valor;
            toast('Salvo.');
          } }, 'Salvar'));
      })));
}
