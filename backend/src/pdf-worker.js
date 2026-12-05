import { parentPort, workerData } from "node:worker_threads";
import path from "node:path";
import { createRequire } from "node:module";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const require = createRequire(import.meta.url);
const assets = path.dirname(require.resolve("pdfjs-dist/package.json"));
const { buffer, maxPages, maxCharacters } = workerData;
let task;
try {
  task = getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWorkerFetch: false,
    cMapUrl: path.join(assets, "cmaps/"),
    cMapPacked: true,
    standardFontDataUrl: path.join(assets, "standard_fonts/"),
    verbosity: 0,
  });
  const doc = await task.promise;
  if (doc.numPages > maxPages)
    throw new Error(`PDF exceeds the ${maxPages}-page limit.`);
  const pages = [];
  let size = 0;
  for (let page = 1; page <= doc.numPages; page++) {
    const pdfPage = await doc.getPage(page);
    const content = await pdfPage.getTextContent();
    const text = content.items
      .map((item) => (item.str ? item.str + (item.hasEOL ? "\n" : " ") : ""))
      .join("")
      .replace(/\u0000/g, "")
      .trim();
    size += text.length;
    if (size > maxCharacters)
      throw new Error(
        `PDF exceeds the ${maxCharacters.toLocaleString("en-US")}-character text limit.`,
      );
    if (text) pages.push({ page, text });
    pdfPage.cleanup();
  }
  if (!pages.length)
    throw new Error(
      "No extractable text found. Scanned PDFs require OCR; upload a PDF with selectable text.",
    );
  parentPort.postMessage({ pages, page_count: doc.numPages });
} catch (error) {
  const message = /exceeds|No extractable/.test(error.message)
    ? error.message
    : "Cannot read this PDF. Use a valid, unencrypted PDF with selectable text.";
  parentPort.postMessage({ error: message });
} finally {
  await task?.destroy();
}
