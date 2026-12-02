// Mesma regra de nota usada no banco (ck_enviar_execucao), para mostrar no resumo antes de enviar.

export function dentroPadrao(valor, min, max) {
  if (valor === null || valor === undefined || valor === '' || Number.isNaN(Number(valor))) return null;
  const v = Number(valor);
  return (min === null || min === undefined || v >= Number(min)) && (max === null || max === undefined || v <= Number(max));
}

// perguntas de questionário: não entram na nota nem abrem pendência
export const TIPOS_QUESTIONARIO = ['texto', 'escolha', 'multipla', 'escala'];
export const ehTipoQuestionario = (tipo) => TIPOS_QUESTIONARIO.includes(tipo);

// pergunta de questionário já tem resposta?
export function questionarioRespondido(pergunta, r) {
  if (!r) return false;
  if (pergunta.tipo === 'texto') return !!(r.valor_texto && r.valor_texto.trim());
  if (pergunta.tipo === 'escala') return r.valor_numerico !== null && r.valor_numerico !== undefined && r.valor_numerico !== '';
  return Array.isArray(r.opcoes_escolhidas) && r.opcoes_escolhidas.length > 0;
}

// resposta efetiva: número fora do padrão vira "problema"
export function respostaEfetiva(pergunta, r) {
  if (ehTipoQuestionario(pergunta.tipo)) return questionarioRespondido(pergunta, r) ? 'info' : null;
  if (!r) return null;
  if (pergunta.tipo === 'informativo') return 'info';
  if (r.resposta === 'na') return 'na';
  if (pergunta.tipo === 'numero') {
    const d = dentroPadrao(r.valor_numerico, pergunta.valor_min, pergunta.valor_max);
    return d === null ? null : d ? 'ok' : 'problema';
  }
  return r.resposta || null;
}

export function semaforo(nota) {
  if (nota === null || nota === undefined) return null;
  return nota >= 90 ? 'verde' : nota >= 75 ? 'amarelo' : 'vermelho';
}
export const NOME_SEMAFORO = { verde: 'Bom', amarelo: 'Atenção', vermelho: 'Ruim' };

export function calcularNota(perguntas, respostas) {
  let somaOk = 0, somaTot = 0, ok = 0, problema = 0, na = 0, critico = false;
  for (const p of perguntas) {
    const e = respostaEfetiva(p, respostas[p.id]);
    if (e === 'ok') { somaOk += p.peso; somaTot += p.peso; ok++; }
    else if (e === 'problema') { somaTot += p.peso; problema++; if (p.critico) critico = true; }
    else if (e === 'na') na++;
  }
  let nota = null;
  if (somaTot > 0) {
    nota = Math.round((somaOk / somaTot) * 1000) / 10;
    if (critico) nota = Math.min(nota, 74);
  }
  return { nota, semaforo: semaforo(nota), ok, problema, na, critico };
}

// Inspeção da Qualidade: nota de cada aspecto (Limpeza, Organização...), com a mesma regra da nota geral.
// Devolve { [aspecto_id]: { nota, semaforo, ok, problema, na, critico } }
export function calcularPorAspecto(perguntas, respostas) {
  const grupos = {};
  for (const p of perguntas) {
    if (!p.aspecto_id) continue;
    (grupos[p.aspecto_id] ||= []).push(p);
  }
  return Object.fromEntries(Object.entries(grupos).map(([id, ps]) => [id, calcularNota(ps, respostas)]));
}

// a pergunta vale para esta área? (area_ids vazio = todas as áreas)
export const perguntaDaArea = (pergunta, areaId) => !pergunta.area_ids?.length || pergunta.area_ids.includes(areaId);

