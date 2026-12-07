import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

/**
 * Chemin de la page de connexion.
 *
 * Écrit en dur (et non via `ROUTES`) pour éviter un cycle d'import
 * `app.routes` → `dispo.guard` → `rappel.service` → `app.routes`.
 */
export const ROUTE_LOGIN = '/login';

/**
 * Durée d'affichage de la popup de rappel avant le retour automatique à la
 * page de connexion (en millisecondes).
 */
export const DUREE_RAPPEL_MS = 4000;

/**
 * Rappel du seuil minimal de créneaux — **popup temporaire** au milieu de
 * l'écran.
 *
 * Le rappel n'est plus une simple notification : c'est une modale centrée,
 * affichée quand le professeur tente de quitter `/dispos` sans avoir retenu
 * les 4 créneaux exigés (voir `dispoMinCreneauxGuard`).
 *
 * Après {@link DUREE_RAPPEL_MS}, la popup se referme et l'application
 * retourne à la page de connexion (`/login`) : le professeur peut alors
 * recommencer sa saisie.
 *
 * La navigation de retour **contourne** le guard de sortie : elle est
 * autorisée par {@link RappelService.autorisee}.
 */
@Injectable({ providedIn: 'root' })
export class RappelService {
  private readonly router = inject(Router);

  /** `true` tant que la popup de rappel est affichée. */
  readonly visible = signal<boolean>(false);

  /** Message affiché dans la popup. */
  readonly message = signal<string>('');

  /** Secondes restantes avant le retour automatique à `/login`. */
  readonly secondesRestantes = signal<number>(0);

  /** `true` pendant la redirection de retour vers `/login`. */
  private sortieAutorisee = false;

  private minuteur: ReturnType<typeof setTimeout> | null = null;
  private minuteurTick: ReturnType<typeof setInterval> | null = null;

  /**
   * Affiche la popup de rappel et arme le retour automatique à `/login`.
   *
   * Appelé par le guard quand la sortie de `/dispos` est refusée.
   */
  demander(message: string): void {
    this.message.set(message);
    this.secondesRestantes.set(Math.round(DUREE_RAPPEL_MS / 1000));
    this.visible.set(true);
    this.annulerMinuteurs();
    this.minuteur = setTimeout(() => {
      this.minuteur = null;
      void this.retournerAuLogin();
    }, DUREE_RAPPEL_MS);
    this.minuteurTick = setInterval(() => {
      this.secondesRestantes.update((valeur) => Math.max(0, valeur - 1));
    }, 1000);
  }

  /**
   * Referme la popup sans rediriger (seuil atteint, ou fermeture manuelle).
   */
  masquer(): void {
    this.annulerMinuteurs();
    this.visible.set(false);
    this.secondesRestantes.set(0);
  }

  /**
   * `true` si la sortie de la page est autorisée : le guard laisse passer la
   * navigation de retour vers `/login` déclenchée par la popup.
   */
  get autorisee(): boolean {
    return this.sortieAutorisee;
  }

  /** Ferme la popup et revient à la page de connexion. */
  private async retournerAuLogin(): Promise<void> {
    this.visible.set(false);
    this.sortieAutorisee = true;
    try {
      await this.router.navigateByUrl(ROUTE_LOGIN);
    } finally {
      this.sortieAutorisee = false;
      this.annulerMinuteurs();
    }
  }

  private annulerMinuteurs(): void {
    if (this.minuteur !== null) {
      clearTimeout(this.minuteur);
      this.minuteur = null;
    }
    if (this.minuteurTick !== null) {
      clearInterval(this.minuteurTick);
      this.minuteurTick = null;
    }
  }
}
