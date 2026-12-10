import { parseDocument } from 'yaml';

const methods = ['get','put','post','delete','options','head','patch','trace'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function readSpec(text) {
  if (text.length > 3_000_000) throw new Error('Specification exceeds the 3 MB limit.');
  const parsed = parseDocument(text, { uniqueKeys: true, prettyErrors: false });
  if (parsed.errors.length) throw new Error('Invalid JSON or YAML. Check syntax and duplicate mapping keys.');
  const spec = parsed.toJS({ maxAliasCount: 20 });
  if (!isObject(spec) || !/^3\.[01]\.\d+(?:[-+].*)?$/.test(spec.openapi ?? '') || !isObject(spec.paths)) {
    throw new Error('Expected OpenAPI 3.0 or 3.1 with an object at paths.');
  }
  let visited = 0;
  function check(value, depth, parents) {
    if (++visited > 100000 || depth > 60) throw new Error('Specification exceeds the analysis complexity limit.');
    if (!value || typeof value !== 'object') return;
    if (parents.has(value)) throw new Error('Cyclic YAML aliases are unsupported.');
    parents.add(value);
    for (const child of Object.values(value)) check(child, depth + 1, parents);
    parents.delete(value);
  }
  check(spec, 0, new Set());
  return spec;
}

function pointer(root, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) throw new Error('External or unsupported reference');
  const parts = decodeURIComponent(ref.slice(2)).split('/').map(part => part.replaceAll('~1','/').replaceAll('~0','~'));
  let value = root;
  for (const part of parts) {
    if (!value || !Object.hasOwn(value, part)) throw new Error('Missing reference');
    value = value[part];
  }
  return value;
}

function resolve(value, document) {
  const seen = new Set();
  while (isObject(value) && Object.hasOwn(value, '$ref')) {
    if (seen.has(value.$ref)) throw new Error('Circular reference chain');
    if (Object.keys(value).some(key => !['$ref','summary','description'].includes(key))) throw new Error('Reference has unsupported siblings');
    seen.add(value.$ref);
    value = pointer(document, value.$ref);
  }
  return value;
}

function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (isObject(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

export function diffSpecs(before, after) {
  const findings = [];
  const keys = new Set();
  let limited = false;
  let visited = 0;
  function add(severity, rule, where, detail) {
    const key = JSON.stringify([rule, where, detail]);
    if (keys.has(key)) return;
    if (findings.length >= 1000) { limited = true; return; }
    keys.add(key);
    findings.push({ severity, rule, where, detail });
  }

  function schemas(a, b, side, where, pairs = [], depth = 0) {
    if (++visited > 25000 || depth > 30) {
      limited = true;
      add('review', 'analysis-limit', where, 'Schema traversal exceeded its comparison budget.');
      return;
    }
    try { a = resolve(a, before); b = resolve(b, after); } catch (error) {
      add('review', 'unresolved-schema', where, error.message + '. Check this schema manually.');
      return;
    }
    if (a === undefined && b === undefined) return;
    if (!isObject(a) || !isObject(b)) {
      if (a !== b) add('review', 'schema-shape', where, 'Schema presence or boolean schema changed.');
      return;
    }
    if (pairs.some(([old, next]) => old === a && next === b)) return;
    const stack = [...pairs, [a, b]];
    const types = schema => new Set([...(Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []),
      ...(schema.nullable ? ['null'] : [])]);
    const aa = types(a), bb = types(b);
    if (aa.size && bb.size) {
      const from = side === 'request' ? aa : bb;
      const to = side === 'request' ? bb : aa;
      if ([...from].some(type => !to.has(type) && !(type === 'integer' && to.has('number')))) {
        add('breaking', 'schema-type', where, `Allowed ${side} types changed (${[...aa].join(', ')} → ${[...bb].join(', ')}).`);
      }
    } else if (aa.size !== bb.size) {
      add('review', 'schema-type-scope', where, 'An explicit type was added or removed.');
    }
    const enumValues = schema => Object.hasOwn(schema, 'const') ? [schema.const] : schema.enum;
    const valuesA = enumValues(a), valuesB = enumValues(b);
    if (Array.isArray(valuesA) && Array.isArray(valuesB)) {
      const from = side === 'request' ? valuesA : valuesB;
      const to = new Set((side === 'request' ? valuesB : valuesA).map(stable));
      if (from.some(value => !to.has(stable(value)))) add('breaking', 'schema-enum', where,
        side === 'request' ? 'A previously accepted enum value is no longer allowed.' : 'The server may return a new enum value.');
    } else if (side === 'request' ? !valuesA && valuesB : valuesA && !valuesB) {
      add('breaking', 'schema-enum', where, side === 'request' ? 'Request now restricts previously unrestricted values.' : 'Response no longer limits values to the old enum.');
    }
    const requiredA = new Set(Array.isArray(a.required) ? a.required : []);
    const requiredB = new Set(Array.isArray(b.required) ? b.required : []);
    for (const property of side === 'request' ? requiredB : requiredA) {
      const wasRequired = (side === 'request' ? requiredA : requiredB).has(property);
      const definition = side === 'request' ? b.properties?.[property] : a.properties?.[property];
      if (!wasRequired && !(side === 'request' ? definition?.readOnly : definition?.writeOnly)) {
        add('breaking', 'required-property', `${where}.${property}`, side === 'request'
          ? 'Request clients must now provide this field.' : 'Response clients are no longer guaranteed this field.');
      }
    }

    const oldProperties = isObject(a.properties) ? a.properties : {};
    const newProperties = isObject(b.properties) ? b.properties : {};
    for (const property of Object.keys(oldProperties)) {
      const from = oldProperties[property];
      const to = newProperties[property];
      if (side === 'request' ? (from?.readOnly || to?.readOnly) : (from?.writeOnly || to?.writeOnly)) continue;
      const location = `${where}.${property}`;
      if (!Object.hasOwn(newProperties, property)) add(side === 'response' ? 'breaking' : 'review', 'property-removed', location,
        `A documented ${side} property was removed.`);
      else schemas(from, to, side, location, stack, depth + 1);
    }
    if (a.items !== undefined || b.items !== undefined) schemas(a.items, b.items, side, where + '[]', stack, depth + 1);

    for (const keyword of ['minimum','maximum','exclusiveMinimum','exclusiveMaximum','minLength','maxLength','minItems','maxItems','minProperties','maxProperties','multipleOf','pattern','format','additionalProperties','unevaluatedProperties','allOf','anyOf','oneOf','not','discriminator','additionalItems','prefixItems','uniqueItems','contains','propertyNames','patternProperties','dependentRequired']) {
      if (stable(a[keyword]) !== stable(b[keyword])) add('review', 'schema-constraint', where, `Constraint ${keyword} changed; review its effect on clients.`);
    }
  }

  function content(a = {}, b = {}, side, where) {
    for (const [media, item] of Object.entries(a)) {
      const location = `${where} · ${media}`;
      if (!Object.hasOwn(b, media)) add('breaking', 'media-removed', location, `A documented ${side} content type was removed.`);
      else schemas(item?.schema, b[media]?.schema, side, location);
    }
  }
  function params(path, operation, document, where) {
    const map = new Map();
    for (const item of [...(Array.isArray(path.parameters) ? path.parameters : []),
      ...(Array.isArray(operation.parameters) ? operation.parameters : [])]) {
      try {
        const value = resolve(item, document);
        if (!isObject(value) || typeof value.in !== 'string' || typeof value.name !== 'string') throw new Error('Invalid parameter');
        const name = value.in === 'header' ? value.name.toLowerCase() : value.name;
        map.set(value.in + ':' + name, value);
      } catch (error) { add('review', 'parameter-unresolved', where, error.message + '.'); }
    }
    return map;
  }

  function operation(oldPath, newPath, a, b, where) {
    const oldParams = params(oldPath, a, before, where);
    const newParams = params(newPath, b, after, where);
    for (const [key, item] of newParams) {
      const old = oldParams.get(key);
      const location = where + ' · ' + key;
      if (item.required && !old?.required) add('breaking', 'parameter-required', location, 'This request parameter is now required.');
      if (old) {
        schemas(old.schema, item.schema, 'request', location);
        content(old.content, item.content, 'request', location);
        if (['style','explode','allowReserved'].some(field => old[field] !== item[field])) add('review', 'parameter-encoding', location, 'Parameter wire encoding changed.');
      }
    }
    for (const key of oldParams.keys()) {
      if (!newParams.has(key)) add('review', 'parameter-removed', where + ' · ' + key, 'A documented request parameter was removed.');
    }
    try {
      const x = resolve(a.requestBody, before);
      const y = resolve(b.requestBody, after);
      if (y?.required && !x?.required) add('breaking', 'body-required', where, 'A request body is now required.');
      if (x && !y) add('breaking', 'body-removed', where, 'The supported request body was removed.');
      if (x && y) content(x.content, y.content, 'request', where + ' · request');
    } catch (error) { add('review', 'body-unresolved', where, error.message + '.'); }

    for (const [status, item] of Object.entries(a.responses ?? {})) {
      const location = where + ' · response ' + status;
      if (!Object.hasOwn(b.responses ?? {}, status)) {
        add(/^2/.test(status) ? 'breaking' : 'review', 'response-removed', location, 'A documented response status was removed.');
        continue;
      }
      try {
        const x = resolve(item, before);
        const y = resolve(b.responses[status], after);
        content(x?.content, y?.content, 'response', location);
        const headers = new Set(Object.keys(y?.headers ?? {}).map(name => name.toLowerCase()));
        for (const name of Object.keys(x?.headers ?? {})) if (!headers.has(name.toLowerCase())) {
          add('review', 'response-header-removed', location + ' · ' + name, 'A documented response header was removed.');
        }
      } catch (error) { add('review', 'response-unresolved', location, error.message + '.'); }
    }
    const security = (value, fallback) => [...(Array.isArray(value ?? fallback) ? value ?? fallback : [])].map(stable).sort().join('|');
    if (security(a.security, before.security) !== security(b.security, after.security)) {
      add('review', 'authorization', where, 'Declared authorization requirements changed.');
    }
  }

  let compared = 0, added = 0;
  for (const path of new Set([...Object.keys(before.paths), ...Object.keys(after.paths)])) {
    let oldPath, newPath;
    try {
      oldPath = resolve(before.paths[path], before);
      newPath = resolve(after.paths[path], after);
    } catch (error) { add('review', 'path-unresolved', path, error.message + '.'); continue; }
    for (const method of methods) {
      const a = oldPath?.[method];
      const b = newPath?.[method];
      const where = method.toUpperCase() + ' ' + path;
      if (a && !b) add('breaking', 'operation-removed', where, 'Clients can no longer rely on this operation.');
      else if (!a && b) added++;
      else if (a && b) { compared++; operation(oldPath, newPath, a, b, where); }
    }
  }
  if (stable(before.servers) !== stable(after.servers)) add('review', 'servers-changed', 'servers', 'Declared API server URLs or variables changed.');
  const breaking = findings.filter(item => item.severity === 'breaking').length;
  return { version: 1, before: before.info?.version ?? '', after: after.info?.version ?? '', compared, added, breaking, review: findings.length - breaking, limited, findings };
}
