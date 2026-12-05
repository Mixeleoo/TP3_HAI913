// D2 : la même trace avant le Collector (copie brute observabilite/brut/) et après (Jaeger)
//   node scripts/comparer-collector.mjs <traceId>
import fs from 'node:fs';
import path from 'node:path';

import { RACINE } from './lib.mjs';

const traceId = process.argv[2];
if (!traceId) {
  console.error('usage : node scripts/comparer-collector.mjs <traceId>');
  process.exit(2);
}
// un lot OTLP par ligne ; on aplatit en { service, portee, nom, id }
const spans = (lots) => lots.flatMap((lot) => lot.resourceSpans ?? []).flatMap((rs) => {
  const service = rs.resource.attributes.find((a) => a.key === 'service.name')?.value.stringValue;
  return rs.scopeSpans.flatMap((ss) => ss.spans.map((s) => ({ service, portee: ss.scope?.name, nom: s.name, id: s.spanId, parent: s.parentSpanId, trace: s.traceId })));
}).filter((s) => s.trace === traceId);

const brut = fs.readFileSync(path.join(RACINE, 'observabilite', 'brut', 'traces.jsonl'), 'utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l));
const avant = spans(brut);
const apres = spans([(await (await fetch(`http://localhost:16686/api/v3/traces/${traceId}`)).json()).result]);

const parService = (liste) => liste.reduce((acc, s) => ({ ...acc, [s.service]: (acc[s.service] ?? 0) + 1 }), {});
console.log(`trace ${traceId}`);
console.log(`  avant le Collector : ${avant.length} spans`, parService(avant));
console.log(`  dans Jaeger        : ${apres.length} spans`, parService(apres));
const gardes = new Set(apres.map((s) => s.id));
const retires = avant.filter((s) => !gardes.has(s.id));
console.log(`  retirés : ${retires.length}`);
const compte = retires.reduce((acc, s) => ({ ...acc, [`${s.portee} | ${s.nom}`]: (acc[`${s.portee} | ${s.nom}`] ?? 0) + 1 }), {});
for (const [k, n] of Object.entries(compte)) console.log(`    ${n} x ${k}`);
// un span dont le parent a été retiré s'affiche à la racine dans Jaeger
const orphelins = apres.filter((s) => s.parent && !gardes.has(s.parent));
console.log(`  orphelins dans Jaeger : ${orphelins.length}`);
