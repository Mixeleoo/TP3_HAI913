/**
 * Point d'entree unique pour les traces dans l'appli. N'importe que
 * @opentelemetry/api : sans SDK (dans les tests par ex) les spans sont no-op.
 */
import { Injectable } from '@angular/core';
import {
  Attributes,
  context,
  isSpanContextValid,
  Span,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';

export interface Geste {
  /** TraceId du geste, ou chaîne vide sans télémétrie. */
  readonly traceId: string;

  // Le contexte est perdu apres un await dans le navigateur, donc pour
  // louer (3 requetes) les 2 dernieres partaient sans parent. On remet le
  // contexte du geste a chaque appel.
  dans<T>(travail: () => T): T;

  echouer(categorie: string, statut: number | null): void;
}

@Injectable({ providedIn: 'root' })
export class Observabilite {
  /** Un span par geste utilisateur (et pas par requete fetch). */
  async geste<T>(
    nom: string,
    attributs: Attributes,
    travail: (geste: Geste) => Promise<T>,
  ): Promise<T> {
    const span: Span = trace.getTracer('velos-frontend').startSpan(nom, { attributes: attributs });
    const contexteDuGeste = trace.setSpan(context.active(), span);
    const identite = span.spanContext();
    const geste: Geste = {
      // a lire maintenant, apres un await on l'a plus
      traceId: isSpanContextValid(identite) ? identite.traceId : '',
      dans: (t) => context.with(contexteDuGeste, t),
      echouer: (categorie, statut) => {
        span.setAttribute('geste.echec.categorie', categorie);
        if (statut !== null) {
          span.setAttribute('http.response.status_code', statut);
        }
        span.setStatus({ code: SpanStatusCode.ERROR, message: categorie });
      },
    };
    try {
      return await geste.dans(() => travail(geste));
    } finally {
      span.end();
    }
  }
}
