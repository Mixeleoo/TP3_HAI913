/**
 * Init de la telemetrie cote navigateur (B3).
 * Seul fichier qui importe le SDK et l'instrumentation fetch, qui sont encore
 * experimentaux. Le reste de l'appli passe par observabilite.ts (api stable).
 * On n'envoie que des traces : les logs OTLP en JS sont pas encore stables
 * (on log dans la console avec le trace_id, cf journal.ts) et on a pas besoin
 * de metriques.
 */
import { inject, Injectable } from '@angular/core';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { WebTracerProvider } from '@opentelemetry/sdk-trace-web';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { FetchInstrumentation } from '@opentelemetry/browser-instrumentation/experimental/fetch';

import { CONFIGURATION } from '../configuration';

@Injectable({ providedIn: 'root' })
export class DemarrageTelemetrie {
  private readonly configuration = inject(CONFIGURATION);
  private demarre = false;

  // appele par provideAppInitializer, donc avant le premier fetch
  demarrer(): void {
    if (this.demarre) {
      return;
    }
    this.demarre = true;

    const fournisseur = new WebTracerProvider({
      resource: resourceFromAttributes({
        [ATTR_SERVICE_NAME]: this.configuration.nomService,
        [ATTR_SERVICE_VERSION]: this.configuration.versionService,
      }),
      spanProcessors: [
        new BatchSpanProcessor(
          new OTLPTraceExporter({ url: this.configuration.urlCollecteurOtlp }),
          { scheduledDelayMillis: 500 },
        ),
      ],
    });
    fournisseur.register();

    registerInstrumentations({
      tracerProvider: fournisseur,
      instrumentations: [
        new FetchInstrumentation({
          // sinon chaque envoi au collector cree lui meme une trace
          ignoreUrls: [new RegExp('^' + this.configuration.urlCollecteurOtlp)],
          // traceparent n'est pas envoye vers une autre origine (8080) sans ca
          propagateTraceHeaderCorsUrls: [new RegExp('^' + this.configuration.urlLocations)],
        }),
      ],
    });
  }
}
