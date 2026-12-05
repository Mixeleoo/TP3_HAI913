# C2 / Q2 : une location échoue, à quelle étape et à cause de quoi ?

Geste « louer » à ST-PEYROU cliqué dans le frontal, 2026-12-05. L'interface affiche
`refus-du-service (HTTP 503) — station hors service : ST-PEYROU`.
**TraceId `dc55b1afbcf54e595b87c2c6abc528ed`**, 11 spans, 3 services (`preuves/traces/c2-q2-louer-peyrou.txt`).

## Les lignes de journal et les spans de même identifiant

| Heure (UTC) | Journal | Span de même `span_id` (statut) |
| --- | --- | --- |
| 12:14:50.958 | `journaux/parc.log` WARN `mouvement.refuse` motif=`StationIndisponible` statut=503, span_id=`1665cf7a11364d92` | `POST /stations/{code}/retrait`, velos-parc (ERREUR, 34,4 ms) |
| 12:14:50.994 | `journaux/locations.log` WARN `location.echec` motif=`ParcIndisponible` statut=503 origine=`parc`, span_id=`c07f0fb09526f2df` | `POST /locations`, velos-locations (ERREUR, 66,9 ms) |
| 12:14:51.001 | console du navigateur WARNING `geste.echoue` categorie=`refus-du-service` statut=503, trace_id=`dc55b1af…` | `geste.louer`, velos-frontend (ERREUR, 71,3 ms) |

Lignes retrouvées depuis le seul TraceId avec
`node examples/relier-journal-trace.mjs --journal journaux/parc.log --trace dc55b1afbcf54e595b87c2c6abc528ed`
(puis `journaux/locations.log`).

## À quelle étape

`location.ouvrir` (velos-locations, ERREUR) porte `location.etape=retrait-parc`, `error.type=ParcIndisponible` et
l'événement `exception` « station hors service : ST-PEYROU ». Son enfant `abonne.verifier` est OK (0,2 ms) : la
vérification de l'abonné est passée, l'échec arrive **à l'étape suivante, le retrait au parc**, et l'enregistrement
n'a jamais lieu (aucun `INSERT` dans la trace). Côté parc, le span serveur n'a qu'un enfant, la lecture de la
station (`SELECT parc.station`), et aucune recherche de vélo : le parc a refusé juste après avoir lu la station,
sur la règle « hors service » de `ServiceParc.retirer`.

## Ce qui vient de chaque service

| | velos-parc | velos-locations |
| --- | --- | --- |
| fait | **décide** le refus : `StationIndisponible` | **relaie** : 503 du parc → `ParcIndisponible` → 503 |
| journal | `mouvement.refuse` (le premier, 36 ms plus tôt) | `location.echec` avec `origine=parc` |
| trace | span serveur 503 en ERREUR | span client `POST` en ERREUR, `location.ouvrir` en ERREUR (`retrait-parc`) |

**Service responsable : `velos-parc`**, par un refus métier (station hors service), pas par une panne. Les deux
journaux sont en WARN : le système a fonctionné et il a dit non. Les spans sont en ERREUR uniquement parce qu'un
statut 5xx l'impose en sémantique HTTP. C'est le niveau du journal qui porte le jugement métier.

## Ce qui le distingue des échecs qui se ressemblent

- **Parc arrêté** (C1, `2c9d4865971331f49f36a3d14711ae99`) : même 503 dans le navigateur, mais `location.echec`
  en **ERROR** avec pile (« injoignable ») et **aucun span velos-parc**. Responsable : la disponibilité du parc.
- **Plus de vélo** (scénario 3) : 409, `MouvementRefuse`, le span serveur du parc n'est pas en erreur (4xx).
- **Abonné refusé** (scénario 5) : 401, `abonne.verifier` en ERREUR et aucun appel au parc.
- **Double restitution** (C1) : 409 décidé par locations seul (`origine=locations`), aucun span en erreur.
