import { Injectable, inject, signal } from '@angular/core';

import { FIRESTORE_BACKEND } from '../core/firestore.backend';
import type { ProfilProf } from './models';

/**
 * `ProfilService` — profil du professeur dans la collection `users`.
 *
 * Chaque professeur possède un document `users/{uid}` décrivant son
 * identité :
 *
 * ```
 * users/{uid} = { login, nom, prenom, updatedAt }
 * ```
 *
 * `uid` est l'identifiant de session (`anon_<sha256[:12]>` pour une session
 * « nom seul », l'uid Firebase pour l'administrateur). Les mêmes champs sont
 * **dénormalisés** dans chaque document `users/{uid}/dispos/{creneauId}`,
 * afin que la lecture des disponibilités dans la console Firebase suffise à
 * identifier le professeur sans jointure.
 *
 * L'écriture du profil est **best effort** : un échec n'empêche jamais la
 * déclaration de disponibilités (le message est journalisé, l'interface
 * reste utilisable).
 */

/** Champs d'identité repris de l'API Oasis (`Prof`). */
export interface IdentiteProf {
  login: string;
  nom: string;
  prenom: string;
  email?: string;
  statut?: string;
  secteur?: string;
  secteur2?: string;
  typeEnseignant?: string;
}

/**
 * Construit un profil depuis l'enseignant choisi dans la liste.
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function profilDepuisProf(identite: IdentiteProf): ProfilProf {
  return {
    login: identite.login.trim(),
    nom: identite.nom.trim(),
    prenom: identite.prenom.trim(),
    ...(identite.email?.trim() ? { email: identite.email.trim() } : {}),
    ...(identite.statut?.trim() ? { statut: identite.statut.trim() } : {}),
    ...(identite.secteur?.trim() ? { secteur: identite.secteur.trim() } : {}),
    ...(identite.secteur2?.trim() ? { secteur2: identite.secteur2.trim() } : {}),
    ...(identite.typeEnseignant?.trim() ? { typeEnseignant: identite.typeEnseignant.trim() } : {}),
    updatedAt: Date.now(),
  };
}

/**
 * Construit un profil depuis la saisie libre (« Autre nom ») : le professeur
 * n'a communiqué qu'un prénom, le `login` et le `nom` restent donc vides.
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function profilDepuisSaisieLibre(prenom: string): ProfilProf {
  return { login: '', nom: '', prenom: prenom.trim(), updatedAt: Date.now() };
}

/**
 * Relit un document `users/{uid}` brut.
 * @returns le profil, ou `null` si le document est absent ou illisible.
 */
export function versProfil(data: Record<string, unknown> | null | undefined): ProfilProf | null {
  if (!data) {
    return null;
  }
  const login = typeof data['login'] === 'string' ? data['login'].trim() : '';
  const nom = typeof data['nom'] === 'string' ? data['nom'].trim() : '';
  const prenom = typeof data['prenom'] === 'string' ? data['prenom'].trim() : '';
  const ang = data['soutenanceAnglais'];
  const angConnu = typeof ang === 'boolean';
  const nbDispos = data['nbDispos'];
  const nbConnu = typeof nbDispos === 'number' && Number.isFinite(nbDispos);
  const maxSoutenance = data['max_soutenance'];
  const maxConnu = typeof maxSoutenance === 'number' && Number.isFinite(maxSoutenance);
  const email = typeof data['email'] === 'string' ? data['email'].trim() : '';
  const statut = typeof data['statut'] === 'string' ? data['statut'].trim() : '';
  const secteur = typeof data['secteur'] === 'string' ? data['secteur'].trim() : '';
  const secteur2 = typeof data['secteur_2'] === 'string' ? data['secteur_2'].trim() : '';
  const typeEnseignant =
    typeof data['type_enseignant'] === 'string' ? data['type_enseignant'].trim() : '';
  if (
    !login &&
    !nom &&
    !prenom &&
    !angConnu &&
    !email &&
    !statut &&
    !nbConnu &&
    !maxConnu &&
    !secteur &&
    !secteur2 &&
    !typeEnseignant
  ) {
    return null;
  }
  const maj = data['updatedAt'];
  return {
    login,
    nom,
    prenom,
    ...(email ? { email } : {}),
    ...(statut ? { statut } : {}),
    ...(secteur ? { secteur } : {}),
    ...(secteur2 ? { secteur2 } : {}),
    ...(typeEnseignant ? { typeEnseignant } : {}),
    ...(angConnu ? { soutenanceAnglais: ang } : {}),
    ...(nbConnu ? { nbDispos } : {}),
    ...(maxConnu ? { maxSoutenance } : {}),
    updatedAt: typeof maj === 'number' && Number.isFinite(maj) ? maj : 0,
  };
}

@Injectable({ providedIn: 'root' })
export class ProfilService {
  private readonly backend = inject(FIRESTORE_BACKEND);

  /** Profil courant du professeur (`null` tant qu'il n'est pas connu). */
  readonly profil = signal<ProfilProf | null>(null);

  /** Message d'erreur de la dernière opération sur le profil. */
  readonly erreur = signal<string | null>(null);

  /**
   * Écrit `users/{uid}` (upsert) avec l'identité du professeur.
   * Les champs absents ne sont pas effacés : `setDoc` sans `merge` réécrit
   * le document, on conserve donc l'état minimal (login / nom / prénom).
   */
  async enregistrer(uid: string, profil: ProfilProf): Promise<boolean> {
    this.erreur.set(null);
    if (!this.backend.configure) {
      return false;
    }
    try {
      await this.backend.setProfil(uid, {
        login: profil.login,
        nom: profil.nom,
        prenom: profil.prenom,
        ...(profil.email ? { email: profil.email } : {}),
        ...(profil.statut ? { statut: profil.statut } : {}),
        ...(profil.secteur ? { secteur: profil.secteur } : {}),
        ...(profil.secteur2 ? { secteur_2: profil.secteur2 } : {}),
        ...(profil.typeEnseignant ? { type_enseignant: profil.typeEnseignant } : {}),
        updatedAt: profil.updatedAt,
      });
      this.profil.set(profil);
      return true;
    } catch (e) {
      console.warn('[MesDispos] Écriture du profil impossible :', e);
      this.erreur.set('Profil du professeur non enregistré.');
      return false;
    }
  }

  /**
   * Relit `users/{uid}` (restauration de session après rechargement).
   * @returns le profil lu, `null` si absent ou illisible.
   */
  async charger(uid: string): Promise<ProfilProf | null> {
    this.erreur.set(null);
    if (!this.backend.configure) {
      return null;
    }
    try {
      const data = await this.backend.lireProfil(uid);
      const profil = versProfil(data);
      if (profil) {
        this.profil.set(profil);
      }
      return profil;
    } catch (e) {
      console.warn('[MesDispos] Lecture du profil impossible :', e);
      this.erreur.set('Profil du professeur illisible.');
      return null;
    }
  }

  /**
   * Case « peut suivre des soutenances en anglais » (page `/dispos`).
   *
   * Écrit `users/{uid}.soutenanceAnglais` — l'écriture est **incrémentale**
   * (`setDoc` en mode `merge`) : les champs d'identité (`login`, `nom`,
   * `prénom`) ne sont pas effacés.
   *
   * La mise à jour est **optimiste** : le signal `profil` reflects
   * immédiatement la nouvelle valeur ; en cas d'échec, l'état précédent est
   * restauré (rollback) afin que la case à cocher retrouve son état.
   *
   * @returns `true` si l'écriture a abouti, `false` sinon (après rollback).
   */
  async definirSoutenanceAnglais(uid: string, valeur: boolean): Promise<boolean> {
    this.erreur.set(null);
    if (!this.backend.configure) {
      return false;
    }
    const precedent = this.profil();
    const maintenant = Date.now();
    this.profil.set(
      precedent
        ? { ...precedent, soutenanceAnglais: valeur, updatedAt: maintenant }
        : { login: '', nom: '', prenom: '', soutenanceAnglais: valeur, updatedAt: maintenant },
    );
    try {
      await this.backend.setProfil(uid, {
        soutenanceAnglais: valeur,
        updatedAt: maintenant,
      });
      return true;
    } catch (e) {
      console.warn(
        '[MesDispos] Écriture de la préférence « soutenance en anglais » impossible :',
        e,
      );
      this.profil.set(precedent);
      this.erreur.set('Préférence non enregistrée.');
      return false;
    }
  }
}
