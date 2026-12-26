import fs from 'node:fs';
import path from 'node:path';
import type { DocumentRecordV3 } from '../domain/types.js';
import type { PortalCoaConfig } from '../storage/content-source.js';

export type CoaConfigJson = PortalCoaConfig;

export function readJsonFile<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')) as T;
}

const activeWriters = new Map<string, SiteWriter>();

export function writeOutBuffer(outDir: string, relPosix: string, buf: Buffer): void {
  const absOut = path.resolve(outDir);
  const writer = activeWriters.get(absOut);
  if (writer) {
    writer.writeBuffer(relPosix, buf);
    return;
  }
  const normalized = relPosix.replace(/\\/g, '/').replace(/^\/+/, '');
  const fullPath = path.join(absOut, ...normalized.split('/'));
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buf);
}

export function writeOutFile(outDir: string, relPosix: string, content: string): void {
  const absOut = path.resolve(outDir);
  const writer = activeWriters.get(absOut);
  if (writer) {
    writer.writeText(relPosix, content);
    return;
  }
  const fullPath = path.join(absOut, ...relPosix.split('/'));
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
}

export interface SiteWriter {
  writeText(relPosix: string, content: string): void;
  writeBuffer(relPosix: string, buf: Buffer): void;
  markEmitted(relPosix: string): void;
  pruneStale(): number;
}

export function withSiteWriter<T>(outDir: string, fn: (writer: SiteWriter) => T): T {
  const absOut = path.resolve(outDir);
  const writer = createSiteWriter(absOut);
  activeWriters.set(absOut, writer);
  try {
    const result = fn(writer);
    writer.pruneStale();
    return result;
  } finally {
    activeWriters.delete(absOut);
  }
}

export function createSiteWriter(outDir: string): SiteWriter {
  const absOut = path.resolve(outDir);
  const createdDirs = new Set<string>();
  const emitted = new Set<string>();

  const ensureDir = (dir: string): void => {
    if (createdDirs.has(dir)) return;
    fs.mkdirSync(dir, { recursive: true });
    createdDirs.add(dir);
  };

  ensureDir(absOut);

  const writeBuffer = (relPosix: string, buf: Buffer): void => {
    const normalized = relPosix.replace(/\\/g, '/').replace(/^\/+/, '');
    emitted.add(normalized);
    const fullPath = path.join(absOut, ...normalized.split('/'));
    ensureDir(path.dirname(fullPath));
    try {
      const existing = fs.readFileSync(fullPath);
      if (existing.equals(buf)) return;
    } catch {
      // file does not exist yet
    }
    fs.writeFileSync(fullPath, buf);
  };

  const writeText = (relPosix: string, content: string): void => {
    writeBuffer(relPosix, Buffer.from(content, 'utf8'));
  };

  const markEmitted = (relPosix: string): void => {
    emitted.add(relPosix.replace(/\\/g, '/').replace(/^\/+/, ''));
  };

  const pruneStale = (): number => {
    let removed = 0;
    const walk = (dir: string, relPrefix: string): boolean => {
      let hasKeptChild = false;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          const kept = walk(full, rel);
          if (kept) {
            hasKeptChild = true;
          } else {
            fs.rmdirSync(full);
          }
        } else if (entry.isFile()) {
          if (emitted.has(rel)) {
            hasKeptChild = true;
          } else {
            fs.unlinkSync(full);
            removed += 1;
          }
        }
      }
      return hasKeptChild;
    };
    if (fs.existsSync(absOut)) {
      walk(absOut, '');
    }
    return removed;
  };

  return { writeText, writeBuffer, markEmitted, pruneStale };
}

export function yearTone(year: number): 'odd' | 'even' {
  return year % 2 === 1 ? 'odd' : 'even';
}

export function primaryDateOf(doc: DocumentRecordV3): string {
  return doc.dates.eventOn ?? doc.dates.publishedOn ?? '';
}

export function sortDocumentsDesc(docs: DocumentRecordV3[]): DocumentRecordV3[] {
  return [...docs].sort((a, b) => {
    const da = primaryDateOf(a);
    const db = primaryDateOf(b);
    if (db !== da) return db.localeCompare(da);
    return (a.displayOrder ?? 999) - (b.displayOrder ?? 999) || a.id.localeCompare(b.id);
  });
}

export function cardTitleOf(doc: DocumentRecordV3): string {
  if (doc.category === 'statement') {
    const lines = doc.presentation?.print?.titleLines;
    if (lines && lines.length > 0) {
      const mainLines = lines.filter((line) => !/^—.*—$/.test(line.trim()));
      if (mainLines.length > 0) {
        return mainLines.join(' ');
      }
    }
    return doc.title.replace(/\s*—[^—]+—\s*$/, '').trim() || doc.title;
  }
  return doc.title;
}
