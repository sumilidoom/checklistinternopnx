// Ícones em traço (24x24), mesmo estilo da tela de folha Pannemix
const P = {
  hoje: 'M4 5h16v15H4zM4 9h16M9 3v4M15 3v4M8.5 14.5l2.2 2.2 4.8-4.8',
  pendencia: 'M12 9v4M12 17h.01M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  historico: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  aviso: 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  painel: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  relatorio: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13h6M9 17h6',
  admin: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  camera: 'M3 8a2 2 0 0 1 2-2h2l2-3h6l2 3h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  mic: 'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
  parar: 'M6 6h12v12H6z',
  imagem: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01',
  numero: 'M4 9h16M4 15h16M10 3L8 21M16 3l-2 18',
  ok: 'M5 12.5l4.5 4.5L19 7.5',
  problema: 'M6 6l12 12M18 6L6 18',
  na: 'M5 12h14',
  alerta: 'M12 8v5M12 16.5h.01M12 3l9.5 17h-19z',
  sair: 'M15 4h4v16h-4M10 17l5-5-5-5M15 12H3',
  seta: 'M9 6l6 6-6 6',
  voltar: 'M15 6l-6 6 6 6',
  fechar: 'M6 6l12 12M18 6L6 18',
  mais: 'M12 5v14M5 12h14',
  baixar: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  termometro: 'M14 14.8V4a2 2 0 0 0-4 0v10.8a4 4 0 1 0 4 0z',
  relogio: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  nuvem: 'M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.4 1.6A3.3 3.3 0 0 0 7 18z',
  cronograma: 'M4 5h16v15H4zM4 9h16M9 3v4M15 3v4M12 12v3l2 1.5',
  equip: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  arrastar: 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01',
  copiar: 'M9 9h11v11H9zM5 15H4V4h11v1',
  pausar: 'M8 5v14M16 5v14',
  play: 'M7 4l13 8-13 8z',
  lixo: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14',
  arquivo: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  upload: 'M12 21V9M7 14l5-5 5 5M4 3h16',
  editar: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  lista: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  clipe: 'M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7',
};

export function ic(nome, tam = 20) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', tam);
  svg.setAttribute('height', tam);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ic ic-' + nome);
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', P[nome] || P.alerta);
  svg.append(p);
  return svg;
}
