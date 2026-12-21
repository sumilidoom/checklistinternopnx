// Avisos do usuário + ativar notificações neste celular
import { sb, msgErro } from '../supa.js';
import { h, limpar, toast, dataHora } from '../ui.js';
import { ic } from '../icones.js';
import { ativarPush, pushAtivo, atualizarNaoLidos } from '../app.js';
import { linkSeguro } from '../validar.js';

const ICONE = { temperatura: 'termometro', critico: 'alerta', pendencia_aberta: 'pendencia', pendencia_vencida: 'relogio', pendencia_resolvida: 'ok', pendencia_reaberta: 'voltar', atraso: 'relogio', comentario: 'aviso', lembrete: 'relogio', resumo_atrasos: 'relatorio', resumo_vencidas: 'relatorio', cr_atraso: 'cronograma', cr_dia: 'cronograma' };

export async function render(main) {
  const pushBox = h('div', { class: 'bloco' });
  const area = h('div', { class: 'lista' });
  limpar(main, h('h1', null, 'Avisos'), pushBox, area);

  const desenharPush = async () => {
    const ativo = await pushAtivo().catch(() => false);
    limpar(pushBox,
      h('b', null, ativo ? 'Avisos ativados neste celular.' : 'Receba os avisos no celular'),
      h('p', { class: 'suave pequeno', style: { margin: '.3rem 0 .6rem' } }, ativo
        ? 'Você recebe pendências novas, temperatura fora do padrão e atrasos mesmo com o app fechado.'
        : 'No iPhone, primeiro use "Adicionar à Tela de Início" no Safari e abra o app por lá.'),
      ativo ? null : h('button', { class: 'btn', onclick: async () => {
        try { await ativarPush(); toast('Avisos ativados.'); desenharPush(); } catch (e) { toast(msgErro(e), 5000); }
      } }, ic('aviso', 18), 'Ativar avisos'));
  };
  desenharPush();

  if (!navigator.onLine) return limpar(area, h('div', { class: 'vazio' }, 'Os avisos aparecem quando houver internet.'));
  const { data, error } = await sb.from('ck_alertas').select('*').order('criado_em', { ascending: false }).limit(100);
  if (error) return limpar(area, h('div', { class: 'erro-msg' }, msgErro(error)));

  const naoLidos = data.filter((a) => !a.lido_em);
  limpar(area,
    naoLidos.length ? h('button', { class: 'btn sec', onclick: async () => {
      await sb.from('ck_alertas').update({ lido_em: new Date().toISOString() }).in('id', naoLidos.map((a) => a.id));
      atualizarNaoLidos(); render(main);
    } }, 'Marcar todos como lidos') : null,
    data.length ? data.map((a) => h('a', {
      class: `item-ck ${a.lido_em ? '' : (a.tipo === 'temperatura' || a.tipo === 'critico') ? 'atrasado' : 'pendente'}`,
      href: linkSeguro(a.link),
      onclick: async () => { if (!a.lido_em) { await sb.from('ck_alertas').update({ lido_em: new Date().toISOString() }).eq('id', a.id); atualizarNaoLidos(); } },
    },
      h('span', { class: 'aviso-ic' + ((a.tipo === 'temperatura' || a.tipo === 'critico') ? ' urgente' : '') }, ic(ICONE[a.tipo] || 'aviso', 18)),
      h('div', { class: 'corpo' },
        h('div', { class: 'nome', style: a.lido_em ? { fontWeight: 400 } : null }, a.titulo),
        h('div', { class: 'detalhe' }, a.corpo),
        h('div', { class: 'detalhe' }, dataHora(a.criado_em))))) : h('div', { class: 'vazio' }, 'Nenhum aviso.'));
}
