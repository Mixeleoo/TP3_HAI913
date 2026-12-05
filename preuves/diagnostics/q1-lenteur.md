# C2 / Q1 : le rapport d'exploitation est lent, où passe le temps ?

Geste « voir le rapport » de `L-0001` (station ST-COMEDIE), cliqué dans le frontal, 2026-12-05.
**TraceId `d5de19344fc0a59f169d78d590b56931`**, 20 spans, 3 services (`preuves/traces/c2-q1-voir-rapport.txt`).
Journal du navigateur, même TraceId : `geste.reussi geste=voir-rapport duree_ms=521`.

## Répartition des 521,0 ms (durées des spans)

| Part | Service | Couche | Durée | Part du total |
| --- | --- | --- | --- | --- |
| attente de consolidation (événement `consolidation.commencee` → fin de `rotation.consolider`) | velos-parc | service (`ServiceParc.indiceRotation`) | 500,3 ms | **96,0 %** |
| `rotation.consolider` avant l'attente (dont lectures JPA 2,1 ms) | velos-parc | service + dépôt JPA | 2,4 ms | 0,5 % |
| `GET /stations/{code}/indice-rotation` hors consolidation | velos-parc | HTTP (Tomcat, Spring MVC) | 2,8 ms | 0,5 % |
| appel HTTP locations → parc (span client `GET` − span serveur) | velos-locations | client HTTP | 2,1 ms | 0,4 % |
| `GET /locations/{reference}/rapport` hors appel au parc (dont JPA 4,6 ms) | velos-locations | HTTP + dépôt JPA | 9,7 ms | 1,9 % |
| navigateur et réseau (`geste.voir-rapport` − span serveur) | velos-frontend | navigateur | 3,7 ms | 0,7 % |

Le SQL réellement envoyé à H2 (les 4 spans `SELECT` les plus bas) cumule **0,9 ms** (0,2 %).

## Conclusion

96 % du temps est passé dans **`velos-parc`**, dans la **couche service**, pendant l'attente fixe de
la consolidation de `ServiceParc.indiceRotation` (span `rotation.consolider`, événement
`consolidation.commencee` avec `parc.consolidation.duree_prevue_ms=500`). Ce n'est ni la base (0,9 ms) ni le
réseau (≈ 2 ms par saut). La lenteur est perçue dans `locations`, mais sa cause est dans **l'autre processus**.
Preuve causale (C1, `rapport-lent`) : avec `parc.consolidation-ms=1200`, `rotation.consolider` passe de 524,5 à
1228,2 ms et `SELECT parc.velo` reste à 0,2 ms (traces `4ae4a365…` / `1818e1b4…`).
Piste : mettre l'indice en cache ou le calculer en tâche de fond, et non ajouter des index SQL.

## Premier rapport après démarrage (à froid) : « c'est la base » ?

Trace `e73bfdbe930b6d417db53f0792163fe9` : 609,3 ms, dont `rotation.consolider` 527,4 ms, mais aussi
`LocationJpa.countByCodeDepart` **42,3 ms**, contre 3,2 ms à chaud. Son `SELECT locations.location` ne dure que
1,3 ms : les 41 ms restantes sont passées dans Spring Data / Hibernate, hors de la base. La base n'est donc pas
en cause. L'écart disparaît au second appel : coût de premier appel (probablement la préparation de la requête
dérivée, hypothèse qu'aucun span ne détaille).

## Ce que l'instrumentation automatique a appris, et ce qu'elle ne pouvait pas apprendre

Trace « agent seul » de la partie B (`86a73b5c65ffb1c8ba13620ce505d27e`, `preuves/traces/b1-rapport-zero-code-seul.txt`) :
- **appris** : le temps est dans `velos-parc`, sous `GET /stations/{code}/indice-rotation` (547,1 ms), grâce à
  la propagation `traceparent` ; le SQL du parc (≈ 0,3 ms) et le réseau sont mis hors de cause ;
- **pas appris** : les enfants de ce span n'expliquent que 5,1 ms ; **542 ms restent sans nom**. Un
  `Thread.sleep` n'est ni du HTTP ni du SQL, l'agent ne peut pas le voir. Seul le span manuel
  `rotation.consolider` et son événement disent *quoi* (la consolidation) et *combien était prévu* (500 ms).
