# Partie B : tracer et corréler (brouillon pour le CR)

Tout a été lancé le 2026-12-03 sur macOS (Apple Silicon) avec JDK 17.0.8.1 (Temurin), Maven 3.9.9, Node 24.21.0, Docker 29.5.2 sous Colima, l'agent Java OpenTelemetry 2.32.0, le Collector 0.162.0 et Jaeger 2.22.0.
Les identifiants cités viennent de ces exécutions, les arbres complets sont dans `preuves/traces/`.

---

## B1. Chaîne d'observabilité et instrumentation automatique

### Topologie

```
navigateur (velos-frontend) --OTLP/HTTP :4318--\
locations  (velos-locations) --OTLP/gRPC :4317--> Collector --OTLP/gRPC--> Jaeger (:16686)
parc       (velos-parc)      --OTLP/gRPC :4317--/   (batch)     (debug)
```

- `observabilite/docker-compose.yml` lance deux conteneurs avec des versions fixées (`otel/opentelemetry-collector:0.162.0` et `jaegertracing/jaeger:2.22.0`). On ne publie pas les ports OTLP de Jaeger, tout passe par le Collector.
- `observabilite/otel-collector-config.yaml` : un récepteur OTLP (gRPC pour les agents, HTTP pour le navigateur avec un CORS limité à `http://localhost:4200`), juste un `batch` comme traitement, et deux exportateurs, `otlp_grpc/jaeger` et `debug` pour voir ce qui arrive.
- L'agent est attaché en ligne de commande, on ne touche ni au code ni au JAR. C'est `scripts/lib.mjs` qui ajoute `-javaagent:opentelemetry-javaagent.jar` et `-Dotel.service.name=velos-parc` (ou `velos-locations`). On exporte seulement les traces : métriques et logs OTLP sont à `none` vu que le Collector n'a pas de pipeline pour eux, et les journaux restent dans `journaux/`.

### Ce qui apparait sans écrire de code

Scénario 7 (restitution), trace `e6c15d5cdadb1de3443d07908bee862b` : 33 spans et aucun écrit à la main (`preuves/traces/b1-restitution-zero-code.txt`).

| Tracer (bibliothèque) | Ce qu'il produit | Exemple dans la trace |
| --- | --- | --- |
| `io.opentelemetry.tomcat-10.0` | le span serveur de chaque requête HTTP reçue | `POST /locations/{reference}/restitution`, `POST /stations/{code}/depot` |
| `io.opentelemetry.java-http-client` | l'appel HTTP sortant de `locations` vers `parc` (le `RestClient` utilise le client HTTP du JDK) | `POST` |
| `io.opentelemetry.spring-data-1.8` | les appels aux repositories Spring Data | `LocationJpa.findById`, `VeloJpa.countByCodeStation` |
| `io.opentelemetry.hibernate-6.0` | sessions et transactions | `Session.find ...`, `Transaction.commit` |
| `io.opentelemetry.jdbc` | chaque requête SQL envoyée par le driver H2 | `SELECT parc.velo`, `UPDATE locations.location` |

Le span client `POST` de `velos-locations` est le parent du span serveur `POST /stations/{code}/depot` de `velos-parc`. Entre les deux services Java la propagation est donc déjà faite par l'agent.

### Ce que l'agent seul permet de répondre (ou pas)

Pour voir ce que l'agent apporte tout seul, on a relancé une fois les services avec l'API manuelle désactivée (`-Dotel.instrumentation.opentelemetry-api.enabled=false`). Trace du rapport obtenue comme ca : `86a73b5c65ffb1c8ba13620ce505d27e` (`preuves/traces/b1-rapport-zero-code-seul.txt`).

| Question | Avec l'agent seul | Ce qui manque |
| -------- | ----------------- | ------------- |
| Q1 (rapport lent) | Le temps est passé hors de `locations` : l'appel `GET` vers le parc prend environ 550 ms sur 660, et le SQL du parc moins d'1 ms. | Le span serveur `GET /stations/{code}/indice-rotation` dure 547 ms mais ses enfants n'expliquent que 5 ms à peu près. Les 542 ms restantes n'ont pas de nom, on sait où mais pas quoi. |
| Q2 (location qui échoue) | Le code de statut de chaque requête, et que l'erreur vient de `velos-parc`. Pour un 503 son span serveur est en ERREUR. Pour un 409 non (un 4xx c'est pas une erreur côté serveur), seul le span client de `velos-locations` l'est. | L'étape métier où ça s'arrête. Un 401 c'est juste un span serveur sans enfant, rien ne dit que c'est la vérification de l'abonné qui a échoué. |
| Q3 (combien, d'où, quels montants) | Le nombre de `POST /locations` et leur statut | Rien de métier : pas de station de départ, pas de montant, pas de référence. L'agent ne sait pas ce qu'est une "location". |

---

## B2. Instrumentation manuelle, le minimum

On a mis quatre points, tous dans la couche service vu que c'est là que la décision métier se prend (le contrôleur convertit, le repository stocke, c'est tout).

| Span | Forme | Où | Attributs / événements | Pourquoi | Pourquoi l'agent le fait pas |
| ---- | ----- | -- | ---------------------- | -------- | ---------------------------- |
| `rotation.consolider` | span explicite | `parc/.../service/ServiceParc.indiceRotation` | `parc.station.code`, `parc.station.velos_rattaches`, `parc.station.indice_rotation`, événement `consolidation.commencee` (`parc.consolidation.duree_prevue_ms`) | Q1 : donner un nom aux 542 ms. La lecture SQL des vélos devient son enfant, donc on sépare le temps base du temps de calcul. | La consolidation c'est pas une requête HTTP, pas un appel sortant, pas du SQL. Pour l'agent c'est juste un trou dans le span du contrôleur. |
| `location.ouvrir` | span explicite | `locations/.../service/ServiceLocations.ouvrir` | `location.station_depart`, `abonne.domaine`, `location.reference`, événement `velo.retire` (`location.velo`). Si ça échoue : `location.etape` (`verification-abonne`, `retrait-parc` ou `enregistrement`), `error.type`, statut ERROR + exception | Q2 et Q3 : regrouper le POST, l'appel au parc et l'INSERT sous un nom métier, savoir à quelle étape ça casse, avoir la station et le domaine. | L'agent voit trois opérations techniques mais il sait pas qu'ensemble c'est l'ouverture d'une location. |
| `abonne.verifier` | annotation `@WithSpan` | `locations/.../service/Abonnes.verifier` | aucun | Q2 : faire apparaitre l'étape de vérification, pour qu'un 401 se lise comme un échec de cette étape et pas du parc. Pas d'attribut à mettre donc l'annotation suffit. | C'est un appel de méthode en mémoire, sans le span on le voit pas du tout. |
| `geste.consulter`, `geste.louer`, `geste.rendre`, `geste.voir-rapport` | span explicite (frontend) | `frontend/src/app/parc/parc-store.ts` via `core/observabilite/observabilite.ts` | `location.station_depart` (louer), `location.station_arrivee` (rendre). Si échec : `geste.echec.categorie`, `http.response.status_code`, statut ERROR | Un span par geste de l'utilisateur plutôt que par requête, "louer" fait trois requêtes (ouvrir, recharger les stations, recharger les locations). | L'instrumentation de `fetch` voit des requêtes, elle sait pas que l'utilisateur a cliqué sur "louer". |

Pour les noms on a pris l'opération métier, pas le nom de la méthode Java ni la route, et jamais d'identifiant dans un nom de span. Le `catch` est dans la portée du `try` pour que le span soit encore courant quand on marque l'échec. Le `Tracer` est injecté (`ConfigurationTelemetrie` dans chaque service) et sans agent c'est un no-op.

On n'a pas modifié le test fourni `ServiceLocationsTest` : `ServiceLocations` garde son constructeur à 4 arguments (qui prend `OpenTelemetry.noop()`) et Spring utilise celui annoté `@Autowired`.

Preuves :
- span métier rattaché à son parent : dans `7d0d56ec020fc6372f58f82f0ccf8ee0`, `location.ouvrir` (`f4f012c69ee0760d`) est enfant du span serveur `POST /locations` et parent de `abonne.verifier`, de l'appel au parc et de l'INSERT.
- span en erreur : scénario 4 (station hors service), trace `c7e97141cdf49cde3f69c6f342fda9b3`. `location.ouvrir` est en ERREUR avec `location.etape = retrait-parc`, `abonne.verifier` est OK et le span serveur de `velos-parc` est en ERREUR. Pour le 401 c'est `abonne.verifier` qui est en ERREUR et il n'y a aucun appel au parc.

---

## B3. Propagation du contexte de bout en bout

Ce qu'on a fait :
1. Le navigateur envoie ses spans (`frontend/src/app/core/observabilite/demarrage-telemetrie.ts`, c'est le seul fichier qui importe les paquets expérimentaux) : `WebTracerProvider`, export OTLP/HTTP vers `http://localhost:4318/v1/traces`, service `velos-frontend`, et instrumentation de `fetch` (`@opentelemetry/browser-instrumentation`, sous-chemin `experimental/fetch`). Ca démarre par `provideAppInitializer` donc avant la première requête.
2. L'en-tête doit partir vers une autre origine : `propagateTraceHeaderCorsUrls` autorise `traceparent` vers `http://localhost:8080`. L'adresse du Collector est exclue de l'instrumentation, sinon chaque envoi de spans ferait une trace en plus.
3. Le service locations doit accepter l'en-tête. `ConfigurationCors` autorisait seulement `Content-Type`, donc le preflight refusait `traceparent` et le navigateur l'enlevait sans rien dire, résultat deux traces au lieu d'une. On a ajouté `traceparent` et `tracestate`.
4. Le contexte doit survivre aux `await`. Dans le navigateur le span actif est perdu après un `await`, et comme "louer" fait trois requêtes les deux dernières partaient sans parent. Chaque appel du store est donc fait dans le contexte du geste (`Geste.dans`).

Une seule trace du clic jusqu'au SQL : `afba6e3cd50b76d21f34505794ce82bc`, 60 spans sur trois services (`preuves/traces/b3-louer-du-clic-au-sql.txt`). Les relations parent/enfant aux frontières (`preuves/traces/b3-parent-enfant.txt`) :

| Span | SpanId | Service | ParentSpanId | Service du parent |
| ---- | ------ | ------- | ------------ | ----------------- |
| `geste.louer` | `d57cdd225372c116` | velos-frontend | (racine) | - |
| `POST` (fetch) | `e0dd4d3587b4e455` | velos-frontend | `d57cdd225372c116` | velos-frontend |
| `POST /locations` | `1d8e42504b796cbe` | velos-locations | `e0dd4d3587b4e455` | **velos-frontend** (frontière navigateur -> locations) |
| `location.ouvrir` | `777e9955dc8d05a9` | velos-locations | `1d8e42504b796cbe` | velos-locations |
| `POST` (client HTTP) | `891b946b148a9b27` | velos-locations | `777e9955dc8d05a9` | velos-locations |
| `POST /stations/{code}/retrait` | `06ce10f534d5bfb0` | velos-parc | `891b946b148a9b27` | **velos-locations** (frontière locations->parc) |

Le parent du premier span côté backend (`POST /locations`) c'est bien le span `fetch` du navigateur. Avoir le même TraceId ne suffit pas à prouver la propagation, ce qui la prouve c'est que le ParentSpanId pointe vers un span d'un autre processus. Les deux requêtes de rechargement du geste (`GET /stations` et `GET /locations`) sont aussi dans cette trace, sous `geste.louer`.

---

## B4. Corréler un journal et une trace

Côté backend, l'agent met `trace_id` et `span_id` dans le MDC de SLF4J, et le format ECS qu'on avait déjà choisi en A2 (`logging.structured.format.file=ecs`) les écrit dans chaque ligne. Il fallait juste écrire la ligne au bon endroit : `location.ouverte` est maintenant loggée dans la portée du span `location.ouvrir`.

```
journaux/locations.log :
{"message":"location.ouverte","trace_id":"7d0d56ec020fc6372f58f82f0ccf8ee0","span_id":"f4f012c69ee0760d",
 "reference":"L-0002","station":"ST-COMEDIE","domaine":"etu.umontpellier.fr", ...}

Jaeger :
TraceId=7d0d56ec020fc6372f58f82f0ccf8ee0 SpanId=f4f012c69ee0760d operation=location.ouvrir service=velos-locations duree=14.2 ms
attributs : abonne.domaine=etu.umontpellier.fr, location.reference=L-0002, location.station_depart=ST-COMEDIE, événement velo.retire
```

Avec `node examples/relier-journal-trace.mjs --journal journaux/locations.log --trace 7d0d56ec020fc6372f58f82f0ccf8ee0` on retrouve la ligne juste à partir de l'identifiant (`preuves/correlation/b4-journal-trace.txt`).

Côté navigateur personne remplit l'identifiant à notre place, et une fois la réponse arrivée le contexte actif est déjà perdu. Du coup on lit le TraceId au début du geste (`Geste.traceId`) et on le passe à `journaliser` qui l'écrit dans `trace_id` :

```
{"evenement":"geste.reussi","geste":"voir-rapport","duree_ms":611,"trace_id":"a92a779644fa9f42d85a732b02f6f27e"}
{"evenement":"geste.echoue","geste":"louer","categorie":"refus-du-service","statut":503,
 "detail":"station hors service : ST-PEYROU","trace_id":"c7e97141cdf49cde3f69c6f342fda9b3"}
```

`a92a7796...` c'est la trace complète de `geste.voir-rapport` (trois services, 20 spans) et `c7e97141...` celle du `geste.louer` en erreur.

Ce que ça apporte : le journal tout seul dit ce qui s'est passé (location `L-0002` ouverte à `ST-COMEDIE`) mais pas dans quel ordre ni combien de temps chaque étape a pris. La trace toute seule donne l'enchainement et les durées mais pas le message écrit pour un humain. Avec l'identifiant on passe de l'un à l'autre sans devoir deviner avec l'horodatage. Depuis une ligne d'erreur on ouvre la trace et on voit quel service et quelle étape ont planté, et depuis un span lent on retrouve ce que le programme a loggé pendant ce temps.

---

## Vérifications

- `verifier-fonctionnel.mjs` : 21/21 avec l'instrumentation, et toujours 21/21 après un redémarrage (`preuves/scenarios/verifier-fonctionnel.txt`).
- Tests : parc 9/9, locations 15/15 (JDK 17), frontend 15/15.
- `verifier-confidentialite.mjs` : OK sur 5 sources (dont les 2 fichiers de journal et les spans des 3 services dans Jaeger). Le seul truc qui apparait c'est le domaine `etu.umontpellier.fr` (`preuves/scenarios/verifier-confidentialite.txt`).
- Les sept scénarios fournis : `preuves/scenarios/scenarios-fournis.txt` (le rapport met 535 ms).

## Difficultés

On a eu **deux traces au lieu d'une** au début. C'était la troisième cause de l'annexe 1 : le service locations n'autorisait pas `traceparent` dans sa réponse CORS, et aucune erreur ne s'affichait nulle part.

Ensuite le contexte se perdait après les `await` dans le navigateur, seule la première requête d'un geste était rattachée au span du geste tant qu'on ne le remettait pas à la main.

Pour isoler ce que fait l'agent, `otel.instrumentation.opentelemetry-api.enabled=false` coupe bien les spans écrits avec l'API, mais la propriété équivalente pour les annotations n'a pas coupé le span `@WithSpan`. La comparaison "agent seul" est donc faite sur la trace du rapport, où il n'y a pas d'annotation sur le chemin.

Côté environnement, Angular 21 refuse Node 23 (version impaire) donc on est passé à Node 24. Et Docker tourne sous Colima, dont la VM a démarré seulement après qu'on a libéré de la place sur le disque.
