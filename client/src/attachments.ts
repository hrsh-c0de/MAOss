// Reads an attached file in the browser and turns it into what the server
// actions accept: extracted text for CSV / text / PDF / DOCX files, or a
// base64 PNG/JPEG for images (other image formats are converted to PNG via
// canvas, because the vision model only accepts PNG and JPEG).

import * as pdfjs from "pdfjs-dist";
// PDF.js worker served as a normal Vite asset URL in this standalone build.
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export async function fileToBase64(file: Blob): Promise<{ dataBase64: string; mimeType: string }> {
  const buf = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return { dataBase64: btoa(binary), mimeType: file.type || "application/octet-stream" };
}

export type AttachmentKind = "csv" | "text" | "pdf" | "doc" | "image";

export type AttachmentPayload = {
  name: string;
  kind: AttachmentKind;
  mimeType: string;
  textContent: string | null;
  image: { dataBase64: string; mimeType: string } | null;
  /** Short human summary shown in the composer chip. */
  summary: string;
};

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_TEXT_CHARS = 60000;

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "json",
  "tsv",
  "log",
  "xml",
  "html",
  "htm",
  "yaml",
  "yml",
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

async function extractPdfText(file: File): Promise<string> {
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];
  const maxPages = Math.min(doc.numPages, 30);
  for (let p = 1; p <= maxPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const line = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
    pages.push(line);
  }
  return pages.join("\n");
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

export async function readAttachmentFile(file: File): Promise<AttachmentPayload> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(
      `That file is ${formatSize(file.size)} — the limit is ${formatSize(MAX_FILE_BYTES)}.`,
    );
  }
  const ext = extension(file.name);
  const mime = file.type || "application/octet-stream";
  const base = { name: file.name, mimeType: mime };

  if (file.type.startsWith("image/")) {
    const image = await imageToInferencePayload(file);
    return {
      ...base,
      kind: "image",
      textContent: null,
      image,
      summary: `Image · ${formatSize(file.size)} — the Manager will look at it and brief the team`,
    };
  }

  if (ext === "csv" || mime === "text/csv") {
    const text = await file.text();
    if (text.length > MAX_TEXT_CHARS) {
      throw new Error("That CSV is too large — the dataset limit is 60,000 characters.");
    }
    const rows = text.split(/\r?\n/).filter((l) => l.trim().length > 0).length - 1;
    return {
      ...base,
      kind: "csv",
      textContent: text,
      image: null,
      summary: `CSV dataset · ${rows} data rows — the Data Agent computes statistics from it in code`,
    };
  }

  if (
    ext === "xlsx" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    const text = await extractXlsxCsv(file);
    if (text.length > MAX_TEXT_CHARS) {
      throw new Error(
        "That spreadsheet is too large once converted — the dataset limit is 60,000 characters. Try a smaller sheet.",
      );
    }
    const rows = text.split(/\r?\n/).filter((l) => l.trim().length > 0).length - 1;
    return {
      ...base,
      kind: "csv",
      textContent: text,
      image: null,
      summary: `Excel spreadsheet · converted to a dataset of ${rows} rows — the Data Agent computes statistics from it in code`,
    };
  }

  if (ext === "xls") {
    throw new Error(
      "Old .xls files can't be read — open the file in Excel or Google Sheets, save it as .xlsx or CSV, and attach that instead.",
    );
  }

  if (ext === "pdf" || mime === "application/pdf") {
    const text = (await extractPdfText(file)).trim();
    if (text.length < 40) {
      throw new Error(
        "No readable text was found in that PDF (it may be scanned images). Try a text-based PDF, or attach page screenshots as images instead.",
      );
    }
    const clipped = text.slice(0, MAX_TEXT_CHARS);
    return {
      ...base,
      kind: "pdf",
      textContent: clipped,
      image: null,
      summary: `PDF · text extracted (${clipped.length.toLocaleString()} characters) for the agents to read`,
    };
  }

  if (
    ext === "docx" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    const text = (await extractDocxText(file)).trim();
    if (text.length < 20) {
      throw new Error("No readable text was found in that document.");
    }
    const clipped = text.slice(0, MAX_TEXT_CHARS);
    return {
      ...base,
      kind: "doc",
      textContent: clipped,
      image: null,
      summary: `Document · text extracted (${clipped.length.toLocaleString()} characters) for the agents to read`,
    };
  }

  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith("text/")) {
    const text = await file.text();
    const clipped = text.slice(0, MAX_TEXT_CHARS);
    return {
      ...base,
      kind: "text",
      textContent: clipped,
      image: null,
      summary: `Text file · ${clipped.length.toLocaleString()} characters for the agents to read`,
    };
  }

  throw new Error(
    "That file type can't be read yet. Supported: CSV and Excel (.xlsx) datasets, PDF, Word (.docx), text files (.txt, .md, .json) and images (PNG, JPG, WebP).",
  );
}
