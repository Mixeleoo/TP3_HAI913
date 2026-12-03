/**
 * Le journal du navigateur : un nom d'événement stable et des champs typés.
 *
 * Les champs sont choisis un à un par l'appelant ;
 * on n'y passe jamais un objet entier (une demande de location porte un mot de passe).
 *
 * B4 : ici pas d'agent pour mettre le trace_id, l'appelant passe celui du
 * geste (vide sans télémétrie, et alors on l'écrit pas).
 */
export type Niveau = 'info' | 'warn' | 'error';

export function journaliser(
  niveau: Niveau,
  evenement: string,
  champs: Record<string, unknown>,
  traceId = '',
): void {
  console[niveau](evenement, {
    evenement,
    niveau,
    horodatage: new Date().toISOString(),
    ...champs,
    ...(traceId ? { trace_id: traceId } : {}),
  });
}
