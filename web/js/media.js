// Fotos (comprimidas no celular) e gravação de áudio

const LADO_MAX = 1280;
const QUALIDADE = 0.7;

// Abre a câmera (ou galeria) e devolve a foto já comprimida em JPEG
export function tirarFoto() {
  return new Promise((ok) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.capture = 'environment';
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const arq = input.files && input.files[0];
      input.remove();
      if (!arq) return ok(null);
      try { ok(await comprimir(arq)); } catch { ok(arq); }
    });
    document.body.append(input);
    input.click();
  });
}

// Escolhe foto ou PDF (certificado/laudo); foto é comprimida, PDF vai como está
export function escolherArquivo(accept = 'image/*,application/pdf') {
  return new Promise((ok) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept; input.style.display = 'none';
    input.addEventListener('change', async () => {
      const arq = input.files && input.files[0];
      input.remove();
      if (!arq) return ok(null);
      if (arq.type.startsWith('image/')) { try { return ok(await comprimir(arq)); } catch { return ok(arq); } }
      ok(arq);
    });
    document.body.append(input);
    input.click();
  });
}

export async function comprimir(arquivo) {
  const img = await carregarImagem(arquivo);
  let { width: w, height: h } = img;
  const escala = Math.min(1, LADO_MAX / Math.max(w, h));
  w = Math.round(w * escala); h = Math.round(h * escala);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  img.close && img.close();
  return new Promise((ok) => canvas.toBlob((b) => ok(b || arquivo), 'image/jpeg', QUALIDADE));
}

async function carregarImagem(arquivo) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(arquivo, { imageOrientation: 'from-image' }); } catch { /* segue */ }
  }
  return new Promise((ok, falha) => {
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = falha;
    img.src = url;
  });
}

// Gravador de áudio: const g = await novoGravador(); g.parar() -> Blob
export async function novoGravador() {
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    throw new Error('Este celular não grava áudio pelo app. Escreva o que aconteceu.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const tipos = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg'];
  const mimeType = tipos.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
  const pedacos = [];
  rec.ondataavailable = (e) => e.data.size && pedacos.push(e.data);
  rec.start();
  const inicio = Date.now();
  return {
    inicio,
    parar: () => new Promise((ok) => {
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        ok(new Blob(pedacos, { type: rec.mimeType || 'audio/webm' }));
      };
      rec.stop();
    }),
    cancelar: () => { try { rec.stop(); } catch { /* */ } stream.getTracks().forEach((t) => t.stop()); },
  };
}

export function extensao(blob) {
  const t = blob.type || '';
  if (t.includes('pdf')) return 'pdf';
  if (t.includes('jpeg')) return 'jpg';
  if (t.includes('png')) return 'png';
  if (t.includes('mp4')) return 'm4a';
  if (t.includes('ogg')) return 'ogg';
  if (t.includes('webm')) return 'webm';
  return 'bin';
}

// URLs de pré-visualização para blobs guardados no aparelho
const urls = new WeakMap();
export function urlBlob(blob) {
  if (!blob) return null;
  if (!urls.has(blob)) urls.set(blob, URL.createObjectURL(blob));
  return urls.get(blob);
}
