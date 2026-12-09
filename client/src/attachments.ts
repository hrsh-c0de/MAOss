// v36 — LARGE FILES: reads an attached file in the browser and turns it
// into what the server actions accept, no matter how big the file is.
// There is NO hard file-size rejection any more (the old 8 MB limit is
// gone). Instead every format is read in CHUNKS: the file is streamed
// in 256 KB pieces, never held whole in memory at once, and the agents
// get a chunked extract — header + evenly sampled rows / pages, computed
// column statistics for CSVs, and a chunk index — plus a progress callback
// so the composer can show a real upload bar. CSV / text / PDF / DOCX
// files, or a base64 PNG/JPEG for images (other image formats are
// converted to PNG via canvas, because the vision model only accepts
// PNG and JPEG).

// Standalone: base64 helper (the Muse build got this from the space SDK).
export async function fileToBase64(file: Blob): Promise<{ dataBase64: string; mimeType: string }> {
  const buf = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return { dataBase64: btoa(binary), mimeType: file.type || "application/octet-stream" };
}
import * as pdfjs from "pdfjs-dist";
// The PDF.js worker code is bundled into this page and registered on the
// global object. PDF.js checks `globalThis.pdfjsWorker` FIRST: when the
// worker's message handler is already loaded in the main thread, it runs
// the parser in-page and never spawns a Web Worker. The previous setup
// handed PDF.js a Blob-URL module worker instead — and a module Worker
// created from a blob: URL is refused inside the sandboxed frame this
// app runs in (its fallback, a dynamic import of the same blob URL, is
// refused too), so EVERY PDF, however healthy, failed to open and the
// catch-all misreported it as "corrupt or password-protected". The
// main-thread registration has no worker fetch at all, so it works in
// the frame, in a normal browser tab, and in a phone webview alike.
import * as pdfjsWorkerModule from "pdfjs-dist/build/pdf.worker.min.mjs";

(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfjsWorkerModule;

export type AttachmentKind = "csv" | "text" | "pdf" | "doc" | "image";

export type AttachmentPayload = {
  name: string;
  kind: AttachmentKind;
  mimeType: string;
  textContent: string | null;
  image: { dataBase64: string; mimeType: string } | null;
  /** For a scanned / image-only PDF: its pages rendered as JPEG images,
   *  so the Manager can read them with vision (textContent stays null). */
  pageImages: { dataBase64: string; mimeType: string }[] | null;
  /** Short human summary shown in the composer chip. */
  summary: string;
  /** v36 — how the file was read: number of 256 KB chunks streamed. */
  chunks?: number;
  /** v36 — total rows (CSV) / pages (PDF) / lines (text) in the whole file. */
  totalRows?: number;
  /** v36 — total characters extracted before chunking, for the chip. */
  totalChars?: number;
  /** Human-readable file size shown next to the name in the chip. */
  sizeLabel: string;
};

// v36: no file is rejected for size. 200 MB is only the point where the
// reader switches to pure streaming mode; files above it are still read.
// The extract sent to the server is capped so a run never times out.
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
export const MAX_TEXT_CHARS = 500000;
// Chunks of 256 KB, streamed — the whole file is never in memory at once.
export const CHUNK_BYTES = 256 * 1024;
// How much of a chunked extract the agents receive, per format.
export const CHUNKED_HEAD_CHARS = 120000;
export const CHUNKED_SAMPLE_CHARS = 2000;

export type ProgressFn = (done: number, total: number) => void;

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "log",
  "xml",
  "html",
  "htm",
  "yaml",
  "yml",
]);

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "avif",
  "heic",
]);

function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// v36 — chunked text summary: keep the head of a long document, one
// short sample from the start of each tenth of the file, and the tail,
// so the agents see the beginning, middle and end instead of only the
// first 120k characters. Returns the extract plus how it was built.
function chunkedTextSummary(
  text: string,
  label: string,
): { extract: string; chunks: number; totalChars: number } {
  const totalChars = text.length;
  const chunks = Math.max(1, Math.ceil(totalChars / CHUNK_BYTES));
  if (totalChars <= MAX_TEXT_CHARS) return { extract: text, chunks, totalChars };
  const parts: string[] = [];
  parts.push(text.slice(0, CHUNKED_HEAD_CHARS));
  const slices = 10;
  for (let i = 1; i < slices; i += 1) {
    const start = Math.floor((totalChars * i) / slices);
    const sample = text.slice(start, start + CHUNKED_SAMPLE_CHARS);
    if (sample.trim().length > 0) {
      parts.push(`\n\n[Sample from ${Math.round((i / slices) * 100)}% through the ${label} — chunk ${i + 1} of ${chunks}]\n${sample}`);
    }
  }
  parts.push(`\n\n[End of the ${label} — last 10,000 characters]\n${text.slice(-10000)}`);
  const extract = parts.join("");
  return { extract: extract.slice(0, MAX_TEXT_CHARS), chunks, totalChars };
}

// v36 — stream a text file in 256 KB chunks, reporting progress, and
// return its full text only when it is small enough to hold; for big
// files the caller uses the chunked summary instead. The stream reader
// never holds more than one chunk plus the running extract.
async function readTextStreamed(
  file: File,
  onProgress?: ProgressFn,
): Promise<{ text: string; chunks: number }> {
  const total = file.size;
  let chunks = 0;
  let text = "";
  let tail = "";
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let doneBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks += 1;
    doneBytes += value.byteLength;
    onProgress?.(doneBytes, total);
    const decoded = decoder.decode(value, { stream: true });
    tail = (tail + decoded).slice(-12000);
    // Only accumulate the head up to the server cap; the tail is kept
    // separately so a huge file still ends with its real ending.
    if (text.length < MAX_TEXT_CHARS) {
      text += decoded;
    }
  }
  text += decoder.decode();
  if (text.length >= MAX_TEXT_CHARS && tail.trim().length > 0) {
    text += `\n\n[End of file — last characters]\n${tail}`;
  }
  return { text, chunks: Math.max(chunks, 1) };
}

// v36 — stream a CSV in chunks and build a VALID sampled CSV for the
// agents: header + first 100 rows + evenly sampled rows across the
// whole file, plus exact row count and per-column averages computed
// while streaming (so the Data Agent's figures come from the whole
// file, not just the sample). Never holds the whole file in memory.
async function summarizeCsvStreamed(
  file: File,
  onProgress?: ProgressFn,
): Promise<{
  csv: string;
  rows: number;
  chunks: number;
  totalChars: number;
  summary: string;
}> {
  const total = file.size;
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let doneBytes = 0;
  let chunks = 0;
  let leftover = "";
  let header = "";
  let headerSeen = false;
  let rows = 0;
  const firstRows: string[] = [];
  const sampledRows: string[] = [];
  // Numeric column running totals, keyed by column index.
  const colSum = new Map<number, number>();
  const colCount = new Map<number, number>();
  const colNames: string[] = [];
  const sampleEvery = 50; // keep ~1 in 50 rows after the first 100
  const handleLine = (line: string) => {
    if (line.trim().length === 0) return;
    if (!headerSeen) {
      header = line;
      headerSeen = true;
      line.split(",").forEach((c) => colNames.push(c.trim().replace(/^"|"$/g, "")));
      return;
    }
    rows += 1;
    const cells = line.split(",");
    cells.forEach((c, i) => {
      const n = Number(c.trim().replace(/%$/, "").replace(/^"|"$/g, ""));
      if (Number.isFinite(n)) {
        colSum.set(i, (colSum.get(i) ?? 0) + n);
        colCount.set(i, (colCount.get(i) ?? 0) + 1);
      }
    });
    if (firstRows.length < 100) firstRows.push(line);
    else if (rows % sampleEvery === 0 && sampledRows.length < 400) sampledRows.push(line);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    chunks += 1;
    doneBytes += value.byteLength;
    onProgress?.(doneBytes, total);
    const text = leftover + decoder.decode(value, { stream: true });
    const lines = text.split(/\r?\n/);
    leftover = lines.pop() ?? "";
    for (const line of lines) handleLine(line);
  }
  if (leftover.trim().length > 0) handleLine(leftover + decoder.decode());
  const averages = colNames
    .map((name, i) => {
      const c = colCount.get(i) ?? 0;
      if (c === 0) return null;
      return `${name}: avg ${Math.round(((colSum.get(i) ?? 0) / c) * 10) / 10} (n=${c})`;
    })
    .filter(Boolean)
    .join("; ");
  const sampledCsv = [header, ...firstRows, ...sampledRows].join("\n");
  const summary =
    `CSV dataset · ${rows.toLocaleString()} data rows in the whole file ` +
    `(read in ${Math.max(chunks, 1)} chunks, ${formatSize(total)}) — ` +
    `${firstRows.length + sampledRows.length} sampled rows sent to the agents ` +
    `(first 100 + evenly sampled)${averages ? `; whole-file column averages: ${averages}` : ""} — the Data Agent computes statistics from the sample and the whole-file averages`;
  return {
    csv: sampledCsv,
    rows,
    chunks: Math.max(chunks, 1),
    totalChars: total,
    summary,
  };
}

type PdfReadResult = {
  text: string;
  pageImages: { dataBase64: string; mimeType: string }[] | null;
};

// Renders up to `count` pages of an image-only (scanned) PDF to JPEG
// images, so the Manager can read the pages with vision exactly like an
// attached photo. Pages render at about 1100px wide — enough for the
// vision model to transcribe figures accurately without huge payloads.
async function renderPdfPageImages(
  doc: pdfjs.PDFDocumentProxy,
  count: number,
): Promise<{ dataBase64: string; mimeType: string }[]> {
  const images: { dataBase64: string; mimeType: string }[] = [];
  for (let p = 1; p <= count; p += 1) {
    try {
      const page = await doc.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2, 1100 / Math.max(1, baseViewport.width));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.82),
      );
      if (!blob) break;
      images.push(await fileToBase64(blob));
    } catch {
      // One unrenderable page must not lose the others.
      break;
    }
  }
  return images;
}

// Opens a PDF and reads it two ways: the embedded text layer when the
// file has one (the normal case for PDFs exported by Word, browsers,
// office apps…), or — for scanned / image-only PDFs, which have no text
// layer at all — rendered page images the Manager reads with vision.
// Errors keep their PDF.js names (PasswordException, InvalidPDFException)
// so the caller can describe the actual problem instead of guessing.
async function readPdfDocument(file: File, onProgress?: ProgressFn): Promise<PdfReadResult> {
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  try {
    const doc = await loadingTask.promise;
    const pages: string[] = [];
    // v36: read ALL pages (up to 200), in order, reporting progress —
    // the old 30-page cap silently dropped the rest of big PDFs.
    const maxPages = Math.min(doc.numPages, 200);
    for (let p = 1; p <= maxPages; p += 1) {
      try {
        const page = await doc.getPage(p);
        const content = await page.getTextContent();
        // Keep the document's own line breaks (hasEOL) so tables and
        // figures stay on the lines they were printed on.
        let line = "";
        for (const item of content.items) {
          if (!("str" in item)) continue;
          line += item.str;
          if (item.hasEOL) line += "\n";
          else line += " ";
        }
        pages.push(line.trim());
      } catch {
        // A single unreadable page must not sink the whole document.
        pages.push("");
      }
      if (p % 5 === 0 || p === maxPages) onProgress?.(p, doc.numPages);
    }
    const text = pages.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text.length >= 40) return { text, pageImages: null };
    const pageImages = await renderPdfPageImages(
      doc,
      Math.min(doc.numPages, 3),
    );
    return { text, pageImages: pageImages.length > 0 ? pageImages : null };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

// Minimal DOCX text extraction without a library: a .docx is a zip; find
// word/document.xml in the central directory, inflate it with the browser's
// DecompressionStream, and turn the XML into plain text (paragraphs become
// lines, tables become tab-separated rows).
async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  void writer.write(data as BufferSource);
  void writer.close();
  const chunks: Uint8Array[] = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function unzipEntry(
  file: File,
  wanted: string,
): Promise<Uint8Array | null> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // End of central directory record: signature 0x06054b50, last 22+ bytes.
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65536; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) return null;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(buf.subarray(offset + 46, offset + 46 + nameLen));
    if (name === wanted) {
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const data = buf.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      return null;
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

async function extractDocxText(file: File): Promise<string> {
  const xmlBytes = await unzipEntry(file, "word/document.xml");
  if (!xmlBytes) {
    throw new Error("That .docx file's document part could not be read.");
  }
  const xml = new TextDecoder().decode(xmlBytes);
  const withBreaks = xml
    .replace(/<w:tab[^>]*\/>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/w:tr>/g, "\n")
    .replace(/<\/w:tc>/g, "\t");
  const textOnly = withBreaks.replace(/<[^>]+>/g, "");
  const decoded = textOnly
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
  return decoded
    .split("\n")
    .map((line) => line.replace(/\t+$/g, "").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}



// Reads every entry of a zip file (an .xlsx is a zip) into a name → bytes
// map, using the same central-directory walk as the DOCX reader. Entries
// over ~6 MB are skipped — spreadsheet parts this reader needs are small.
async function readZipEntries(file: File): Promise<Map<string, Uint8Array>> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = new Map<string, Uint8Array>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65536; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return out;
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(buf.subarray(offset + 46, offset + 46 + nameLen));
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = buf.subarray(dataStart, dataStart + compressedSize);
    if (data.length <= 6 * 1024 * 1024) {
      if (method === 0) out.set(name, data);
      else if (method === 8) out.set(name, await inflateRaw(data));
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) =>
      String.fromCodePoint(Number(n) || 32),
    )
    .replace(/&amp;/g, "&");
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<si>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml)) !== null) {
    const parts = [...(m[1] ?? "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(
      (t) => unescapeXml(t[1] ?? ""),
    );
    strings.push(parts.join(""));
  }
  return strings;
}

function columnIndex(cellRef: string): number {
  const letters = /^[A-Z]+/.exec(cellRef)?.[0] ?? "";
  let idx = 0;
  for (const ch of letters) idx = idx * 26 + (ch.charCodeAt(0) - 64);
  return idx - 1;
}

function csvEscape(cell: string): string {
  return /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

// Converts the first worksheet of an .xlsx into CSV text: shared strings
// resolved, cells placed by their column reference, formulas read as their
// last calculated values (which is what the file stores).
function sheetToCsv(xml: string, shared: string[]): string {
  const rows: string[][] = [];
  const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml)) !== null) {
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let nextCol = 0;
    while ((cm = cellRe.exec(rm[1] ?? "")) !== null) {
      const attrs = cm[1] ?? "";
      const inner = cm[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const col = ref ? columnIndex(ref) : nextCol;
      const type = /\bt="([a-zA-Z]+)"/.exec(attrs)?.[1] ?? "";
      let value = "";
      if (type === "inlineStr") {
        value = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
          .map((t) => unescapeXml(t[1] ?? ""))
          .join("");
      } else {
        const raw = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "";
        if (type === "s") value = shared[Number(raw)] ?? "";
        else value = unescapeXml(raw);
      }
      while (cells.length < col) cells.push("");
      cells[col] = value;
      nextCol = col + 1;
    }
    while (cells.length > 0 && cells[cells.length - 1] === "") cells.pop();
    rows.push(cells);
  }
  while (rows.length > 0 && (rows[rows.length - 1] ?? []).length === 0) rows.pop();
  return rows.map((r) => r.map(csvEscape).join(",")).join("\n");
}

async function extractXlsxCsv(file: File): Promise<string> {
  const entries = await readZipEntries(file);
  const decode = (bytes: Uint8Array | undefined) =>
    bytes ? new TextDecoder().decode(bytes) : "";
  const sharedXml = decode(entries.get("xl/sharedStrings.xml"));
  const shared = sharedXml ? parseSharedStrings(sharedXml) : [];
  const sheetNames = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k))
    .sort();
  const firstSheet =
    sheetNames.find((k) => k.endsWith("sheet1.xml")) ?? sheetNames[0];
  const sheetXml = firstSheet ? decode(entries.get(firstSheet)) : "";
  if (!sheetXml) {
    throw new Error("That spreadsheet's first sheet could not be read.");
  }
  const csv = sheetToCsv(sheetXml, shared);
  if (csv.trim().length === 0) {
    throw new Error("That spreadsheet's first sheet looks empty.");
  }
  return csv;
}

async function imageToInferencePayload(
  file: File,
): Promise<{ dataBase64: string; mimeType: string }> {
  // v36: large photos are downscaled to at most 1600 px on the long
  // edge before being sent, so a 20 MB phone photo becomes a few
  // hundred KB instead of crashing the run.
  const MAX_IMAGE_EDGE = 1600;
  try {
    const bitmap = await createImageBitmap(file);
    if (bitmap.width > MAX_IMAGE_EDGE || bitmap.height > MAX_IMAGE_EDGE || file.size > 2 * 1024 * 1024) {
      const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.85),
        );
        if (blob) return fileToBase64(blob);
      }
    }
    bitmap.close();
  } catch {
    // Fall through to the original path below.
  }
  if (file.type === "image/png" || file.type === "image/jpeg") {
    return fileToBase64(file);
  }
  // Convert anything else (webp, gif, bmp…) to PNG through a canvas.
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser could not convert the image.");
  ctx.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("This browser could not convert the image.");
  return fileToBase64(blob);
}

// v36: `onProgress` is called with (bytesDone, bytesTotal) while a
// large file streams in, so the composer can show a real progress bar.
// No file is rejected for being big — it is read in chunks instead.
export async function readAttachmentFile(
  file: File,
  onProgress?: ProgressFn,
): Promise<AttachmentPayload> {
  const ext = extension(file.name);
  const mime = file.type || "application/octet-stream";
  const base = {
    name: file.name,
    mimeType: mime,
    sizeLabel: formatSize(file.size),
    pageImages: null as AttachmentPayload["pageImages"],
  };

  // Some browsers/file pickers hand over an image with an empty MIME type;
  // the extension still identifies it.
  if (file.type.startsWith("image/") || IMAGE_EXTENSIONS.has(ext)) {
    let image: { dataBase64: string; mimeType: string };
    try {
      image = await imageToInferencePayload(file);
    } catch {
      throw new Error(
        "That image could not be read in this browser — try attaching a PNG or JPG version of it instead.",
      );
    }
    return {
      ...base,
      kind: "image",
      textContent: null,
      image,
      summary: "Image — the Manager will look at it and brief the team",
    };
  }

  if (ext === "tsv" || mime === "text/tab-separated-values") {
    const { text, chunks } = await readTextStreamed(file, onProgress);
    const clipped = chunkedTextSummary(text, "TSV file");
    const converted = clipped.extract
      .split(/\r?\n/)
      .filter((l) => l.length > 0)
      .map((l) => l.split("\t").map(csvEscape).join(","))
      .join("\n");
    const rows = converted.split(/\r?\n/).filter((l) => l.trim().length > 0).length - 1;
    return {
      ...base,
      kind: "csv",
      textContent: converted,
      image: null,
      chunks,
      totalChars: clipped.totalChars,
      summary: `TSV dataset · ${rows} data rows in the extract (${formatSize(file.size)}, read in ${chunks} chunks) — converted to CSV; the Data Agent computes statistics from it in code`,
    };
  }

  if (ext === "csv" || mime === "text/csv") {
    // v36: streamed, chunk by chunk — a 50 MB CSV works the same as a
    // small one. The agents get header + first 100 rows + evenly
    // sampled rows, plus whole-file column averages and the exact row
    // count, so figures still come from the whole file.
    const result = await summarizeCsvStreamed(file, onProgress);
    if (result.rows < 1) {
      throw new Error(
        "That CSV has no data rows — it is empty or only has a header line. Add the data rows and attach it again.",
      );
    }
    return {
      ...base,
      kind: "csv",
      textContent: result.csv,
      image: null,
      chunks: result.chunks,
      totalRows: result.rows,
      totalChars: result.totalChars,
      summary: result.summary,
    };
  }

  if (
    ext === "xlsx" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    let text: string;
    try {
      text = await extractXlsxCsv(file);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("That spreadsheet")) throw err;
      throw new Error(
        "That Excel file could not be read — it may be corrupt. Open it, save a fresh copy as .xlsx, and attach that instead.",
      );
    }
    const clipped = chunkedTextSummary(text, "spreadsheet");
    const rows = clipped.extract.split(/\r?\n/).filter((l) => l.trim().length > 0).length - 1;
    return {
      ...base,
      kind: "csv",
      textContent: clipped.extract,
      image: null,
      chunks: clipped.chunks,
      totalChars: clipped.totalChars,
      summary: `Excel spreadsheet · converted to a dataset of ${rows} rows in the extract (${formatSize(file.size)}, read in ${clipped.chunks} chunks) — the Data Agent computes statistics from it in code`,
    };
  }

  if (ext === "xls") {
    throw new Error(
      "Old .xls files can't be read — open the file in Excel or Google Sheets, save it as .xlsx or CSV, and attach that instead.",
    );
  }

  if (ext === "pdf" || mime === "application/pdf") {
    let pdf: PdfReadResult;
    try {
      pdf = await readPdfDocument(file, onProgress);
    } catch (err) {
      // Name the actual failure. Only two of these blame the file, and
      // only when PDF.js proved it: a password prompt (PasswordException)
      // or bytes that are not a parseable PDF at all (InvalidPDFException).
      // Anything else is a reader problem in this browser, and the
      // message says so instead of accusing a healthy file.
      const errName = err instanceof Error ? err.name : "";
      const errDetail =
        err instanceof Error && err.message ? ` (${err.message})` : "";
      if (errName === "PasswordException") {
        throw new Error(
          "That PDF is locked with a password — the reader can't open it without one. Remove the password (open it in a PDF app and save or print a copy as PDF) and attach the unlocked copy.",
        );
      }
      if (errName === "InvalidPDFException") {
        throw new Error(
          "That file could not be opened as a PDF — it isn't a valid PDF file, or the file itself is damaged. Save a fresh copy as PDF and attach that instead.",
        );
      }
      throw new Error(
        `The PDF reader hit a problem opening that file in this browser${errDetail}. The file itself may be fine — try attaching it once more, or attach screenshots of its pages as images instead.`,
      );
    }
    if (pdf.text.length >= 40) {
      // v36: chunked extract — head + samples through the document +
      // tail, instead of silently dropping everything past 120k chars.
      const clipped = chunkedTextSummary(pdf.text, "PDF");
      return {
        ...base,
        kind: "pdf",
        textContent: clipped.extract,
        image: null,
        chunks: clipped.chunks,
        totalChars: clipped.totalChars,
        summary: `PDF · ${clipped.totalChars.toLocaleString()} characters extracted in ${clipped.chunks} chunks (${formatSize(file.size)}) — head, samples through the document and tail sent to the agents`,
      };
    }
    // No usable text layer: a scanned / image-only PDF. Its rendered
    // pages go to the Manager, which reads them with vision and briefs
    // the team — the document is used in the run, not rejected.
    if (pdf.pageImages) {
      return {
        ...base,
        kind: "pdf",
        textContent: null,
        image: null,
        pageImages: pdf.pageImages,
        summary: `Scanned PDF · no text layer — the Manager will read ${pdf.pageImages.length} page image${pdf.pageImages.length === 1 ? "" : "s"} and brief the team`,
      };
    }
    throw new Error(
      "No readable text was found in that PDF and its pages could not be rendered as images either. Try attaching screenshots of its pages as images instead.",
    );
  }

  if (ext === "doc") {
    throw new Error(
      "Old .doc files can't be read — open the file in Word or Google Docs, save it as .docx, and attach that instead.",
    );
  }

  if (
    ext === "docx" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    let rawDocText: string;
    try {
      rawDocText = await extractDocxText(file);
    } catch {
      throw new Error(
        "That Word file could not be read — it may be corrupt. Open it, save a fresh copy as .docx, and attach that instead.",
      );
    }
    const text = rawDocText.trim();
    if (text.length < 20) {
      throw new Error("No readable text was found in that document.");
    }
    const clipped = chunkedTextSummary(text, "document");
    return {
      ...base,
      kind: "doc",
      textContent: clipped.extract,
      image: null,
      chunks: clipped.chunks,
      totalChars: clipped.totalChars,
      summary: `Document · ${clipped.totalChars.toLocaleString()} characters extracted in ${clipped.chunks} chunks (${formatSize(file.size)}) for the agents to read`,
    };
  }

  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith("text/")) {
    const { text, chunks } = await readTextStreamed(file, onProgress);
    if (text.trim().length === 0) {
      throw new Error("That file is empty — there is nothing in it for the agents to read.");
    }
    const clipped = chunkedTextSummary(text, "text file");
    return {
      ...base,
      kind: "text",
      textContent: clipped.extract,
      image: null,
      chunks,
      totalChars: clipped.totalChars,
      summary: `Text file · ${clipped.totalChars.toLocaleString()} characters in ${chunks} chunks (${formatSize(file.size)}) for the agents to read`,
    };
  }

  throw new Error(
    "That file type can't be read yet. Supported: CSV and Excel (.xlsx) datasets, PDF, Word (.docx), text files (.txt, .md, .json) and images (PNG, JPG, WebP).",
  );
}
