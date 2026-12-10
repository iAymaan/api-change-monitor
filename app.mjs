import { readSpec, diffSpecs } from './dist/analyzer.mjs';

const get = id => document.getElementById(id);
let report, generation = 0;
function status(text, error = false) {
  get('status').textContent = text;
  get('status').classList.toggle('error', error);
}
function clear() {
  report = undefined;
  get('results').hidden = get('download').disabled = true;
}
function stats(value, label) {
  const node = document.createElement('div');
  const count = document.createElement('strong');
  count.textContent = value;
  node.append(count, label);
  return node;
}
function render() {
  if (!report) return;
  get('results').hidden = get('download').disabled = false;
  get('stats').replaceChildren(stats(report.breaking, 'تغييرات كاسرة'), stats(report.review, 'تحتاج مراجعة'),
    stats(report.compared, 'مسارات تمت مقارنتها'), stats(report.added, 'عمليات جديدة'));
  const filter = get('filter').value;
  const output = get('findings');
  output.replaceChildren();
  for (const change of report.findings.filter(item => filter === 'all' || item.severity === filter)) {
    const item = document.createElement('details');
    item.dir = 'ltr';
    const title = document.createElement('summary');
    title.textContent = change.rule + ' · ' + change.where;
    title.className = change.severity === 'breaking' ? 'bad' : '';
    const detail = document.createElement('p');
    detail.textContent = change.detail;
    item.append(title, detail);
    output.append(item);
  }
}
function compare() {
  clear();
  try {
    const before = readSpec(get('before').value);
    const after = readSpec(get('after').value);
    report = diffSpecs(before, after);
    status(report.limited ? 'الفحص وصل للحد الأقصى. راجع الأجزاء المعقّدة يدويًا.' : 'تمت المقارنة داخل المتصفح.');
    render();
  } catch (error) { status(error.message, true); }
}
get('compare').onclick = compare;
get('filter').onchange = render;
get('sample').onclick = async () => {
  const request = ++generation;
  try {
    const docs = await Promise.all(['before','after'].map(async side => {
      const response = await fetch(`examples/${side}.yaml`);
      if (!response.ok) throw new Error();
      return response.text();
    }));
    if (request !== generation) return;
    [get('before').value, get('after').value] = docs;
    compare();
  } catch { if (request === generation) status('تعذّر تنزيل ملفات المثال.', true); }
};
const fileRequests = { before: 0, after: 0 };
for (const side of ['before','after']) {
  get(side).oninput = () => {
    generation++;
    fileRequests[side]++;
    clear();
    status('اضغط «قارن العقدين» لتحديث التقرير.');
  };
  get('file-' + side).onchange = async event => {
    const [file] = event.target.files;
    if (!file) return;
    generation++;
    const request = ++fileRequests[side];
    try {
      if (file.size > 3_000_000) throw new Error();
      const value = await file.text();
      if (request !== fileRequests[side]) return;
      get(side).value = value;
      clear();
      status('تم فتح الملف. اضغط «قارن العقدين».');
    } catch { if (request === fileRequests[side]) status('تعذّر فتح الملف أو حجمه أكبر من 3 ميغابايت.', true); }
  };
}
get('download').onclick = () => {
  if (!report) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(report,null,2) + '\n'], {type:'application/json'}));
  Object.assign(document.createElement('a'), { href:url, download:'openapi-report.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
};
get('sample').click();
