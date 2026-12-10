import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readSpec, diffSpecs } from './dist/analyzer.mjs';

test('finds known breaking changes across refs, properties and operations', async () => {
  const [before, after] = await Promise.all(['before','after'].map(async side => readSpec(await readFile(`examples/${side}.yaml`,'utf8'))));
  const report = diffSpecs(before, after);
  assert.equal(report.added, 1);
  assert.equal(report.breaking, 5);
  assert.equal(report.review, 1);
  assert.deepEqual(new Set(report.findings.map(item=>item.rule)),new Set(['operation-removed','schema-type','schema-enum','property-removed','parameter-required','schema-constraint']));
  assert.equal(diffSpecs(before, before).breaking, 0);
});
test('permits wider request and narrower response scalar domains', () => {
  const spec = (input,output) => ({paths:{'/x':{post:{
    requestBody:{content:{'application/json':{schema:{type:input}}}},
    responses:{'200':{content:{'application/json':{schema:{type:output}}}}},
  }}}});
  assert.deepEqual(diffSpecs(spec('integer','number'), spec('number','integer')).findings,[]);
});
test('marks inaccessible references for review without loading remote files', () => {
  const spec = {paths:{'/x':{$ref:'https://example.invalid/schema.yaml'}}};
  assert.equal(diffSpecs(spec, spec).findings[0].rule,'path-unresolved');
});
test('rejects invalid versions, duplicate keys and cyclic aliases', () => {
  assert.throws(() => readSpec('openapi: 3.2.0\npaths: {}'), /OpenAPI/);
  assert.throws(() => readSpec('openapi: 3.0.0\npaths: {}\npaths: {}'), /duplicate/);
  assert.throws(() => readSpec('openapi: 3.0.0\npaths: &p {loop: *p}'), /Cyclic|alias/);
});
