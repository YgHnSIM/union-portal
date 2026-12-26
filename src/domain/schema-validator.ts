/**
 * Pure JSON Schema Draft 2020-12 compiler with in-process caching.
 * Zero filesystem/DB I/O (ADR-0001 / AGENTS.md).
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export interface JsonSchemaValidator<T> {
  (data: unknown): data is T;
  errors?: Array<{ instancePath?: string; message?: string }> | null;
}

interface AjvInstance {
  addSchema(schema: object, key?: string): void;
  compile<T>(schema: object): JsonSchemaValidator<T>;
}

type AjvCtor = new (opts: Record<string, unknown>) => AjvInstance;
type AddFormatsFn = (ajv: AjvInstance) => void;

let cachedAjvCtor: AjvCtor | undefined;
let cachedAddFormats: AddFormatsFn | undefined;

function createAjv2020(): AjvInstance {
  if (!cachedAjvCtor || !cachedAddFormats) {
    cachedAjvCtor = require('ajv/dist/2020') as AjvCtor;
    cachedAddFormats = require('ajv-formats') as AddFormatsFn;
  }
  const ajv = new cachedAjvCtor({
    allErrors: true,
    strict: true,
    allowUnionTypes: true,
  });
  cachedAddFormats(ajv);
  return ajv;
}

const standaloneCache = new Map<string, JsonSchemaValidator<unknown>>();
const bundleCache = new Map<string, Record<string, JsonSchemaValidator<unknown>>>();

export function compileJsonSchema<T>(
  schema: Record<string, unknown>,
): JsonSchemaValidator<T> {
  const cacheKey = JSON.stringify(schema);
  const hit = standaloneCache.get(cacheKey);
  if (hit) {
    return hit as JsonSchemaValidator<T>;
  }
  const ajv = createAjv2020();
  const compiled = ajv.compile<T>(schema);
  standaloneCache.set(cacheKey, compiled as JsonSchemaValidator<unknown>);
  return compiled;
}

export function compileJsonSchemaBundle<
  TSchemas extends Record<string, Record<string, unknown>>,
>(
  schemas: TSchemas,
  sharedRefSchemas: ReadonlyArray<Record<string, unknown>> = [],
): { [K in keyof TSchemas]: JsonSchemaValidator<unknown> } {
  const cacheKey = JSON.stringify({ schemas, sharedRefSchemas });
  const hit = bundleCache.get(cacheKey);
  if (hit) {
    return hit as { [K in keyof TSchemas]: JsonSchemaValidator<unknown> };
  }

  const ajv = createAjv2020();
  for (const refSchema of sharedRefSchemas) {
    const id = typeof refSchema.$id === 'string' ? refSchema.$id : undefined;
    ajv.addSchema(refSchema, id);
  }

  const compiled: Record<string, JsonSchemaValidator<unknown>> = {};
  for (const [key, schema] of Object.entries(schemas)) {
    compiled[key] = ajv.compile(schema);
  }
  bundleCache.set(cacheKey, compiled);
  return compiled as { [K in keyof TSchemas]: JsonSchemaValidator<unknown> };
}
