# C3 : ce que nous avons délibérément choisi de ne pas collecter (brouillon pour le CR)

Règle suivie depuis A1 : partir de la question (Q1, Q2, Q3), en déduire le signal, n'émettre que lui.
Vérifié le 2026-12-05 : sentinelle OK sur les 3 journaux et sur les spans des 3 services dans Jaeger.

## Données sensibles

| Non collecté | Pourquoi |
| --- | --- |
| le mot de passe, même tronqué ou haché | secret ; une empreinte SHA-256 non salée se casse par dictionnaire ; aucune question ne le demande |
| l'adresse électronique complète | donnée personnelle ; le **domaine** suffit à Q3 et ne désigne personne |
| les corps et en-têtes HTTP | ils portent les identifiants ; l'agent ne les capture pas par défaut et nous ne l'activons pas |
| la valeur rejetée d'une requête invalide | Spring la journalisait (`DefaultHandlerExceptionResolver`) : mot de passe tapé dans le champ courriel → fuite (A3). Ce journal est coupé ; le 400 reste visible sur le span serveur |
| les objets entiers (`DemandeLocation`, entités) | le `toString()` d'un `record` expose `motDePasse` ; on ne journalise que des champs choisis un à un |

## Signaux que l'agent donne déjà, ou qui ne répondent à aucune question

| Non collecté | Pourquoi |
| --- | --- |
| une ligne de journal par requête HTTP ou SQL | les spans de l'agent la donnent déjà, avec la durée : ce serait un doublon |
| les consultations (`GET /stations`, `GET /locations`) en journal métier | sans effet sur l'état ; le span HTTP suffit |
| un span pour le tarif, l'horloge, la durée | calculs en mémoire de quelques microsecondes ; le résultat est dans `location.cloturee` |
| un span manuel sur `restituer` | le span serveur de l'agent et le jalon `location.cloturee` suffisent à Q2/Q3 (limite notée en Q3 : le montant n'est sur aucun span) |
| le chargement des données initiales, le démarrage Spring | hors des trois questions ; les cadriciels restent en `WARN` |
| les métriques (agent et navigateur) et les journaux OTLP | aucune des trois questions n'en a besoin ; `otel.metrics.exporter=none`, `otel.logs.exporter=none`, les journaux restent dans `journaux/` |
| `documentLoad`, interactions utilisateur brutes dans le navigateur | seule l'instrumentation `fetch` est active ; le geste nommé (`geste.*`) a un sens, le clic brut non |

## Écarts avec la grille A1, décidés en B (à assumer dans le CR)

- **Identifiant du vélo** : absent des journaux comme prévu en A1, mais présent dans l'événement `velo.retire`
  du span `location.ouvrir` (`location.velo`). Donnée technique, pas personnelle, à cardinalité bornée par le
  parc : acceptable sur un span, jamais en dimension de métrique.
- **Valeur de l'indice de rotation** : A1 la jugeait inutile pour Q1, B l'a mise en attribut de
  `rotation.consolider` (`parc.station.indice_rotation`). Inoffensif, mais elle ne sert pas au diagnostic.

## Limites acceptées

- Le journal du navigateur reste dans la console : rien ne le collecte (voir `preuves/diagnostics/q3-telemetrie.md`).
- Sans le courriel, on ne peut pas détecter une attaque par force brute sur un compte précis.
