// IndexedDB: guarda no aparelho os cadastros, os rascunhos e a fila de envio
// (inclusive fotos e áudios), para funcionar sem internet.
const NOME = 'ck-pannemix';
const VERSAO = 1;
let dbPromise;

function abrir() {
  if (!dbPromise) {
    dbPromise = new Promise((ok, falha) => {
      const req = indexedDB.open(NOME, VERSAO);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('rascunhos')) db.createObjectStore('rascunhos', { keyPath: 'checklist_id' });
        if (!db.objectStoreNames.contains('fila')) db.createObjectStore('fila', { keyPath: 'id' });
      };
      req.onsuccess = () => ok(req.result);
      req.onerror = () => falha(req.error);
    });
  }
  return dbPromise;
}

async function tx(loja, modo, fn) {
  const db = await abrir();
  return new Promise((ok, falha) => {
    const t = db.transaction(loja, modo);
    fn(t.objectStore(loja));
    t.oncomplete = () => ok();
    t.onerror = () => falha(t.error);
    t.onabort = () => falha(t.error);
  });
}

const pedido = (req) => new Promise((ok, falha) => { req.onsuccess = () => ok(req.result); req.onerror = () => falha(req.error); });

export const kv = {
  get: async (k) => pedido((await abrir()).transaction('kv').objectStore('kv').get(k)),
  set: (k, v) => tx('kv', 'readwrite', (s) => { s.put(v, k); }),
  del: (k) => tx('kv', 'readwrite', (s) => { s.delete(k); }),
};

function loja(nome) {
  return {
    get: async (id) => pedido((await abrir()).transaction(nome).objectStore(nome).get(id)),
    todos: async () => pedido((await abrir()).transaction(nome).objectStore(nome).getAll()),
    put: (v) => tx(nome, 'readwrite', (s) => { s.put(v); }),
    del: (id) => tx(nome, 'readwrite', (s) => { s.delete(id); }),
    limpar: () => tx(nome, 'readwrite', (s) => { s.clear(); }),
  };
}
const rascunhosBase = loja('rascunhos');
export const fila = loja('fila');

// Rascunhos guardados POR USUÁRIO: no celular compartilhado, quem sai não perde o que começou,
// e quem entra depois não vê nem apaga o rascunho do outro. A chave guardada é "<usuário>|<chave>".
let donoAtual = () => null;
export function definirDonoRascunhos(fn) { donoAtual = fn; }
const prefixo = () => `${donoAtual() || 'anon'}|`;
const ehLegado = (v) => !String(v.checklist_id).includes('|'); // gravado antes desta versão
const meuLegado = (v) => ehLegado(v) && (!v.usuario_id || v.usuario_id === donoAtual());
const semPrefixo = (v) => ({ ...v, checklist_id: String(v.checklist_id).slice(String(v.checklist_id).indexOf('|') + 1) });

export const rascunhos = {
  async get(chave) {
    const v = await rascunhosBase.get(prefixo() + chave);
    if (v) return semPrefixo(v);
    const antigo = await rascunhosBase.get(chave);
    return antigo && meuLegado(antigo) ? antigo : undefined;
  },
  async todos() {
    const p = prefixo();
    return (await rascunhosBase.todos())
      .filter((v) => String(v.checklist_id).startsWith(p) || meuLegado(v))
      .map((v) => (ehLegado(v) ? v : semPrefixo(v)));
  },
  async put(v) {
    await rascunhosBase.put({ ...v, checklist_id: prefixo() + v.checklist_id });
    const antigo = await rascunhosBase.get(v.checklist_id);
    if (antigo && meuLegado(antigo)) await rascunhosBase.del(v.checklist_id);
  },
  async del(chave) {
    await rascunhosBase.del(prefixo() + chave);
    const antigo = await rascunhosBase.get(chave);
    if (antigo && meuLegado(antigo)) await rascunhosBase.del(chave);
  },
};

// ao sair: apaga a memória do usuário (cadastros e telas guardadas).
// A fila de envio e os rascunhos ficam: são de cada usuário e voltam quando ele entrar de novo.
export async function limparTudo() {
  await tx('kv', 'readwrite', (s) => { s.clear(); });
}
