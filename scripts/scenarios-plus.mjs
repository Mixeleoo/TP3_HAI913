// C1 : nos scénarios en plus des 7 fournis, chacun avec son but d'observation
//   node scripts/scenarios-plus.mjs <nom>
import { SERVICES, URL_LOCATIONS, appeler, portOccupe } from './lib.mjs';
import { ABONNE, SECRET } from '../resources/lib.mjs';

const ouvrir = (codeStation) =>
  appeler(`${URL_LOCATIONS}/locations`, {
    methode: 'POST',
    corps: { codeStation, courriel: ABONNE, motDePasse: SECRET },
  });

const restituer = (reference) =>
  appeler(`${URL_LOCATIONS}/locations/${reference}/restitution`, {
    methode: 'POST',
    corps: { codeStation: 'ST-TRIOLET' },
  });

// prepare() n'est pas chronométré, seul joue() l'est
const SCENARIOS = {
  'double-restitution': {
    but: 'un 409 qui vient de locations et pas du parc (à comparer au scénario 3)',
    signal: 'journal location.echec origine=locations ; trace sans aucun span velos-parc',
    prepare: async () => {
      const { corps } = await ouvrir('ST-MOSSON');
      await restituer(corps.reference);
      return corps.reference;
    },
    joue: (reference) => restituer(reference),
  },
  'rapport-lent': {
    // parc lancé avec : node scripts/demarrer.mjs parc -Dparc.consolidation-ms=1200
    but: 'si la consolidation est la cause, la passer à 1200 ms allonge rotation.consolider et rien d\'autre',
    signal: 'trace du rapport : durée de rotation.consolider comparée à celle du SELECT',
    prepare: async () => (await ouvrir('ST-ARCEAUX')).corps.reference,
    joue: (reference) => appeler(`${URL_LOCATIONS}/locations/${reference}/rapport`),
  },
  'parc-arrete': {
    // arrêter le parc (Ctrl-C dans son terminal) et laisser locations tourner
    but: 'même 503 que ST-PEYROU vu du navigateur, mais cette fois une vraie panne',
    signal: 'journal ERROR location.echec avec pile ; span client POST en erreur, sans span velos-parc',
    prepare: async () => {
      if (await portOccupe(SERVICES.parc.port)) {
        throw new Error('le parc tourne encore : arrêtez-le d\'abord');
      }
    },
    joue: () => ouvrir('ST-MOSSON'),
  },
};

const nom = process.argv[2];
const scenario = SCENARIOS[nom];
if (!scenario) {
  console.error(`usage : node scripts/scenarios-plus.mjs <${Object.keys(SCENARIOS).join('|')}>`);
  process.exit(2);
}
try {
  const preparation = await scenario.prepare?.();
  const debut = Date.now();
  const { statut, corps } = await scenario.joue(preparation);
  console.log(`${nom} : HTTP ${statut} en ${Date.now() - debut} ms ${corps?.detail ?? ''}`);
  console.log(`  but    : ${scenario.but}\n  signal : ${scenario.signal}`);
} catch (e) {
  console.error(`${nom} : ${e.message}`);
  process.exit(1);
}
