/**
 * Extrai o texto de um PDF no próprio navegador (o arquivo não é enviado a nenhum servidor),
 * reconstruindo as linhas pela posição dos textos na página.
 *
 * O pdf.js é carregado sob demanda, só quando alguém importa um arquivo.
 */

const PDFJS_BASE = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/";
const LINE_TOLERANCE = 2; // diferença máxima de altura (pt) para ser a mesma linha

let pdfjsPromise = null;

function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(/* @vite-ignore */ `${PDFJS_BASE}pdf.min.mjs`)
      .then((lib) => {
        lib.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}pdf.worker.min.mjs`;
        return lib;
      })
      .catch((e) => {
        pdfjsPromise = null;
        throw new Error("Não foi possível carregar o leitor de PDF. Confira a conexão e tente de novo.", { cause: e });
      });
  }
  return pdfjsPromise;
}

/** Agrupa os textos de uma página em linhas (de cima para baixo, da esquerda para a direita). */
function pageLines(items) {
  const parts = items
    .filter((it) => typeof it.str === "string" && it.str.trim())
    .map((it) => ({ text: it.str.trim(), x: it.transform[4], y: it.transform[5] }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const lines = [];
  for (const part of parts) {
    const line = lines.find((l) => Math.abs(l.y - part.y) <= LINE_TOLERANCE);
    if (line) line.parts.push(part);
    else lines.push({ y: part.y, parts: [part] });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((l) => l.parts.sort((a, b) => a.x - b.x).map((p) => p.text).join(" "));
}

/** @param {File|Blob} file  @returns {Promise<string>} texto com uma linha por linha visual */
export async function extractPdfText(file) {
  const pdfjs = await loadPdfJs();
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  } catch (e) {
    throw new Error("Não consegui abrir esse arquivo. Confira se é o PDF do relatório do ponto.", { cause: e });
  }
  const lines = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      lines.push(...pageLines((await page.getTextContent()).items));
    }
  } finally {
    doc.destroy();
  }
  return lines.join("\n");
}
