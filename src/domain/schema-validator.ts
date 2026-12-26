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
  getSchema(keyRef: string): JsonSchemaValidator<unknown> | undefined;
  compile<T>(schema: object): JsonSchemaValidator<T>;
}

type AjvCtor = new (opts: Record<string, unknown>) => AjvInstance;
type AddFormatsFn = (ajv: AjvInstance) => void;

let sharedAjv: AjvInstance | undefined;

function getSharedAjv2020(): AjvInstance {
  if (!sharedAjv) {
    const Ajv2020 = require('ajv/dist/2020') as AjvCtor;
    const addFormats = require('ajv-formats') as AddFormatsFn;
    sharedAjv = new Ajv2020({
      allErrors: true,
      strict: true,
      allowUnionTypes: true,
    });
    addFormats(sharedAjv);
  }
  return sharedAjv;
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
  const ajv = getSharedAjv2020();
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

  const ajv = getSharedAjv2020();
  for (const refSchema of sharedRefSchemas) {
    const id = typeof refSchema.$id === 'string' ? refSchema.$id : undefined;
    if (id && ajv.getSchema(id)) continue;
    ajv.addSchema(refSchema, id);
  }

  const compiled: Record<string, JsonSchemaValidator<unknown>> = {};
  for (const [key, schema] of Object.entries(schemas)) {
    const id = typeof schema.$id === 'string' ? schema.$id : undefined;
    compiled[key] = (id ? ajv.getSchema(id) : undefined) ?? ajv.compile(schema);
  }
  bundleCache.set(cacheKey, compiled);
  return compiled as { [K in keyof TSchemas]: JsonSchemaValidator<unknown> };
}
