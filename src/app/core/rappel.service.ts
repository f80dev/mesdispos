import { Injectable, signal } from '@angular/core';

/**
 * Choix proposé par la fenêtre d'avertissement du seuil minimal de créneaux.
 *
 * - `revenir` : le professeur reste sur la page `/dispos` (navigation annulée) ;
 * - `quitter` : la navigation demandée est autorisée (déconnexion, retour à
 *   `/login`, autre route).
 */
export type ChoixRappel = 'revenir' | 'quitter';

/**
 * Fenêtre d'avertissement du seuil minimal de créneaux — **confirmation** au
 * milieu de l'écran.
 *
 * Le service n'affiche plus une popup temporaire qui redirigeait d'elle-même
 * vers `/login` : il expose une **promesse** que le garde de sortie attend.
 * Tant que l'utilisateur n'a pas tranché, la navigation reste suspendue et la
 * page `/dispos` reste visible derrière la fenêtre.
 */
@Injectable({ providedIn: 'root' })
export class RappelService {
  /** `true` tant que la fenêtre d'avertissement est affichée. */
  readonly visible = signal<boolean>(false);

  /** Message affiché dans la fenêtre. */
  readonly message = signal<string>('');

  /** Résolveur de la promesse de {@link RappelService.demander}. */
  private resolveur: ((choix: ChoixRappel) => void) | null = null;

  /**
   * Affiche la fenêtre d'avertissement et attend le choix de l'utilisateur.
   *
   * Appelé par le garde de sortie quand la navigation est refusée (moins de
   * {@link NB_CRENEAUX_MIN} créneaux retenus). La promesse se résout avec
   * `'revenir'` (navigation annulée) ou `'quitter'` (navigation autorisée).
   */
  demander(message: string): Promise<ChoixRappel> {
    // Une demande précédente encore en attente est annulée : le professeur
    // reste sur la page (aucun garde ne resterait bloqué indéfiniment).
    this.resolveur?.('revenir');
    this.message.set(message);
    this.visible.set(true);
    return new Promise<ChoixRappel>((resolve) => {
      this.resolveur = resolve;
    });
  }

  /**
   * Enregistre le choix de l'utilisateur et referme la fenêtre.
   *
   * Le choix `'quitter'` autorise la navigation en attente ; le choix
   * `'revenir'` l'annule.
   */
  repondre(choix: ChoixRappel): void {
    this.visible.set(false);
    const resolveur = this.resolveur;
    this.resolveur = null;
    resolveur?.(choix);
  }

  /**
   * Referme la fenêtre sans décision explicite : l'utilisateur reste sur la
   * page (choix `'revenir'` par défaut).
   */
  masquer(): void {
    this.repondre('revenir');
  }
}
