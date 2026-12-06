# Vélos en libre-service — projet de démarrage du TP 3
Une application **qui fonctionne** et que **vous n'avez pas écrite**.
Votre travail est de la rendre **observable**, afin de répondre à des questions d'exploitation précises.

**Rendu du binôme** Wissam El Hage et Léo Faucon (HAI913I, 2026–2027).

| Lien | |
| --- | --- |
| Dépôt Git | https://github.com/Mixeleoo/TP3_HAI913 |
| Vidéo de démonstration | https://youtu.be/ulp1sk8Gwik |

Lecture rapide : ce que nous avons modifié (§ P), l'environnement utilisé (§ 4 bis), puis construire (§ 5),
démarrer avec la chaîne d'observabilité (§ 7 bis), rejouer les scénarios (§ 7 ter), valider (§ 7 quater),
dépanner (§ 10), bonus (§ 10 bis).

---

## P. Ce que nous avons modifié, et ses limites

L'application ne change pas de comportement : les 21 contrôles de `verifier-fonctionnel.mjs` et les tests fournis passent.
Tout ce qui a été ajouté sert à répondre aux trois questions du sujet (Q1 lenteur du rapport, Q2 échec d'une location,
Q3 locations, stations et montants).

| Où | Ce qui a été ajouté |
| --- | --- |
| `parc`, `locations` : `application.properties` | journaux JSON au format ECS, console et `journaux/<service>.log` ; nos classes en INFO, les cadriciels en WARN ; `DefaultHandlerExceptionResolver` en ERROR (il recopiait la valeur rejetée d'une requête, donc parfois le mot de passe) |
| `locations` : `ServiceLocations` | jalons `location.ouverte` et `location.cloturee` (INFO) ; span `location.ouvrir` (étape en échec, station, domaine, référence) |
| `locations` : `Abonnes` | span `abonne.verifier` (`@WithSpan`) |
| `locations` et `parc` : `api/GestionErreurs` | `location.echec` (WARN refus, ERROR + pile si le parc est injoignable) ; `mouvement.refuse` (WARN) |
| `parc` : `ServiceParc` | span `rotation.consolider`, événement `consolidation.commencee` |
| `locations` : `ConfigurationCors` | en-têtes `traceparent` et `tracestate` autorisés (sinon deux traces au lieu d'une) |
| `locations`, `parc` : `ConfigurationTelemetrie`, `pom.xml` | `Tracer` injecté (no-op sans agent) ; dépendance `opentelemetry-api` 1.66.0, plus `opentelemetry-instrumentation-annotations` 2.32.0 dans `locations` |
| `frontend` : `core/journal.ts`, `core/observabilite/`, `parc-store.ts` | journal console `geste.reussi` / `geste.echoue` avec `trace_id` ; un span par geste (`geste.louer`…) ; SDK navigateur isolé dans `demarrage-telemetrie.ts` |
| `observabilite/` | `docker-compose.yml` (Collector 0.162.0, Jaeger 2.22.0) et `otel-collector-config.yaml` |
| `scripts/` | `lib.mjs` attache l'agent ; `scenarios-plus.mjs`, `montrer.mjs`, `repondre-q3.mjs`, `comparer-collector.mjs` |
| `preuves/`, `rapport/` | traces, diagnostics C2, sorties de validation ; brouillons du compte-rendu |

**Jamais émis** : mot de passe (même tronqué ou haché), adresse électronique complète (seul le domaine sort),
corps et en-têtes HTTP, objets entiers.

**Limites connues** : le journal du navigateur reste dans la console (non collecté) ; pas de métrique, Q3 se calcule
en relisant `journaux/locations.log` ; le montant n'est sur aucun span (`restituer` n'a pas de span manuel) ;
`location.echec` ne porte la station que dans le texte `detail` ; `ParcIndisponible("corps vide")` reste en WARN.

---

## 0. Installer : les trois archives ne font qu'un seul projet

Moodle distribue **trois** archives, et elles portent **la même racine**.
Extrayez-les l'une après l'autre **dans le même dossier parent** :

```
starter.zip      ->  velos-tp3/
resources.zip    ->  velos-tp3/resources/
examples.zip     ->  velos-tp3/examples/
```

Vous obtenez **une seule arborescence** :

```
velos-tp3/
|-- parc/            locations/      frontend/     (starter.zip)
|-- scripts/         package.json    README.md     (starter.zip)
|-- resources/       scénarios, contrôles, sentinelle, agent   (resources.zip)
`-- examples/        micro-exemple Java et les deux lecteurs   (examples.zip)
```

Rien n'est à déplacer ni à renommer ensuite.

**Toutes** les commandes de ce README, du sujet et des deux autres README se lancent depuis la racine `velos-tp3/`, sauf lorsqu'elles disent explicitement de changer de répertoire (`cd frontend`).
Sous Windows, extrayez dans un dossier court comme `C:\tp3` (voir §10).

---

## 1. Ce que l'application fait

Un parc de vélos en libre-service.
On consulte les stations, on retire un vélo, on le rend ailleurs, et on consulte un rapport d'exploitation.

Trois processus coopèrent :

| Processus   | Port | Rôle                                                                                            |
| ----------- | ---- | ----------------------------------------------------------------------------------------------- |
| `frontend`  | 4200 | l'interface web (Angular) ; elle ne parle qu'au service des locations                           |
| `locations` | 8080 | le registre des locations, l'abonnement, la facturation ; **seul point d'entrée** du navigateur |
| `parc`      | 8081 | les stations et les vélos ; appelé **uniquement** par `locations`                               |

```
navigateur  ──►  locations  ──►  parc  ──►  H2
  (4200)          (8080)        (8081)
```

Chaque service a sa propre base H2 **en mémoire**, recréée à chaque démarrage.

---

## 2. Architecture

Les deux services sont organisés de la même façon, et le sens des dépendances ne s'inverse jamais.

```
api/          le bord HTTP qui convertit une requête en appel de service.
              Ne calcule rien, ne décide rien, ne traduit aucune erreur.
api/vue/      ce qui entre et ce qui sort, en types dédiés.
service/      les règles du métier qui rend un objet du métier,
              ou lève une faute du métier.
              Ignore qu'il existe un protocole HTTP.
domaine/      ce que le métier manipule. Aucune annotation technique.
depot/        ce que le métier attend du stockage (une interface).
depot/jpa/    la seule implémentation qui connaisse une base de données.
configuration/ le câblage : horloge, client HTTP, CORS, données de départ.
```

Le service des locations a une couche `parc/` de plus définissant le **port** vers l'autre service.
`ParcDistant` est une interface ; `ClientParcHttp` en est la seule implémentation.
C'est pour cette raison que `ServiceLocationsTest` s'exécute sans Spring, sans base et sans réseau.

Le frontal suit la même discipline :

```
core/configuration.ts   l'unique endroit qui connaisse une URL
parc/parc-models.ts     des types, sans comportement
parc/parc-api.ts        les routes et les charges utiles
parc/parc-errors.ts     la traduction des échecs en trois catégories
parc/parc-store.ts      l'état et les quatre gestes de l'utilisateur
parc/*-list, parc-page  l'affichage ; aucun composant n'appelle l'API
```

---

## 3. Ce qui manque (volontairement)

L'application **n'émet aucune télémétrie applicative** :

- pas une seule ligne de journalisation, dans aucune des deux applications
  dorsales ni dans le frontal ;
- aucun span écrit à la main, aucune annotation d'instrumentation ;
- aucune dépendance OpenTelemetry dans les `pom.xml` ni dans le
  `package.json` ;
- aucun Collector, aucun Jaeger, aucun `docker-compose.yml`.

Lancez les services et exercez-les ; vous verrez que la sortie reste vide.
C'est le point de départ du TP.

**Décider où observer, quoi émettre et comment, c'est le travail demandé.**
Le sujet dit ce qui est attendu.

---

## 4. Versions

| Composant   | Version testée                           |
| ----------- | ---------------------------------------- |
| JDK         | **17.0.10** (testé aussi sur **21.0.5**) |
| Maven       | **3.9.6**                                |
| Spring Boot | **4.1.1** (Spring Framework 7)           |
| H2          | **2.4.240**, en mémoire                  |
| Node        | **22.18.0** · npm **10.9.3**             |
| Angular     | **21.2** · TypeScript **5.9**            |
| Vitest      | **4.1.11** · jsdom **29.1.1**            |

Java 17 est le minimum.
Node doit satisfaire `^20.19.0 || ^22.12.0 || ^24.0.0` (exigence d'Angular 21).

---

## 4 bis. Environnement utilisé pour le rendu

Le rendu a été construit et validé sur deux machines.

| Élément | Léo (parties A, C, D2, validation C3) | Wissam (partie B) |
| --- | --- | --- |
| Système | Ubuntu 24.04 (noyau 7.0) | macOS (Apple Silicon) |
| JDK | OpenJDK 25.0.5 | Temurin 17.0.8.1 |
| Maven | 3.8.7 | 3.9.9 |
| Node / npm | 24.16.0 / 12.2.2 | 24.21.0 |
| Docker | Docker Desktop, moteur 29.10.1, Compose v2 | Docker 29.5.2 sous Colima |
| Éditeur | Visual Studio Code 1.148 + outils en ligne de commande | Visual Studio Code 1.149 |

Observabilité (identique sur les deux machines) :

| Composant | Version |
| --- | --- |
| agent Java OpenTelemetry | 2.32.0 (téléchargé par `node resources/telecharger-agent.mjs`, non versionné) |
| OpenTelemetry Collector | image `otel/opentelemetry-collector:0.162.0` |
| Jaeger | image `jaegertracing/jaeger:2.22.0` |
| API Java ajoutée | `opentelemetry-api` 1.66.0 (BOM), `opentelemetry-instrumentation-annotations` 2.32.0 |
| Navigateur ajouté | `@opentelemetry/api` 1.10.0, `sdk-trace-web` 2.12.1, `exporter-trace-otlp-http` 0.223.2, `browser-instrumentation` 0.8.2 (fetch, expérimental) |

Avec JDK 25, Maven affiche deux avertissements sans conséquence (`sun.misc.Unsafe`, agent Byte Buddy de Mockito).

---

## 5. Construire

Depuis la racine `velos-tp3/` :

```
mvn -f parc/pom.xml clean package
mvn -f locations/pom.xml clean package
cd frontend && npm ci && cd ..
```

`npm ci` **et non** `npm install`.
`npm ci` reconstruit exactement l'arbre décrit par `package-lock.json`.

---

## 6. Démarrer

Il faut respecter l'ordre suivant car le service des locations appelle celui du parc.

```
# terminal 1 — le parc
node scripts/demarrer.mjs parc

# terminal 2 — les locations
node scripts/demarrer.mjs locations

# terminal 3 — l'interface web
cd frontend && npm start
```

Puis **http://localhost:4200**. `Ctrl-C` arrête chaque processus.

Tout argument supplémentaire passé à `demarrer.mjs` est transmis **tel quel** à la JVM, avant `-jar` :

```
node scripts/demarrer.mjs parc -Dparc.consolidation-ms=1200
```

Sous macOS, Linux et Git Bash, `sh scripts/demarrer.sh parc` fait la même chose.

---

## 7. Exercer l'application

Les scénarios et les contrôles viennent de la ressource **« TP3 — Scénarios et données de validation »** ; une fois `resources.zip` extraite (voir §0), ils sont dans `resources/`, et tout se lance depuis la racine :

```
node resources/scenarios.mjs              les sept scenarios, et leurs durées
node resources/verifier-fonctionnel.mjs   21 contrôles du socle fonctionnel
node resources/verifier-confidentialite.mjs   la sentinelle
```

`verifier-fonctionnel.mjs` s'appuie sur l'état **initial** du parc, donc lancez-le sur deux services fraîchement démarrés.
C'est aussi le contrôle à relancer **après** avoir instrumenté : instrumenter ne doit rien changer au comportement.
Les valeurs attendues sont dans `resources/ATTENDU.md`.

---

## 7 bis. Observabilité : traces et corrélation (partie B)

Versions : agent Java OpenTelemetry 2.32.0, Collector 0.162.0, Jaeger 2.22.0 (images fixées dans `observabilite/docker-compose.yml`).
Pour le frontend il faut Node 22.12+ ou 24, Angular 21 refuse Node 23.

Lancement depuis la racine :

```
# Collector (4317 gRPC, 4318 HTTP) et Jaeger (16686)
docker compose -f observabilite/docker-compose.yml up -d

# l'agent Java, une seule fois (il est pas versionné)
node resources/telecharger-agent.mjs

# les services, l'agent est attaché tout seul s'il est à la racine
node scripts/demarrer.mjs parc
node scripts/demarrer.mjs locations

# le frontend (service velos-frontend)
cd frontend && npm start
```

Quand l'agent est là, `demarrer.mjs` affiche `agent OpenTelemetry attache : -Dotel.service.name=velos-...`.
Pour lancer une JVM sans agent : `TP3_SANS_AGENT=1 node scripts/demarrer.mjs parc`.

Où regarder :

| Quoi | Où |
| --- | --- |
| traces | http://localhost:16686 (Jaeger) ou `node examples/lire-trace.mjs --service velos-frontend` |
| journaux des services | `journaux/parc.log` et `journaux/locations.log` (JSON ECS avec `trace_id` et `span_id`) |
| journal du navigateur | console des devtools (`geste.reussi` / `geste.echoue` avec `trace_id`) |
| ce que reçoit le Collector | `docker compose -f observabilite/docker-compose.yml logs -f collector` |
| relier une ligne de journal à sa trace | `node examples/relier-journal-trace.mjs --journal journaux/locations.log --trace <TraceId>` |

Pour rejouer les preuves (services lancés) :

```
node scripts/montrer.mjs nominal     # une location et sa ligne de journal
node scripts/montrer.mjs correlation # ligne de journal + span, meme TraceId et SpanId
node scripts/montrer.mjs lent        # le rapport, où passe le temps (Q1)
node scripts/montrer.mjs echec       # location refusée, journal et span en erreur (Q2)
node scripts/montrer.mjs propagation <TraceId>   # frontières de processus (B3)
node scripts/repondre-q3.mjs         # Q3 : locations ouvertes, stations, montants (depuis le journal)
```

Les diagnostics de la partie C2, avec leurs TraceId et leurs durées, sont dans `preuves/diagnostics/`
(`q1-lenteur.md`, `q2-echec.md`, `q3-telemetrie.md`). `montrer.mjs lent` et `montrer.mjs echec` refont
les mêmes mesures sur une nouvelle trace.

Pour tout arrêter : `docker compose -f observabilite/docker-compose.yml down`.

---

## 7 ter. Scénarios ajoutés (partie C1)

Trois scénarios en plus des sept fournis, dans `scripts/scenarios-plus.mjs`.
Chacun affiche son statut, sa durée, son **but** et le **signal** où regarder.
Sorties obtenues : `preuves/scenarios/c1-scenarios-plus.txt` et `preuves/traces/c1-*.txt`.

| Scénario | But d'observation | Signal |
| --- | --- | --- |
| `double-restitution` | un 409 qui vient de locations, pas du parc (à comparer au scénario 3) | journal `location.echec origine=locations`, trace sans span `velos-parc` |
| `rapport-lent` | si la consolidation est la cause, la passer à 1200 ms allonge `rotation.consolider` et rien d'autre | trace du rapport : `rotation.consolider` contre le `SELECT` |
| `parc-arrete` | même 503 que ST-PEYROU vu du navigateur, mais une vraie panne | journal `ERROR` avec pile, span client `POST` en erreur sans span `velos-parc` |

Procédure exacte (Collector et Jaeger lancés, voir §7 bis) :

```
# 1. double-restitution : services lancés normalement
node scripts/demarrer.mjs parc
node scripts/demarrer.mjs locations
node scripts/scenarios-plus.mjs double-restitution

# 2. rapport-lent : relancer le parc (Ctrl-C) avec une consolidation plus longue
node scripts/demarrer.mjs parc -Dparc.consolidation-ms=1200
node scripts/scenarios-plus.mjs rapport-lent

# 3. parc-arrete : Ctrl-C sur le parc, laisser locations tourner
node scripts/scenarios-plus.mjs parc-arrete
```

Pour lire la trace d'un scénario : prendre le `trace_id` de la ligne `location.echec` dans
`journaux/locations.log`, puis `node examples/lire-trace.mjs --trace <TraceId>`.
Pour `rapport-lent` : `node examples/lire-trace.mjs --service velos-locations`.

---

## 7 quater. Valider (partie C3)

Sur des services **fraîchement démarrés** avec l'agent, Collector et Jaeger lancés (§ 7 bis) :

```
node resources/verifier-fonctionnel.mjs                     # 21 contrôles OK
node resources/scenarios.mjs                                # les 7 scénarios
node resources/verifier-confidentialite.mjs --journaux journaux   # sentinelle : journaux ET spans de Jaeger
```

Avant la sentinelle, supprimez `parc/journaux/` et `locations/journaux/` : ils sont créés par les tests Maven
(`ApplicationTest`) et mélangeraient journaux de test et d'exécution.
Pour que la sentinelle lise aussi le journal du navigateur, copiez la console des devtools dans
`journaux/frontend-console.log`.

| Point de contrôle | Comment le vérifier |
| --- | --- |
| A2 : un jalon métier, une seule fois, champs typés | `grep location.ouverte journaux/locations.log` après un scénario 2 |
| A3 / C3 : rien de sensible ne sort | sentinelle « OK : 6 source(s) » (3 journaux, 3 services dans Jaeger) |
| B1 : deux services, une trentaine de spans sans code | Jaeger, service `velos-locations`, trace d'une restitution |
| B3 : un seul TraceId du clic au SQL | cliquer « Louer » dans le frontal, puis `node scripts/montrer.mjs propagation <TraceId>` |
| B4 : même TraceId et SpanId journal ↔ span | `node scripts/montrer.mjs correlation` |
| C2 : diagnostics | `node scripts/montrer.mjs lent`, `node scripts/montrer.mjs echec`, `node scripts/repondre-q3.mjs` |

Sorties obtenues lors de notre validation : `preuves/validation/c3-validation.txt`.

---

## 8. Tests

```
mvn -f parc/pom.xml test            9 tests
mvn -f locations/pom.xml test      15 tests
cd frontend && npm test            15 tests
```

`cd frontend && npx ng test --watch=false` lance les tests du frontal une fois, sans rester en surveillance.

Les tests des services ne demandent ni réseau ni base externe.
`ServiceLocationsTest` n'utilise même pas Spring : le parc y est remplacé par un double de quelques lignes, et l'horloge par une horloge à pas fixe.

---

## 9. Ce que vous pouvez modifier

**Tout**, sauf le comportement fonctionnel.
Les 21 contrôles de `verifier-fonctionnel.mjs` doivent continuer à passer, et les tests fournis aussi.
Si vous jugez qu'une modification fonctionnelle est nécessaire, c'est peut-être vrai, mais il faut alors le justifier.

---

## 10. Problèmes courants

### `Cannot read properties of null (reading 'edgesOut')`
Ce message vient du résolveur de npm 10.9.3 : il tombe en résolvant l'ensemble des dépendances de pair de `vitest`.

Le projet livre un **`.npmrc`** qui active le mode de résolution *hérité* (`legacy-peer-deps=true`), et c'est dans ce mode que `package-lock.json` a été produit.
`npm ci` (comme `npm install`) fonctionnent donc **tels quels**, à condition de les lancer depuis `frontend/`, là où ce fichier se trouve.

Si vous supprimez `.npmrc`, `npm ci` refusera le verrou (« *can only install packages when your package.json and package-lock.json are in sync* »).

### Le premier `npm test` échoue en 60 s, sans exécuter un seul test

```
Error: [vitest-pool]: Failed to start forks worker for test files ...spec.ts
Caused by: Error: [vitest-pool-runner]: Timeout waiting for worker to respond
 Test Files  no tests     Duration  60.09s
```

Ce n'est pas vos tests qui échouent, mais c'est plutôt le **lanceur** (*runner*) qui n'arrive même pas à démarrer.
Lors du premier lancement, `ng test` build l'application (environ 20 secondes), puis Vitest tente d'ouvrir un processus par fichier de test.
Comme le dossier `node_modules` vient d'être écrit, votre antivirus est souvent en train de l'analyser, ce qui ralentit considérablement l'opération.
Vitest finit par abandonner au bout de 60 secondes ; il s'agit d'une limite fixe du paquet qu'aucune option de configuration ne permet de modifier.

**Relancez simplement `npm test`.**
La deuxième exécution profitera d'un cache chaud et se terminera en quelques secondes.
Si le problème persiste à chaque premier lancement, travaillez depuis un chemin de dossier plus court (voir ci-dessous).

### Le port 8080 ou 8081 est déjà occupé

`demarrer.mjs` refuse de démarrer plutôt que de laisser deux JVM se disputer le port.

Sous Windows :

```
netstat -ano | findstr :8080
taskkill /F /PID <le PID affiché>
```

### `mounts denied` au lancement du Collector (Docker Desktop)

```
Error response from daemon: mounts denied: The path …/observabilite/otel-collector-config.yaml is not shared from the host
```

Docker Desktop ne monte que les dossiers qu'il partage (par défaut le dossier personnel, pas `/tmp`).
Placez le projet sous votre dossier personnel, ou ajoutez son dossier dans Settings → Resources → File Sharing.
Jaeger démarre quand même, mais sans Collector aucune trace n'arrive.

### `npm ci` échoue avec `EACCES: permission denied, unlink …`

`frontend/node_modules/` appartient à `root`, après une installation lancée avec `sudo`.
Ne lancez **jamais** `npm` avec `sudo` ; rendez le dossier à votre utilisateur, puis relancez :

```
sudo chown -R "$USER":"$USER" frontend/node_modules frontend/.angular
cd frontend && npm ci
```

### Deux traces au lieu d'une (navigateur et service sans lien)

Le navigateur n'envoie `traceparent` que si le service des locations l'autorise dans sa réponse CORS
(`ConfigurationCors` : `traceparent`, `tracestate`). Sans cela, aucune erreur ne s'affiche, mais le span
`POST /locations` devient la racine d'une seconde trace. Vérifiez aussi que le frontal a été relancé après une
modification de `core/observabilite/`.

### Aucun span du frontal dans Jaeger

Le navigateur envoie au Collector sur `http://localhost:4318` : le Collector doit être lancé **avant** les gestes (les spans envoyés sans Collector sont perdus),
et l'origine `http://localhost:4200` est la seule autorisée (`otel-collector-config.yaml`).

### Les accents sont remplacés par des caractères bizarres
Les scripts de démarrage imposent déjà `-Dfile.encoding=UTF-8`.
Si vous lancez `java -jar` à la main sous Windows, ajoutez-le, ainsi que `-Dsun.stdout.encoding=UTF-8`.

### Sous Windows, travaillez depuis un chemin court

Extrayez l'archive dans un dossier comme `C:\tp3`.
Les chemins de `node_modules/` et de `target/` sont profonds, et la limite historique de 260 caractères de Windows est vite atteinte.
Les symptômes sont alors déroutants et sans rapport apparent avec la cause.

### Le navigateur n'affiche rien, ou « injoignable »
Les deux services dorsaux doivent écouter **avant** que la page ne charge.
L'interface distingue et affiche trois catégories d'échec : `injoignable` (personne n'a répondu), `refus-du-service` (le service a
répondu, et il a dit non) et `inattendu`.
La première se corrige en démarrant le service ; la deuxième se lit dans le message.

---

## 10 bis. Bonus traité : D2, faire travailler le Collector

Le Collector retire les spans JDBC (feuilles de l'arbre, en double avec Spring Data et Hibernate), **sauf** ceux en
erreur ou de plus de 5 ms : processeur `filter/doublons-orm` dans `observabilite/otel-collector-config.yaml`.
Un second pipeline (`traces/brut`) écrit tout ce qui arrive, sans filtre, dans `observabilite/brut/traces.jsonl`
(ignoré par Git), pour comparer avant et après sur la **même** trace :

```
# chaîne et services lancés, un geste « louer » cliqué dans le frontal
node scripts/comparer-collector.mjs <TraceId>
```

Sur notre geste « louer » à ST-COMEDIE (trace `38a78ab1…`) : `avant le Collector : 60 spans`, `dans Jaeger : 44 spans`, `retirés : 16`, `orphelins dans Jaeger : 0`.
Résultats et analyse (gains, pertes) : `preuves/collector/d2-avant-apres.txt` et `rapport/d2-collector.md`.
Les bonus D1, D3 et D4 n'ont pas été traités.

---

## 11. Arborescence

```
velos-tp3/
|-- parc/                 service du parc (port 8081)
|   `-- src/main/java/hai913i/tp3/parc/
|-- locations/            service des locations (port 8080)
|   `-- src/main/java/hai913i/tp3/locations/
|-- frontend/             interface web Angular (port 4200)
|   `-- src/app/
|-- scripts/
|   |-- demarrer.mjs      demarre un service, au premier plan (agent attache s'il est present)
|   |-- lib.mjs           fonctions communes, options de l'agent
|   |-- scenarios-plus.mjs  les 3 scenarios ajoutes (C1)
|   |-- montrer.mjs       rejoue les preuves (nominal, correlation, lent, echec, propagation)
|   |-- repondre-q3.mjs   repond a Q3 depuis le journal
|   `-- comparer-collector.mjs  avant / apres le Collector (D2)
|-- observabilite/       docker-compose.yml, otel-collector-config.yaml (Collector + Jaeger)
|-- journaux/            journaux ECS des services (crees au lancement, ignores par Git)
|-- preuves/             traces, correlation, diagnostics C2, scenarios, validation, D2
|-- rapport/             brouillons du compte-rendu (partie B, non-collecte, D2)
|-- resources/            (resources.zip) scenarios, controles, sentinelle, agent
|-- examples/             (examples.zip)  micro-exemple Java, deux lecteurs
|-- package.json          trois raccourcis : npm run parc, npm run locations, npm run frontend
`-- .gitignore
```

`resources/` et `examples/` viennent des deux autres archives (voir §0) ;
`starter.zip` ne les contient pas.
