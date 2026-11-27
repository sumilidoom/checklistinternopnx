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
export const rascunhos = loja('rascunhos');
export const fila = loja('fila');

// ao sair: apaga dados e memória do usuário (a fila de envio fica, para não perder checklist)
export async function limparTudo() {
  await tx('kv', 'readwrite', (s) => { s.clear(); });
  await rascunhos.limpar();
}
