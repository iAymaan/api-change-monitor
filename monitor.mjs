import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { diffSpecs, readSpec } from './dist/analyzer.mjs';

const usage = 'node monitor.mjs <before.json|yaml> <after.json|yaml> [--out report.json] [--fail-on breaking|review]';
async function main() {
  const { positionals, values } = parseArgs({ allowPositionals:true, options:{
    out:{type:'string'}, 'fail-on':{type:'string'}, help:{type:'boolean'},
  } });
  if (values.help) { console.log(usage); return; }
  if (positionals.length !== 2 || (values['fail-on'] && !['breaking','review'].includes(values['fail-on']))) throw new Error(usage);
  const [before,after] = await Promise.all(positionals.map(file => readFile(file,'utf8')));
  const report = diffSpecs(readSpec(before), readSpec(after));
  const output = JSON.stringify(report,null,2) + '\n';
  if (values.out) {
    await writeFile(values.out, output);
    console.log(`${report.breaking} breaking · ${report.review} review · ${report.added} added · ${values.out}`);
  } else process.stdout.write(output);
  if (values['fail-on'] && (report.breaking || (values['fail-on'] === 'review' && (report.review || report.limited)))) process.exitCode = 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 2; });
