// C2 / Q3 : combien de locations ouvertes, depuis quelles stations, pour quels montants ?
// Ne lit que les jalons location.ouverte / location.cloturee de journaux/locations.log.
//   node scripts/repondre-q3.mjs [journal]
import fs from 'node:fs';
import path from 'node:path';

import { RACINE } from './lib.mjs';

const fichier = process.argv[2] ?? path.join(RACINE, 'journaux', 'locations.log');
const evenements = fs.readFileSync(fichier, 'utf8').split('\n')
  .filter((l) => l.startsWith('{'))
  .map((l) => JSON.parse(l));
const ouvertes = evenements.filter((e) => e.message === 'location.ouverte');
const cloturees = evenements.filter((e) => e.message === 'location.cloturee');
// les références repartent à L-0001 à chaque démarrage : clé = processus + référence
const cle = (e) => `${e.process?.pid}/${e.reference}`;
const fermees = new Set(cloturees.map(cle));
const enCours = ouvertes.filter((e) => !fermees.has(cle(e)));

const parStation = (liste, champ) =>
  liste.reduce((acc, e) => ({ ...acc, [e[champ]]: (acc[e[champ]] ?? 0) + 1 }), {});

console.log(`locations ouvertes depuis le début du journal : ${ouvertes.length}`);
console.log('  par station de départ :', parStation(ouvertes, 'station'));
console.log('  par domaine           :', parStation(ouvertes, 'domaine'));
console.log(`encore en cours : ${enCours.length} (${enCours.map((e) => `${e.reference}@${e.station}`).join(', ')})`);
console.log(`clôturées : ${cloturees.length}`);
for (const e of cloturees) {
  console.log(`  ${e.reference} ${e.station_depart} -> ${e.station_arrivee} ${e.duree_minutes} min ${e.montant} €`);
}
const total = cloturees.reduce((s, e) => s + e.montant, 0);
console.log(`montant total facturé : ${total.toFixed(2)} €`);
