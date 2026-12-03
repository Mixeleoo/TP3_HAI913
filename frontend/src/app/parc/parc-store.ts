/**
 * L'état de l'application et ses quatre gestes.
 *
 * <p>C'est la couche application du navigateur.
 * Elle sait ce que l'utilisateur veut faire,
 * enchaîne les appels au service dorsal,
 * et traduit le résultat en état affichable.
 * Elle ne connaît pas le DOM.</p>
 *
 * <p>Les composants ne font qu'afficher ce qu'elle expose et appeler ses
 * méthodes ; aucun composant n'appelle {@link ParcApi} directement.</p>
 */
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';

import { journaliser } from '../core/journal';
import { Geste, Observabilite } from '../core/observabilite/observabilite';
import { Echec, echecDepuis } from './parc-errors';
import { ParcApi } from './parc-api';
import { Location, Rapport, Station } from './parc-models';

export type Resultat =
  | { readonly etat: 'vide' }
  | { readonly etat: 'succes'; readonly message: string }
  | { readonly etat: 'echec'; readonly echec: Echec };

@Injectable({ providedIn: 'root' })
export class ParcStore {
  private readonly api = inject(ParcApi);
  private readonly observabilite = inject(Observabilite);

  private readonly _stations = signal<readonly Station[]>([]);
  private readonly _locations = signal<readonly Location[]>([]);
  private readonly _rapport = signal<Rapport | null>(null);
  private readonly _resultat = signal<Resultat>({ etat: 'vide' });
  private readonly _enCours = signal(false);

  readonly stations = this._stations.asReadonly();
  readonly locations = this._locations.asReadonly();
  readonly rapport = this._rapport.asReadonly();
  readonly resultat = this._resultat.asReadonly();
  readonly enCours = this._enCours.asReadonly();

  readonly locationsEnCours = computed(() =>
    this._locations().filter((l) => l.etat === 'EN_COURS'),
  );

  // Les quatre gestes

  /** Charge les stations, puis les locations (l'état initial de la page). */
  rafraichir(): Promise<void> {
    return this.geste('consulter', {}, async (g) => {
      const stations = await this.appeler(g, this.api.stations());
      const locations = await this.appeler(g, this.api.locations());
      this._stations.set(stations);
      this._locations.set(locations);
      const louables = stations.filter((s) => s.louable).length;
      return `${stations.length} stations, dont ${louables} louables`;
    });
  }

  louer(codeStation: string): Promise<void> {
    return this.geste('louer', { 'location.station_depart': codeStation }, async (g) => {
      const location = await this.appeler(g, this.api.ouvrir(codeStation));
      await this.recharger(g);
      return `location ${location.reference} ouverte : vélo ${location.identifiantVelo}`;
    });
  }

  rendre(reference: string, codeStation: string): Promise<void> {
    return this.geste('rendre', { 'location.station_arrivee': codeStation }, async (g) => {
      const location = await this.appeler(g, this.api.restituer(reference, codeStation));
      await this.recharger(g);
      return (
        `location ${location.reference} clôturée : ${location.dureeMinutes} min, ` +
        `${location.montant} €`
      );
    });
  }

  /** Le geste long. */
  voirRapport(reference: string): Promise<void> {
    return this.geste('voir-rapport', {}, async (g) => {
      const rapport = await this.appeler(g, this.api.rapport(reference));
      this._rapport.set(rapport);
      return `rapport de ${rapport.reference} établi`;
    });
  }

  // l'enveloppe

  /**
   * Un geste de l'utilisateur générant un état d'attente d'un travail, un résultat,
   * et éventuellement un échec traduit.
   *
   * <p>Chaque geste est un span geste.nom, racine de la trace (B2, B3), et
   * les logs portent son TraceId (B4).</p>
   */
  private geste(
    nom: string,
    attributs: Record<string, string>,
    travail: (g: Geste) => Promise<string>,
  ): Promise<void> {
    return this.observabilite.geste(`geste.${nom}`, attributs, async (g) => {
      this._enCours.set(true);
      this._resultat.set({ etat: 'vide' });
      const debut = performance.now();
      const duree = () => Math.round(performance.now() - debut);
      try {
        this._resultat.set({ etat: 'succes', message: await travail(g) });
        journaliser('info', 'geste.reussi', { geste: nom, duree_ms: duree() }, g.traceId);
      } catch (cause) {
        const echec = echecDepuis(cause);
        this._resultat.set({ etat: 'echec', echec });
        g.echouer(echec.categorie, echec.statut ?? null);
        journaliser(
          echec.categorie === 'refus-du-service' ? 'warn' : 'error',
          'geste.echoue',
          {
            geste: nom,
            duree_ms: duree(),
            categorie: echec.categorie,
            statut: echec.statut ?? null,
            detail: echec.message,
          },
          g.traceId,
        );
      } finally {
        this._enCours.set(false);
      }
    });
  }

  /** Recharge stations et locations après un geste qui les modifie. */
  private async recharger(g: Geste): Promise<void> {
    this._stations.set(await this.appeler(g, this.api.stations()));
    this._locations.set(await this.appeler(g, this.api.locations()));
  }

  // dans le contexte du geste, sinon apres un await le fetch a plus de parent
  private appeler<T>(g: Geste, source: Observable<T>): Promise<T> {
    return g.dans(() => firstValueFrom(source));
  }
}
