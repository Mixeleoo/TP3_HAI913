package hai913i.tp3.parc.configuration;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.trace.Tracer;

/** Tracer injecté dans ServiceParc (no-op si l'agent n'est pas là). */
@Configuration
public class ConfigurationTelemetrie {

    @Bean
    Tracer tracerParc() {
        return GlobalOpenTelemetry.getTracer("hai913i.tp3.parc", "1.0.0");
    }
}
