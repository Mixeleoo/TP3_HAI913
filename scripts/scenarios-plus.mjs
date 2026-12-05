// C1 : nos scénarios en plus des 7 fournis, chacun avec son but d'observation
//   node scripts/scenarios-plus.mjs <nom>
import { URL_LOCATIONS, appeler } from './lib.mjs';
import { ABONNE, SECRET } from '../resources/lib.mjs';

const ouvrir = (codeStation) =>
  appeler(`${URL_LOCATIONS}/locations`, {
    methode: 'POST',
    corps: { codeStation, courriel: ABONNE, motDePasse: SECRET },
  });

const SCENARIOS = {
  'double-restitution': {
    but: 'un 409 qui vient de locations et pas du parc (à comparer au scénario 3)',
    signal: 'journal location.echec origine=locations ; trace sans aucun span velos-parc',
    joue: async () => {
      const { corps } = await ouvrir('ST-MOSSON');
      const restituer = () =>
        appeler(`${URL_LOCATIONS}/locations/${corps.reference}/restitution`, {
          methode: 'POST',
          corps: { codeStation: 'ST-TRIOLET' },
        });
      await restituer();
      return restituer();
    },
  },
  'rapport-lent': {
    // parc lancé avec : node scripts/demarrer.mjs parc -Dparc.consolidation-ms=1200
    but: 'si la consolidation est la cause, la passer à 1200 ms allonge rotation.consolider et rien d\'autre',
    signal: 'trace du rapport : durée de rotation.consolider comparée à celle du SELECT',
    joue: async () => {
      const { corps } = await ouvrir('ST-ARCEAUX');
      return appeler(`${URL_LOCATIONS}/locations/${corps.reference}/rapport`);
    },
  },
};

const nom = process.argv[2];
const scenario = SCENARIOS[nom];
if (!scenario) {
  console.error(`usage : node scripts/scenarios-plus.mjs <${Object.keys(SCENARIOS).join('|')}>`);
  process.exit(2);
}
const debut = Date.now();
const { statut, corps } = await scenario.joue();
console.log(`${nom} : HTTP ${statut} en ${Date.now() - debut} ms ${corps?.detail ?? ''}`);
console.log(`  but    : ${scenario.but}\n  signal : ${scenario.signal}`);
