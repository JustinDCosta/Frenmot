// Text extraction from PDF files with PDF.js, loaded on first use.

const VERSION = '3.11.174';
const BASE = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${VERSION}`;
const MAX_BYTES = 60 * 1024 * 1024;

let loading = null;

function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `${BASE}/pdf.min.js`;
      s.integrity = 'sha512-q+4liFwdPC/bNdhUpZx6aXDx/h77yEQtn4I1slHydcbZK34nLaR3cAeYSJshoxIOq3mjEf7xJE8YWIUHMn+oCQ==';
      s.crossOrigin = 'anonymous';
      s.onload = () => {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = `${BASE}/pdf.worker.min.js`;
        resolve(window.pdfjsLib);
      };
      s.onerror = () => {
        loading = null;
        reject(new Error('Could not load the PDF reader. PDF import needs an internet connection the first time.'));
      };
      document.head.append(s);
    });
  }
  return loading;
}

/** Rebuild lines and paragraphs from positioned text items. */
function pageText(items) {
  let out = '';
  let lastY = null;
  let lastHeight = 10;
  for (const it of items) {
    if (!('str' in it)) continue;
    const y = it.transform[5];
    const height = Math.abs(it.transform[3]) || it.height || lastHeight;
    if (lastY !== null && Math.abs(y - lastY) > 0.5) {
      const gap = Math.abs(lastY - y);
      if (gap > Math.max(height, lastHeight) * 1.8) out += '\n\n';
      else if (/[A-Za-zÀ-ÿ]-$/.test(out)) out = out.slice(0, -1);
      else out += ' ';
    }
    out += it.str;
    if (it.hasEOL) out += ' ';
    lastY = y;
    lastHeight = height;
  }
  return out.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

/** Extract the text of a PDF file. onProgress(page, pages). */
export async function extractText(file, onProgress) {
  if (file.size > MAX_BYTES) throw new Error('That PDF is larger than 60 MB.');
  const lib = await loadPdfJs();
  let pdf;
  try {
    pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  } catch (err) {
    if (err?.name === 'PasswordException') throw new Error('That PDF is password protected.');
    throw new Error('That file could not be opened as a PDF.');
  }
  const parts = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    parts.push(pageText(content.items));
    onProgress?.(p, pdf.numPages);
  }
  const text = parts.filter(Boolean).join('\n\n');
  if (text.replace(/\s/g, '').length < 20) {
    throw new Error('No text found. This PDF is probably scanned images, which Frenmot cannot read.');
  }
  return { text, pages: pdf.numPages };
}
