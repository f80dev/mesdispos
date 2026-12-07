/**
 * `StatistiquesService` — compteurs globaux de participation, affichés sur
 * la page `/dispos`.
 *
 * Deux chiffres :
 *  - le **nombre total de professeurs** : une partition `users/{uid}` par
 *    professeur connu (annuaire importé ou identifiant connecté) ;
 *  - le **nombre de professeurs ayant déclaré au moins une disponibilité** :
 *    partitions dont le champ `nbDispos` est > 0.
 *
 * `nbDispos` est un compteur **dénormalisé**, écrit par le professeur lui-même
 * dans son propre document `users/{uid}` à chaque bascule de créneau
 * (`DispoService`). Il est réaligné à la lecture de ses propres
 * disponibilités : un professeur qui avait déjà répondu avant l'existence du
 * compteur est donc comptabilisé dès sa prochaine visite.
 *
 * La lecture de la collection `users` est **ouverte** (`firestore.rules`) :
 * aucun privilège administrateur n'est requis.
 */
import { Injectable, computed, inject, signal } from '@angular/core';

import { FIRESTORE_BACKEND, type Abonnement, type ProfilAdmin } from '../core/firestore.backend';
import { MESSAGE_CONFIG_MANQUANTE } from '../core/firebase';

/** Message d'erreur de lecture des statistiques. */
export const MESSAGE_STATISTIQUES = 'Impossible de charger les statistiques. Réessayez.';

/** Nombre de disponibilités déclarées d'un profil (`0` si absent ou invalide). */
function nbDisposDe(profil: ProfilAdmin): number {
  const valeur = profil.data?.['nbDispos'];
  return typeof valeur === 'number' && Number.isFinite(valeur) && valeur > 0 ? valeur : 0;
}

/** Champ texte brut, nettoyé (`''` si absent ou non textuel). */
function texteDe(data: Record<string, unknown>, cle: string): string {
  const valeur = data[cle];
  return typeof valeur === 'string' ? valeur.trim() : '';
}

/**
 * Un professeur connu de l'application, avec son nombre de créneaux
 * renseignés (compteur dénormalisé `users/{uid}.nbDispos`).
 */
export interface ProfStatistique {
  /** `uid` de la partition Firestore (`users/{uid}`). */
  readonly uid: string;
  /** Nom affiché (« Judith ABENSOUR »). */
  readonly nomComplet: string;
  /** Login Oasis (vide en saisie libre « Autre nom »). */
  readonly login: string;
  /** Nombre de créneaux déclarés par le professeur. */
  readonly nbDispos: number;
}

/**
 * Construit la liste des professeurs (nom + nombre de créneaux) à partir de
 * l'inventaire `users/{uid}`.
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function listeProfesseurs(profils: readonly ProfilAdmin[]): ProfStatistique[] {
  const liste: ProfStatistique[] = [];
  for (const profil of profils) {
    const data = profil.data ?? {};
    const login = texteDe(data, 'login');
    const nom = texteDe(data, 'nom');
    const prenom = texteDe(data, 'prenom');
    const nbDispos = nbDisposDe(profil);
    // Seuls les professeurs identifiés (login) ou ayant répondu sont listés.
    if (!login && nbDispos === 0) {
      continue;
    }
    const nomComplet = [prenom, nom].filter(Boolean).join(' ') || login || 'Professeur';
    liste.push({ uid: profil.uid, nomComplet, login, nbDispos });
  }
  return liste.sort((a, b) => a.nomComplet.localeCompare(b.nomComplet, 'fr', { sensitivity: 'base' }));
}

@Injectable({ providedIn: 'root' })
export class StatistiquesService {
  private readonly backend = inject(FIRESTORE_BACKEND);

  /** Profils connus (`users/{uid}`), bruts. */
  private readonly profils = signal<readonly ProfilAdmin[]>([]);

  /** Vrai pendant la lecture. */
  readonly chargement = signal<boolean>(false);

  /** Message d'erreur de lecture, `null` si tout va bien. */
  readonly erreur = signal<string | null>(null);

  /** Nombre total de professeurs connus. */
  readonly total = computed(
    () => this.profils().filter((p) => this.estProfesseurConnu(p) || nbDisposDe(p) > 0).length,
  );

  /** Nombre de professeurs ayant déclaré **au moins une** disponibilité. */
  readonly repondants = computed(() => this.profils().filter((p) => nbDisposDe(p) > 0).length);

  /**
   * Liste des professeurs connus avec leur nombre de créneaux renseignés,
   * triée par nom.
   */
  readonly professeurs = computed(() => listeProfesseurs(this.profils()));

  /** `true` si le profil correspond à un professeur de l'annuaire. */
  private estProfesseurConnu(profil: ProfilAdmin): boolean {
    const login = profil.data?.['login'];
    return typeof login === 'string' && login.trim() !== '';
  }

  private abonnement: Abonnement | null = null;

  /**
   * Abonnement temps réel à la collection `users` : les compteurs suivent
   * les déclarations sans rechargement de page.
   */
  ecouter(): void {
    this.arreter();
    this.chargement.set(true);
    this.erreur.set(null);
    if (!this.backend.configure) {
      this.chargement.set(false);
      this.erreur.set(MESSAGE_CONFIG_MANQUANTE);
      this.abonnement = null;
      return;
    }
    if (!this.backend.ecouterProfils) {
      void this.charger();
      return;
    }
    this.abonnement = this.backend.ecouterProfils(
      (instantane) => {
        this.profils.set(instantane.docs.map((doc) => ({ uid: doc.id, data: doc.data() })));
        this.chargement.set(false);
        this.erreur.set(null);
      },
      (raison) => {
        this.chargement.set(false);
        this.erreur.set(raison ?? MESSAGE_STATISTIQUES);
      },
    );
  }

  /** Détache l'abonnement courant. */
  arreter(): void {
    this.abonnement?.();
    this.abonnement = null;
  }

  /** Lecture ponctuelle (repli sans abonnement temps réel). */
  async charger(): Promise<void> {
    this.chargement.set(true);
    this.erreur.set(null);
    if (!this.backend.configure) {
      this.chargement.set(false);
      this.erreur.set(MESSAGE_CONFIG_MANQUANTE);
      return;
    }
    try {
      this.profils.set(await this.backend.listerProfils());
    } catch (e) {
      console.warn('[MesDispos] Lecture des statistiques impossible :', e);
      this.erreur.set(MESSAGE_STATISTIQUES);
    } finally {
      this.chargement.set(false);
    }
  }
}
