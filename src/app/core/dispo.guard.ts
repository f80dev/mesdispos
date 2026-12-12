import { inject } from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';

import { CreneauService } from '../data/creneau.service';
import { DispoService } from '../data/dispo.service';
import { RappelService } from './rappel.service';
import { AuthService } from './auth.service';

/**
 * Nombre minimal de créneaux à retenir avant de quitter la page `/dispos`.
 * La navigation reste bloquée tant que le seuil n'est pas atteint.
 */
export const NB_CRENEAUX_MIN = 4;

/** Message affiché quand la sortie de la page est refusée. */
export const MESSAGE_CRENEAUX_INSUFFISANTS = `Sélectionnez au moins ${NB_CRENEAUX_MIN} créneaux pour quitter cette page.`;

/**
 * `dispoMinCreneauxGuard` — interdit de quitter `/dispos` tant que le
 * professeur n'a pas retenu au moins `NB_CRENEAUX_MIN` créneaux.
 *
 * Le blocage est levé dès que le compteur de disponibilités atteint le
 * seuil. Il n'est **pas** appliqué si l'administration n'a proposé moins de
 * `NB_CRENEAUX_MIN` créneaux au total : le seuil serait alors inatteignable
 * et la page deviendrait un piège (cf. `docs/decisions.md`).
 *
 * Le refus ouvre une **fenêtre d'avertissement** centrée
 * (`RappelService`) proposant deux choix :
 *
 * - « Revenir sur la page » : la navigation est annulée, le professeur
 *   continue à saisir ses disponibilités ;
 * - « Quitter » : la navigation demandée est autorisée (retour à `/login`,
 *   déconnexion, autre route).
 *
 * Le garde est donc asynchrone : il attend le choix de l'utilisateur.
 */
export const dispoMinCreneauxGuard: CanDeactivateFn<unknown> = async () => {
  const dispo = inject(DispoService);
  const creneaux = inject(CreneauService);
  const rappel = inject(RappelService);
  const auth = inject(AuthService);

  // Session close (deconnexion explicite depuis le header) : plus personne
  // n'attend de disponibilites, la sortie est libre.
  if (!auth.user() && !auth.sessionAdmin()) {
    return true;
  }

  // Consultation « en tant que » (administrateur) : le seuil de sortie ne
  // s'applique pas — l'administrateur doit pouvoir revenir à l'espace admin.
  // La session administratrice suffit : au chargement d'une URL
  // `/dispos?prof=<uid>`, la consultation peut ne pas encore être
  // rétablie (lecture asynchrone du profil).
  if (auth.consultation() || auth.sessionAdmin()) {
    return true;
  }

  const total = creneaux.creneaux().length;
  if (total < NB_CRENEAUX_MIN) {
    return true;
  }
  if (dispo.nombreRetenus() >= NB_CRENEAUX_MIN) {
    return true;
  }

  const choix = await rappel.demander(MESSAGE_CRENEAUX_INSUFFISANTS);
  return choix === 'quitter';
};
