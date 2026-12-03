// Rejoue les preuves de la partie B (depuis la racine, services + collector lancés)
//   node scripts/montrer.mjs nominal | correlation | lent | echec | propagation <TraceId>
// Les TraceId viennent du journal ou de Jaeger, rien n'est inventé.
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { RACINE, URL_LOCATIONS, appeler, dormir } from './lib.mjs';
import { ABONNE, SECRET } from '../resources/lib.mjs';

const JAEGER = 'http://localhost:16686';
const JOURNAL = path.join(RACINE, 'journaux', 'locations.log');

const titre = (t) => console.log(`\n=== ${t} ===\n`);

async function lignesDuJournal() {
  const texte = await fs.readFile(JOURNAL, 'utf8').catch(() => '');
  return texte
    .split('\n')
    .filter((l) => l.startsWith('{'))
    .map((l) => {
      try {
        return { brute: l, json: JSON.parse(l) };
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

// derniere ligne de cet evenement qui passe le filtre
async function attendreLigne(evenement, filtre = () => true) {
  for (let i = 0; i < 20; i += 1) {
    const ligne = (await lignesDuJournal())
      .reverse()
      .find((l) => l.json.message === evenement && filtre(l.json));
    if (ligne) return ligne;
    await dormir(250);
  }
  throw new Error(`aucune ligne "${evenement}" dans ${JOURNAL}`);
}

async function spansDe(traceId) {
  for (let i = 0; i < 20; i += 1) {
    const r = await fetch(`${JAEGER}/api/v3/traces/${traceId}`).catch(() => null);
    if (r && r.ok) {
      const corps = await r.json();
      const spans = [];
      for (const rs of corps.result?.resourceSpans ?? []) {
        const service = rs.resource.attributes.find((a) => a.key === 'service.name')?.value
          .stringValue;
        for (const ss of rs.scopeSpans) {
          for (const s of ss.spans) spans.push({ ...s, service });
        }
      }
      if (spans.length) return spans;
    }
    await dormir(500);
  }
  throw new Error(`Jaeger ne connaît pas la trace ${traceId}`);
}

// trace la plus recente de cette operation
async function derniereTrace(service, operation, depuis) {
  const params = new URLSearchParams({
    'query.service_name': service,
    'query.operation_name': operation,
    'query.start_time_min': new Date(depuis - 60_000).toISOString(),
    'query.start_time_max': new Date(Date.now() + 60_000).toISOString(),
    'query.num_traces': '20',
  });
  for (let i = 0; i < 20; i += 1) {
    const r = await fetch(`${JAEGER}/api/v3/traces?${params}`).catch(() => null);
    if (r && r.ok) {
      const corps = await r.json();
      const racines = (corps.result?.resourceSpans ?? [])
        .flatMap((rs) => rs.scopeSpans.flatMap((ss) => ss.spans))
        .filter((s) => s.name === operation && Number(s.startTimeUnixNano) / 1e6 >= depuis - 1000)
        .sort((a, b) => Number(b.startTimeUnixNano) - Number(a.startTimeUnixNano));
      if (racines.length) return racines[0].traceId;
    }
    await dormir(500);
  }
  throw new Error(`aucune trace "${operation}" récente dans Jaeger`);
}

function lancer(script, ...args) {
  spawnSync(process.execPath, [path.join(RACINE, script), ...args], { stdio: 'inherit' });
}

const valeur = (a) => {
  const v = a.value;
  return v.stringValue ?? v.intValue ?? v.doubleValue ?? v.boolValue;
};

async function nominal() {
  titre('Scénario nominal : ouvrir une location à ST-COMEDIE');
  const r = await appeler(`${URL_LOCATIONS}/locations`, {
    methode: 'POST',
    corps: { codeStation: 'ST-COMEDIE', courriel: ABONNE, motDePasse: SECRET },
  });
  console.log(`HTTP ${r.statut} : location ${r.corps?.reference}, vélo ${r.corps?.identifiantVelo}`);
  const ligne = await attendreLigne('location.ouverte', (j) => j.reference === r.corps?.reference);
  titre('Événement de journal structuré produit (journaux/locations.log)');
  console.log(JSON.stringify(ligne.json, null, 2));
  console.log('\nPas de mot de passe ni de courriel complet, juste le domaine.');
}

async function correlation() {
  const ligne = await attendreLigne('location.ouverte');
  const { trace_id: traceId, span_id: spanId } = ligne.json;
  titre('1. La ligne de journal métier (journaux/locations.log)');
  console.log(ligne.brute);
  console.log(`\n  trace_id = ${traceId}\n  span_id  = ${spanId}`);

  titre(`2. Le span ${spanId} dans Jaeger`);
  const span = (await spansDe(traceId)).find((s) => s.spanId === spanId);
  if (!span) throw new Error(`le span ${spanId} n'est pas dans la trace ${traceId}`);
  console.log(`  TraceId   = ${span.traceId}`);
  console.log(`  SpanId    = ${span.spanId}`);
  console.log(`  opération = ${span.name}   (service ${span.service})`);
  for (const a of span.attributes ?? []) {
    if (!a.key.startsWith('thread.')) console.log(`  attribut  ${a.key} = ${valeur(a)}`);
  }
  for (const e of span.events ?? []) console.log(`  événement ${e.name}`);
  console.log('\n  meme TraceId et meme SpanId, la ligne a été écrite dans ce span');

  titre('3. Retrouver la ligne à partir du seul identifiant');
  lancer('examples/relier-journal-trace.mjs', '--journal', JOURNAL, '--trace', traceId);
}

async function lent() {
  const locations = (await appeler(`${URL_LOCATIONS}/locations`)).corps ?? [];
  if (!locations.length) throw new Error('aucune location : lancez d\'abord nominal');
  const reference = locations[0].reference;
  titre(`Rapport d'exploitation de ${reference} (Q1 : où passe le temps ?)`);
  const debut = Date.now();
  const r = await appeler(`${URL_LOCATIONS}/locations/${reference}/rapport`);
  console.log(`HTTP ${r.statut} en ${Date.now() - debut} ms : indice ${r.corps?.indiceRotation}`);
  const traceId = await derniereTrace('velos-locations', 'GET /locations/{reference}/rapport', debut);
  titre(`La trace ${traceId}`);
  lancer('examples/lire-trace.mjs', '--trace', traceId);
  console.log('À lire : la racine, puis la ligne qui porte la plus grande part, et son service.');
}

async function echec() {
  titre('Q2 : une location qui échoue, à ST-PEYROU (station hors service)');
  const debut = Date.now();
  const r = await appeler(`${URL_LOCATIONS}/locations`, {
    methode: 'POST',
    corps: { codeStation: 'ST-PEYROU', courriel: ABONNE, motDePasse: SECRET },
  });
  console.log(`HTTP ${r.statut} : ${r.corps?.detail}`);
  const ligne = await attendreLigne(
    'location.echec',
    (j) => Date.parse(j['@timestamp']) >= debut - 1000,
  );
  titre('La ligne de journal (journaux/locations.log)');
  console.log(ligne.brute);
  // le log arrive avant les spans dans Jaeger, on attend
  const spans = await spansDe(ligne.json.trace_id);
  titre(`La trace ${ligne.json.trace_id}, au même TraceId`);
  lancer('examples/lire-trace.mjs', '--trace', ligne.json.trace_id);
  const ouvrir = spans.find((s) => s.name === 'location.ouvrir');
  const etape = ouvrir?.attributes?.find((a) => a.key === 'location.etape');
  if (etape) console.log(`location.ouvrir : location.etape = ${valeur(etape)}`);
  console.log('À lire : quel span est en ERREUR, et dans quel service il se trouve.');
}

async function propagation() {
  const traceId = process.argv[3];
  if (!/^[0-9a-f]{32}$/.test(traceId ?? '')) {
    throw new Error('usage : node scripts/montrer.mjs propagation <TraceId de 32 caracteres hexadecimaux>');
  }
  const spans = await spansDe(traceId);
  const parId = new Map(spans.map((s) => [s.spanId, s]));
  titre(`Propagation dans la trace ${traceId}`);
  console.log(`services : ${[...new Set(spans.map((s) => s.service))].join(', ')}\n`);
  const lignes = spans
    .sort((a, b) => Number(a.startTimeUnixNano) - Number(b.startTimeUnixNano))
    .filter((s) => {
      const parent = parId.get(s.parentSpanId);
      return !s.parentSpanId || (parent && parent.service !== s.service);
    });
  console.log('span'.padEnd(34), 'SpanId'.padEnd(17), 'service'.padEnd(16), 'ParentSpanId'.padEnd(17), 'service du parent');
  for (const s of lignes) {
    const parent = parId.get(s.parentSpanId);
    console.log(
      s.name.slice(0, 33).padEnd(34),
      s.spanId.padEnd(17),
      s.service.padEnd(16),
      (s.parentSpanId || '(racine)').padEnd(17),
      parent ? `${parent.service}   <- frontiere de processus` : '-',
    );
  }
  console.log('\nLes lignes marquées ont leur parent dans un autre service (meme TraceId).');
}

const DEMONSTRATIONS = { nominal, correlation, lent, echec, propagation };
const nom = process.argv[2];
if (!DEMONSTRATIONS[nom]) {
  console.error(`usage : node scripts/montrer.mjs <${Object.keys(DEMONSTRATIONS).join('|')}>`);
  process.exit(2);
}
try {
  await DEMONSTRATIONS[nom]();
} catch (e) {
  console.error(`\nechec : ${e.message}`);
  process.exit(1);
}
