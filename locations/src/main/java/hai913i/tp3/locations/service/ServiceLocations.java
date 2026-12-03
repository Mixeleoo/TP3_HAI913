package hai913i.tp3.locations.service;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.List;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.Tracer;
import io.opentelemetry.context.Scope;

import hai913i.tp3.locations.depot.LocationDepot;
import hai913i.tp3.locations.domaine.Location;
import hai913i.tp3.locations.domaine.Tarif;
import hai913i.tp3.locations.parc.MouvementDistant;
import hai913i.tp3.locations.parc.ParcDistant;
import hai913i.tp3.locations.parc.StationDistante;

/**
 * Les règles de la location.
 *
 * <p>C'est la couche qui porte les décisions du métier :
 * qui a le droit de louer, quel vélo sort, combien coûte un trajet.
 * Elle s'appuie sur trois collaborateurs :
 * le registre des locations,
 * le parc (derrière un port, {@link ParcDistant})
 * et une horloge.</p>
 *
 * <p>Elle ignore qu'il existe un protocole HTTP.
 * Elle rend des objets du métier ou lève une faute du métier.</p>
 */
@Service
public class ServiceLocations {

    private static final Logger log = LoggerFactory.getLogger(ServiceLocations.class);

    private final LocationDepot depot;
    private final ParcDistant parc;
    private final Abonnes abonnes;
    private final Clock horloge;
    private final Tracer tracer;

    @Autowired
    ServiceLocations(LocationDepot depot, ParcDistant parc, Abonnes abonnes, Clock horloge,
                     Tracer tracer) {
        this.depot = depot;
        this.parc = parc;
        this.abonnes = abonnes;
        this.horloge = horloge;
        this.tracer = tracer;
    }

    // garde pour ServiceLocationsTest (tracer no-op)
    ServiceLocations(LocationDepot depot, ParcDistant parc, Abonnes abonnes, Clock horloge) {
        this(depot, parc, abonnes, horloge,
             OpenTelemetry.noop().getTracer("hai913i.tp3.locations"));
    }

    /** Les stations, telles que le parc les décrit. */
    public List<StationDistante> stations() {
        return parc.stations();
    }

    public List<Location> locations() {
        return depot.toutes();
    }

    public Location location(String reference) {
        return depot.parReference(reference)
                .orElseThrow(() -> new LocationIntrouvable(reference));
    }

    /**
     * Ouvre une location.
     * Vérifie l'abonné, fait retirer un vélo par le parc,
     * et enregistre le départ.
     *
     * <p>Le mot de passe sert à {@link Abonnes#verifier} et s'arrête là.
     * De l'adresse, seul le domaine est conservé.</p>
     *
     * <p>B2 (Q2, Q3) : span location.ouvrir qui regroupe le POST, l'appel au
     * parc et l'INSERT. En cas d'échec location.etape dit où ça s'est arrêté.
     * Le log location.ouverte est dans le span pour avoir le meme trace_id (B4).</p>
     *
     * @throws AbonneRefuse l'abonné n'a pas été reconnu
     */
    public Location ouvrir(String codeStation, String courriel, String motDePasse) {
        Span span = tracer.spanBuilder("location.ouvrir").startSpan();
        String etape = "verification-abonne";
        // catch dans le scope pour que le span soit encore courant
        try (Scope ignore = span.makeCurrent()) {
            span.setAttribute("location.station_depart", codeStation);
            String domaine = abonnes.verifier(courriel, motDePasse);
            span.setAttribute("abonne.domaine", domaine);

            etape = "retrait-parc";
            MouvementDistant mouvement = parc.retirer(codeStation);
            span.addEvent("velo.retire", Attributes.of(
                    AttributeKey.stringKey("location.velo"), mouvement.identifiantVelo()));

            etape = "enregistrement";
            Location ouverte = depot.ouvrir(mouvement.identifiantVelo(), codeStation,
                                            horloge.instant(), domaine);
            span.setAttribute("location.reference", ouverte.reference());
            log.atInfo()
            .addKeyValue("reference", ouverte.reference())
            .addKeyValue("station", ouverte.codeDepart())
            .addKeyValue("domaine", ouverte.domaineAbonne())
            .log("location.ouverte");
            return ouverte;
        } catch (RuntimeException faute) {
            span.setAttribute("location.etape", etape);
            span.setAttribute("error.type", faute.getClass().getSimpleName());
            span.setStatus(StatusCode.ERROR, faute.getClass().getSimpleName());
            span.recordException(faute);
            throw faute;
        } finally {
            span.end();
        }
    }

    /**
     * Clôture une location.
     * Fait déposer le vélo par le parc,
     * puis calcule la durée et le montant.
     *
     * @throws LocationIntrouvable    la référence est inconnue
     * @throws LocationDejaCloturee   le vélo a déjà été rendu
     */
    public Location restituer(String reference, String codeStation) {
        Location location = location(reference);
        if (!location.enCours()) {
            throw new LocationDejaCloturee(reference);
        }
        parc.deposer(codeStation, location.identifiantVelo());
        Instant fin = horloge.instant();
        int duree = Tarif.dureeMinutes(location.debut(), fin);
        BigDecimal montant = Tarif.montant(duree);
        Location cloturee = depot.cloturer(reference, codeStation, fin, duree, montant);
        log.atInfo()
        .addKeyValue("reference", cloturee.reference())
        .addKeyValue("station_depart", cloturee.codeDepart())
        .addKeyValue("station_arrivee", cloturee.codeArrivee())
        .addKeyValue("duree_minutes", cloturee.dureeMinutes())
        .addKeyValue("montant", cloturee.montant())
        .addKeyValue("domaine", cloturee.domaineAbonne())
        .log("location.cloturee");
        return cloturee;
    }

    /**
     * Établit le rapport d'exploitation d'une location.
     *
     * <p>Pour cela, il faut une donnée que seul le parc sait calculer,
     * mais la calculer prend du temps.
     * C'est l'opération dont l'exploitation se plaint.</p>
     *
     * @throws LocationIntrouvable la référence est inconnue
     */
    public Rapport rapport(String reference) {
        Location location = location(reference);
        int indice = parc.indiceRotation(location.codeDepart());
        int locationsDepuis = depot.comptePourDepart(location.codeDepart());
        return new Rapport(reference, location.codeDepart(), indice, locationsDepuis);
    }
}