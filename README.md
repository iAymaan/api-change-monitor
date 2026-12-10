# API Change Monitor

Compare two OpenAPI 3.0 or 3.1 documents and report compatibility changes with operation and schema locations.

[Try the browser comparison](https://iaymaan.github.io/api-change-monitor/) · [Sample contracts](examples/)

## CLI

Use Node.js 22 or later. The bundled analyzer needs no package installation to run.

```sh
node monitor.mjs examples/before.yaml examples/after.yaml --out report.json
node monitor.mjs before.json after.json --out report.json --fail-on breaking
```

Inputs can be YAML or JSON. The CLI exits 0 after a successful report, 1 when the specified gate triggers, and 2 for input or execution errors. Choose `--fail-on review` to also fail on review findings or a traversal limit.

## Compatibility rules

The tool checks removed operations, new required parameters and bodies, removed response shapes and media types, required-field changes, and incompatible request or response types and enums. It follows local JSON Pointer references. Changed authorization declarations, encoding, servers and schema constraints generate review findings. Examples and API calls are not executed.

This is a structural comparison, not a full OpenAPI validator or JSON Schema implication engine. It does not fetch remote references or diff callbacks and webhooks. Complex composition and indirect behavioral changes need manual review. Input, traversal, and finding limits are intentional. The browser editor keeps files in the page.

## GitHub Actions

After checking out the base and head specs into separate paths:

```yaml
- uses: iAymaan/api-change-monitor@main
  with:
    before: before/openapi.yaml
    after: after/openapi.yaml
    fail-on: breaking
```

No API token or repository variable is needed. Avoid uploading confidential specifications or reports to a public repository. Open the `openapi-change-report` artifact from the workflow summary. `fail-on: ''` produces a report without blocking on findings.

## بالعربي

ارفع أو الصق ملفي OpenAPI للمقارنة، وراجع التغييرات الكاسرة والملاحظات اللي تحتاج مراجعة. التنزيل بصيغة JSON، وتقدر تضيف الأداة لقواعد CI.

For contributors, run `npm ci`, `npm run build`, and `npm test`. Commit the rebuilt bundle after changing the analyzer. Licensed under [MIT](LICENSE); see [YAML's license](dist/YAML-LICENSE).
