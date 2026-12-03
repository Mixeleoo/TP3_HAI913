package hai913i.tp3.locations.configuration;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.trace.Tracer;

/**
 * Pour avoir le tracer par injection dans ServiceLocations.
 */
@Configuration
public class ConfigurationTelemetrie {

    @Bean
    Tracer tracerLocations() {
        return GlobalOpenTelemetry.getTracer("hai913i.tp3.locations", "1.0.0");
    }
}
