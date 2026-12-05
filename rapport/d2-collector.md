# D2 : faire travailler le Collector (brouillon pour le CR)

## Le traitement

Chaque appel de dépôt produit trois niveaux de spans : Spring Data (`VeloJpa.countByCodeStationAndEtat`),
Hibernate (`SELECT hai913i.tp3.parc.depot…`, `Session.find`, `Transaction.commit`) puis JDBC (`SELECT parc.velo`).
Sur H2 en mémoire, la feuille JDBC dure 0,1 à 0,4 ms et ne dit rien que son parent ne dise déjà.

`filter/doublons-orm` (dans `observabilite/otel-collector-config.yaml`) retire les spans de portée
`io.opentelemetry.jdbc`, **sauf** ceux en erreur ou de plus de 5 ms : une requête lente ou en échec reste visible.

Premier essai raté : j'ai d'abord retiré la couche Hibernate, celle du milieu. Le filtre retire des spans un par
un, sans recoller les enfants. Les 16 spans JDBC se sont retrouvés orphelins, à la racine de la trace. On ne peut
retirer proprement que des feuilles (ou un sous-arbre entier).

## Avant / après sur la même trace

Un second pipeline `traces/brut` écrit tout ce qui arrive, sans traitement, dans `observabilite/brut/traces.jsonl`.
`node scripts/comparer-collector.mjs <traceId>` compare ce fichier à Jaeger (`preuves/collector/d2-avant-apres.txt`).

| Trace | Avant | Après | Retirés |
| --- | --- | --- | --- |
| louer ST-COMEDIE `38a78ab1…` | 60 spans (parc 38) | 44 (parc 26) | 16 JDBC, 0 orphelin |
| louer ST-PEYROU `beacb53c…` (Q2) | 11 | 10 | 1 JDBC, 0 orphelin |

## Ce que l'on gagne

- **27 % de spans en moins** sur un geste nominal, un tiers côté parc. Le rafraîchissement de la liste des
  stations reste lisible : on voit toujours les 6 `countByCodeStationAndEtat` d'affilée (un appel par station).
- Aucun service n'est redémarré ni recompilé, et la règle vaut pour tous les services au même endroit.
- Les diagnostics C2 restent possibles : Q1 se lit sur `rotation.consolider` et Q2 sur `location.ouvrir`.

## Ce que l'on perd

- **Le texte SQL réel** (`db.query.text`) et le temps passé dans la base seule. Le diagnostic à froid de Q1
  (`countByCodeDepart` 42,3 ms pour un `SELECT` de 1,3 ms) n'aurait plus son second chiffre : on verrait
  le temps de l'ORM, sans pouvoir dire qu'il ne vient pas de la base.
- **L'absence comme preuve** : en Q2, « aucun `INSERT` dans la trace » prouvait que rien n'était enregistré.
  Avec le filtre il n'y a plus jamais d'`INSERT`. Il faut s'appuyer sur `Transaction.commit` ou sur le journal.
- **Rien côté coût réseau** : l'agent crée et envoie toujours ces spans, c'est le Collector qui les jette.
  Couper `otel.instrumentation.jdbc.enabled` dans l'agent économiserait l'envoi, mais on ne pourrait plus garder
  les requêtes lentes ou en erreur.

La copie brute ne sert qu'à la démonstration. Elle grossit sans limite, et en production on la retirerait.
