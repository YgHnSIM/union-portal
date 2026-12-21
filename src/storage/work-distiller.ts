/**
 * Read-only Work raw file source & multi-format extractor:
 * - .md / .txt (UTF-8 / UTF-16 BOM / EUC-KR fallback)
 * - .html (parse5 clean text extraction)
 * - .pdf (pdfjs-dist legacy build behind NodeNext-safe typed wrapper + Korean Y/X reflow + <!-- page: N -->)
 * - .hwp (pure-JS OLE2 PrvText UTF-16LE preview extraction with safe stub fallback)
 * - .gdoc / .gsheet / .gslides / images -> metadata stub
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as parse5 from 'parse5';
import type { RawFileDescriptor } from '../domain/decision-ontology.js';
import type { ExtractedRawContent, WorkRawSource } from './decision-repositories.js';

interface PdfTextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

interface PdfPageLike {
  getViewport(params: { scale: number }): { height: number; width: number };
  getTextContent(): Promise<{ items: PdfTextItem[] }>;
}

interface PdfDocumentLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPageLike>;
  destroy(): Promise<void>;
}

interface PdfJsModuleLike {
  getDocument(params: Record<string, unknown>): { promise: Promise<PdfDocumentLike> };
}

let cachedPdfJs: {
  mod: PdfJsModuleLike;
  cMapUrl: string;
  standardFontDataUrl: string;
} | null = null;

async function loadPdfJs(): Promise<NonNullable<typeof cachedPdfJs>> {
  if (cachedPdfJs) return cachedPdfJs;
  const specifier = 'pdfjs-dist/legacy/build/pdf.mjs';
  const mod = (await import(specifier)) as unknown as PdfJsModuleLike;
  const pkgRoot = path.resolve(process.cwd(), 'node_modules', 'pdfjs-dist');
  cachedPdfJs = {
    mod,
    cMapUrl: pathToFileURL(path.join(pkgRoot, 'cmaps') + path.sep).href,
    standardFontDataUrl: pathToFileURL(path.join(pkgRoot, 'standard_fonts') + path.sep).href,
  };
  return cachedPdfJs;
}

function decodeTextWithFallback(buf: Uint8Array): string {
  if (buf.length === 0) return '';
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3));
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('euc-kr').decode(buf);
    } catch {
      return new TextDecoder('utf-8').decode(buf);
    }
  }
}

function extractTextFromHtml(html: string): string {
  const doc = parse5.parse(html);
  const parts: string[] = [];
  const skipTags = new Set(['script', 'style', 'noscript', 'svg']);
  const blockTags = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr', 'br', 'section', 'article']);

  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as { nodeName?: string; tagName?: string; value?: string; childNodes?: unknown[] };
    const tag = (n.tagName ?? '').toLowerCase();
    if (skipTags.has(tag)) return;
    if (n.nodeName === '#text' && typeof n.value === 'string') {
      const cleaned = n.value.replace(/\s+/g, ' ');
      if (cleaned.trim()) parts.push(cleaned);
      return;
    }
    if (blockTags.has(tag) && parts.length > 0 && parts[parts.length - 1] !== '\n') {
      parts.push('\n');
    }
    if (Array.isArray(n.childNodes)) {
      for (const ch of n.childNodes) walk(ch);
    }
    if (blockTags.has(tag) && parts.length > 0 && parts[parts.length - 1] !== '\n') {
      parts.push('\n');
    }
  };
  walk(doc);

  return parts
    .join('')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

function reflowPdfPageItems(items: PdfTextItem[], pageHeight = 842): string[] {
  const tokens = items
    .filter((it) => it && typeof it.str === 'string' && it.str.length > 0 && Array.isArray(it.transform))
    .map((it) => ({
      str: it.str!,
      x: Number(it.transform![4]) || 0,
      y: Number(it.transform![5]) || 0,
      w: Number(it.width) || 0,
      fontSize: Math.max(
        6,
        Math.abs(Number(it.height) || Number(it.transform![0]) || Number(it.transform![3]) || 10),
      ),
    }))
    .filter((it) => it.str.trim().length > 0 || it.w > 0);

  if (tokens.length === 0) return [];

  tokens.sort((a, b) => {
    const tol = Math.max(2.5, Math.min(a.fontSize, b.fontSize) * 0.45);
    if (Math.abs(a.y - b.y) > tol) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: Array<{ y: number; items: typeof tokens; avgFont: number }> = [];
  for (const tok of tokens) {
    const last = rows[rows.length - 1];
    const tol = last ? Math.max(2.5, Math.min(last.avgFont, tok.fontSize) * 0.45) : 3;
    if (last && Math.abs(last.y - tok.y) <= tol) {
      last.items.push(tok);
      last.avgFont = (last.avgFont * (last.items.length - 1) + tok.fontSize) / last.items.length;
    } else {
      rows.push({ y: tok.y, items: [tok], avgFont: tok.fontSize });
    }
  }

  const lines: string[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd: number | null = null;
    for (const it of row.items) {
      if (prevEnd !== null) {
        const gap = it.x - prevEnd;
        if (gap > it.fontSize * 0.25 && !line.endsWith(' ') && !it.str.startsWith(' ')) {
          line += ' ';
        }
      }
      line += it.str;
      prevEnd = it.x + it.w;
    }
    const cleaned = line.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const yRatio = pageHeight > 0 ? Math.max(0, Math.min(1, row.y / pageHeight)) : 0.5;
    if (/^(?:-\s*\d+\s*-|\d+\s*\/\s*\d+)$/.test(cleaned)) continue;
    if (yRatio < 0.06 && /^(?:페이지\s*\d+|\d+)$/.test(cleaned)) continue;
    lines.push(cleaned);
  }
  return lines;
}

async function extractPdfTextWithPages(buf: Buffer): Promise<{
  text: string;
  pages: number;
  hasTextLayer: boolean;
}> {
  const { mod, cMapUrl, standardFontDataUrl } = await loadPdfJs();
  const data = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  const task = mod.getDocument({
    data,
    cMapUrl,
    cMapPacked: true,
    standardFontDataUrl,
    disableWorker: true,
    verbosity: 0,
    useSystemFonts: false,
  });
  const pdfDoc = await task.promise;
  try {
    const pages = pdfDoc.numPages;
    const sections: string[] = [];
    let nonWsTotal = 0;

    for (let p = 1; p <= pages; p += 1) {
      const page = await pdfDoc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const lines = reflowPdfPageItems(tc.items, vp.height);
      const pageText = lines.join('\n').trim();
      nonWsTotal += pageText.replace(/\s+/g, '').length;
      if (pageText) {
        sections.push(`<!-- page: ${p} -->\n\n${pageText}`);
      }
    }

    return {
      text: sections.join('\n\n'),
      pages,
      hasTextLayer: nonWsTotal >= 30,
    };
  } finally {
    await pdfDoc.destroy();
  }
}

/**
 * Lightweight pure-JS OLE2 HWP 5.0 `PrvText` preview stream extractor.
 * Safely returns null when the file is not OLE2 or lacks a PrvText stream.
 */
function extractHwpPrvText(buf: Buffer): string | null {
  const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (buf.length < 512) return null;
  for (let i = 0; i < 8; i += 1) {
    if (buf[i] !== OLE2[i]) return null;
  }

  try {
    const sectorShift = buf.readUInt16LE(30);
    const sectorSize = 1 << sectorShift;
    const dirFirstSector = buf.readUInt32LE(48);
    const miniStreamCutoff = buf.readUInt32LE(56);
    const miniFatFirstSector = buf.readUInt32LE(60);
    const miniFatCount = buf.readUInt32LE(64);
    const fatCount = buf.readUInt32LE(44);

    const ENDOFCHAIN = 0xfffffffe;
    const FREESECT = 0xffffffff;

    const sectorOffset = (sec: number): number => 512 + sec * sectorSize;
    const fat: number[] = [];
    for (let i = 0; i < Math.min(fatCount, 109); i += 1) {
      const fatSec = buf.readUInt32LE(76 + i * 4);
      if (fatSec === FREESECT || fatSec === ENDOFCHAIN) break;
      const off = sectorOffset(fatSec);
      if (off + sectorSize > buf.length) break;
      for (let j = 0; j < sectorSize; j += 4) {
        fat.push(buf.readUInt32LE(off + j));
      }
    }

    const readChain = (startSec: number, maxBytes = 4 * 1024 * 1024): Buffer => {
      const chunks: Buffer[] = [];
      let total = 0;
      let cur = startSec;
      const seen = new Set<number>();
      while (cur !== ENDOFCHAIN && cur !== FREESECT && !seen.has(cur) && total < maxBytes) {
        seen.add(cur);
        const off = sectorOffset(cur);
        if (off < 512 || off + sectorSize > buf.length) break;
        const slice = buf.subarray(off, off + sectorSize);
        chunks.push(slice);
        total += slice.length;
        cur = fat[cur] ?? ENDOFCHAIN;
      }
      return Buffer.concat(chunks);
    };

    const dirBuf = readChain(dirFirstSector);
    const entryCount = Math.floor(dirBuf.length / 128);
    let rootEntryStart = ENDOFCHAIN;
    let prvEntry: { start: number; size: number } | null = null;

    for (let i = 0; i < entryCount; i += 1) {
      const base = i * 128;
      const nameLen = dirBuf.readUInt16LE(base + 64);
      if (nameLen < 2 || nameLen > 64) continue;
      const name = dirBuf.subarray(base, base + nameLen - 2).toString('utf16le');
      const objType = dirBuf[base + 66];
      const startSec = dirBuf.readUInt32LE(base + 116);
      const size = dirBuf.readUInt32LE(base + 120);
      if (objType === 5) {
        rootEntryStart = startSec;
      } else if (name === 'PrvText' && size > 0) {
        prvEntry = { start: startSec, size };
      }
    }

    if (!prvEntry) return null;

    let rawStream: Buffer;
    if (prvEntry.size < miniStreamCutoff && rootEntryStart !== ENDOFCHAIN && miniFatCount > 0) {
      const miniStream = readChain(rootEntryStart);
      const miniFatBuf = readChain(miniFatFirstSector, miniFatCount * sectorSize);
      const miniFat: number[] = [];
      for (let j = 0; j + 4 <= miniFatBuf.length; j += 4) {
        miniFat.push(miniFatBuf.readUInt32LE(j));
      }
      const miniChunks: Buffer[] = [];
      let cur = prvEntry.start;
      const seen = new Set<number>();
      while (cur !== ENDOFCHAIN && cur !== FREESECT && !seen.has(cur)) {
        seen.add(cur);
        const off = cur * 64;
        if (off + 64 > miniStream.length) break;
        miniChunks.push(miniStream.subarray(off, off + 64));
        cur = miniFat[cur] ?? ENDOFCHAIN;
      }
      rawStream = Buffer.concat(miniChunks).subarray(0, prvEntry.size);
    } else {
      rawStream = readChain(prvEntry.start, prvEntry.size + sectorSize).subarray(0, prvEntry.size);
    }

    const decoded = rawStream.toString('utf16le').replace(/\0/g, '').trim();
    return decoded.length >= 15 ? decoded : null;
  } catch {
    return null;
  }
}

export class LocalWorkRawSource implements WorkRawSource {
  public readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  async listFiles(): Promise<RawFileDescriptor[]> {
    const out: RawFileDescriptor[] = [];

    const walk = async (curDir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(curDir, { withFileTypes: true });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new Error(`원본 Work 폴더를 찾을 수 없습니다: ${this.rootDir}`);
        }
        throw err;
      }
      for (const entry of entries) {
        const abs = path.join(curDir, entry.name);
        if (entry.isDirectory()) {
          await walk(abs);
        } else if (entry.isFile()) {
          const stat = await fs.stat(abs);
          const buf = await fs.readFile(abs);
          const sha256 = createHash('sha256').update(buf).digest('hex');
          const relPath = path.relative(this.rootDir, abs).replace(/\\/g, '/');
          const ext = path.extname(entry.name).toLowerCase();
          out.push({
            relPath,
            ext,
            sha256,
            sizeBytes: stat.size,
            mtimeIso: stat.mtime.toISOString(),
          });
        }
      }
    };

    await walk(this.rootDir);
    return out.sort((a, b) => a.relPath.localeCompare(b.relPath, 'ko'));
  }

  async extractContent(file: RawFileDescriptor): Promise<ExtractedRawContent> {
    const absPath = path.join(this.rootDir, ...file.relPath.split('/'));
    const ext = file.ext.toLowerCase();

    if (ext === '.gdoc' || ext === '.gsheet' || ext === '.gslides' || ext === '.gform') {
      return {
        text: `> Google Drive 바로가기 파일(\`${file.relPath}\`)입니다. 로컬에서 본문을 직접 읽을 수 없으므로 필요한 경우 PDF/MD로 내보내거나 아래에 수동 요약을 작성해 주세요.\n`,
        extractMethod: 'google_shortcut',
        needsReview: true,
        reason: 'Google Drive shortcut file',
      };
    }

    if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.zip', '.py'].includes(ext)) {
      return {
        text: `> 시각·이미지 또는 보조 자산 파일(\`${file.relPath}\`, ${Math.round(file.sizeBytes / 1024)} KB)입니다. 필요한 핵심 문구·수치는 아래에 수동 요약으로 보강할 수 있습니다.\n`,
        extractMethod: 'stub_needs_summary',
        needsReview: true,
        reason: `Non-text asset (${ext})`,
      };
    }

    const buf = await fs.readFile(absPath);

    if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
      const text = decodeTextWithFallback(buf).replace(/^\uFEFF/, '').trim();
      return {
        text,
        extractMethod: 'standalone_md',
        needsReview: text.length < 15,
        ...(text.length < 15 ? { reason: 'Very short text file' } : {}),
      };
    }

    if (ext === '.html' || ext === '.htm') {
      const text = extractTextFromHtml(decodeTextWithFallback(buf));
      return {
        text,
        extractMethod: 'html_text',
        needsReview: text.length < 20,
      };
    }

    if (ext === '.pdf') {
      try {
        const res = await extractPdfTextWithPages(buf);
        if (res.hasTextLayer) {
          return {
            text: res.text,
            extractMethod: 'pdfjs_reflow',
            pages: res.pages,
            needsReview: false,
          };
        }
        return {
          text: `> 스캔 이미지 기반 PDF(\`${file.relPath}\`, 총 ${res.pages}면)로 텍스트 레이어가 감지되지 않았습니다. OCR 또는 수동 요약을 작성한 뒤 frontmatter의 \`reviewStatus: curated\`로 전환해 주세요.\n`,
          extractMethod: 'stub_needs_summary',
          pages: res.pages,
          needsReview: true,
          reason: `Scanned PDF without text layer (${res.pages} pages)`,
        };
      } catch (err) {
        return {
          text: `> PDF 텍스트 추출 중 오류가 발생했습니다(\`${file.relPath}\`): ${err instanceof Error ? err.message : String(err)}\n`,
          extractMethod: 'stub_needs_summary',
          needsReview: true,
          reason: 'PDF parse error',
        };
      }
    }

    if (ext === '.hwp') {
      const preview = extractHwpPrvText(buf);
      if (preview) {
        return {
          text: `> *(HWP 5.0 미리보기 텍스트 자동 추출 — 원문 전체 대조 권장)*\n\n${preview}`,
          extractMethod: 'hwp_prvtext',
          needsReview: true,
          reason: 'HWP preview text only (verify full document)',
        };
      }
      return {
        text: `> HWP 원본 파일(\`${file.relPath}\`, ${Math.round(file.sizeBytes / 1024)} KB)입니다. 미리보기 스트림을 찾지 못했으므로 PDF 변환 또는 수동 요약을 권장합니다.\n`,
        extractMethod: 'stub_needs_summary',
        needsReview: true,
        reason: 'HWP without readable PrvText',
      };
    }

    return {
      text: `> 미지원 확장자(\`${ext}\`) 파일(\`${file.relPath}\`) 메타데이터 스텁입니다.\n`,
      extractMethod: 'stub_needs_summary',
      needsReview: true,
      reason: `Unsupported extension: ${ext}`,
    };
  }
}
