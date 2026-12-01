import { Injectable, signal } from '@angular/core';

/**
 * Cible de consultation : le professeur dont les disponibilités sont
 * ouvertes depuis l'espace administrateur.
 */
export interface ProfConsulte {
  /** Partition Firestore du professeur (`users/{uid}`). */
  readonly uid: string;
  /** Nom affiché (« Judith ABENSOUR »). */
  readonly nomComplet: string;
  /** Nom d'usage. */
  readonly nom?: string;
  /** Prénom d'usage. */
  readonly prenom?: string;
  /** Login Oasis. */
  readonly login?: string;
}

/**
 * `VueProfService` — état de la consultation « en tant que ».
 *
 * Depuis le module « disponibilités des professeurs » (espace admin), un clic
 * sur le nom d'un professeur ouvre **sa** page de disponibilités : le clic
 * équivaut à ce que le professeur ait sélectionné son nom dans la liste de la
 * page de connexion (même partition Firestore, même identité dénormalisée).
 *
 * L'état est volontairement **ephémère** (un simple signal, pas de cookie) :
 * il ne survit pas à un rechargement de page et ne modifie pas la session de
 * l'administrateur.
 */
@Injectable({ providedIn: 'root' })
export class VueProfService {
  /** Professeur consulté (`null` : consultation de ses propres disponibilités). */
  readonly cible = signal<ProfConsulte | null>(null);

  /** Ouvre la consultation des disponibilités d'un professeur. */
  activer(prof: ProfConsulte): void {
    this.cible.set(prof);
  }

  /** Referme la consultation : on revient à ses propres disponibilités. */
  quitter(): void {
    this.cible.set(null);
  }

  /** `true` lorsqu'une consultation « en tant que » est ouverte. */
  readonly actif = (): boolean => this.cible() !== null;
}
