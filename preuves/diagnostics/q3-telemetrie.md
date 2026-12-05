# C2 / Q3 : combien de locations ouvertes, depuis quelles stations, pour quels montants ?

Aucune instrumentation automatique ne sait ce qu'est une « location ». La réponse vient des deux jalons
métier écrits en A2 dans `journaux/locations.log` : `location.ouverte` (`reference`, `station`, `domaine`) et
`location.cloturee` (`station_depart`, `station_arrivee`, `duree_minutes` et `montant` en nombres JSON).

`node scripts/repondre-q3.mjs` sur les journaux du 2026-12-05 (gestes du frontal + 7 scénarios + C1) :

```
locations ouvertes depuis le début du journal : 4
  par station de départ : { 'ST-COMEDIE': 2, 'ST-MOSSON': 1, 'ST-ARCEAUX': 1 }
  par domaine           : { 'etu.umontpellier.fr': 4 }
encore en cours : 2 (L-0001@ST-COMEDIE, L-0004@ST-ARCEAUX)
clôturées : 2
  L-0002 ST-COMEDIE -> ST-ARCEAUX 1 min 1.05 €
  L-0003 ST-MOSSON -> ST-TRIOLET 1 min 1.05 €
montant total facturé : 2.10 €
```

Contrôle : `GET /locations` renvoie au même moment L-0001 et L-0004 `EN_COURS`, L-0002 et L-0003 `CLOTUREE`
à 1,05 €. La télémétrie donne la même réponse que le service, sans l'interroger.

## Ce à quoi notre télémétrie permet de répondre

| Question | Signal |
| --- | --- |
| combien de locations ouvertes, en cours, clôturées | jalons du journal, joints par (processus, référence) |
| depuis quelles stations, vers quelles stations | `station`, `station_depart`, `station_arrivee` |
| pour quels montants, quelles durées | `montant`, `duree_minutes` (nombres, donc agrégeables) |
| depuis quels établissements | `domaine` (seule partie de l'adresse émise, A3) |
| le détail d'une ouverture précise | span `location.ouvrir` (station, domaine, référence) et `trace_id` du jalon |

## Ce à quoi elle ne permet pas de répondre

- **Qui** a loué : décision de minimisation (A3). Ni adresse ni identifiant de personne, seulement le domaine.
- **Le montant d'une location en cours** : il n'existe qu'à la clôture.
- **Les refus par station** : `location.echec` ne porte la station que dans le texte de `detail` (choix A2).
  Compter les refus à ST-PEYROU obligerait à analyser du texte libre.
- **L'historique au-delà d'une exécution**, sans précaution : les références repartent à `L-0001` à chaque
  démarrage (base en mémoire) alors que le fichier s'allonge. Le script fait la jointure sur `process.pid`.
- **Une réponse en continu ou agrégée dans le temps** : pas de métrique. Il faut relire le fichier, et Jaeger
  conserve des traces individuelles, qu'il ne sait pas sommer. Le montant n'est d'ailleurs sur aucun span
  (`restituer` n'a pas de span manuel), il n'est que dans le journal.
- **Ce que fait le navigateur, a posteriori** : `geste.reussi` / `geste.echoue` restent dans la console du
  navigateur et ne sont collectés nulle part. Seuls les spans du frontal atteignent le Collector.
