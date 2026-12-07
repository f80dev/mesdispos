import { Injectable, inject } from '@angular/core';

import { FIRESTORE_BACKEND } from '../core/firestore.backend';
import { MESSAGE_CONFIG_MANQUANTE } from '../core/firebase';
import { XLSX_BACKEND, type XLSXBackend } from '../core/xlsx.backend';
import { utilisateurAnonyme } from '../core/auth.service';
import { lireLignesProfs, type LigneProfImport } from './prof.service';
import { ErreurImport, EXTENSION_ACCEPTEE, MESSAGE_FORMAT } from './excel-import.service';

/** Résultat de l'analyse d'un fichier `profs.xlsx` (liste des professeurs). */
export interface ResultatImportProfs {
  valides: LigneProfImport[];
  invalides: LigneProfImport[];
}

/**
 * Capacité d'encadrement par défaut d'un professeur **à mi-temps**
 * (colonne « Statut » = `MI-T`) : 3 soutenances.
 */
export const MAX_SOUTENANCE_MI_TEMPS = 3;

/**
 * Capacité d'encadrement par défaut d'un professeur **temps plein**
 * (colonne « Statut » = `TP`, ou toute autre valeur) : 5 soutenances.
 */
export const MAX_SOUTENANCE_PLEIN_TEMPS = 5;

/**
 * Capacité d'encadrement par défaut déduite du **statut** de la colonne
 * « Statut » de `profs.xlsx` : `MI-T` → {@link MAX_SOUTENANCE_MI_TEMPS},
 * sinon {@link MAX_SOUTENANCE_PLEIN_TEMPS}.
 *
 * La comparaison ignore la casse, les espaces et les tirets bas (`mi_t`,
 * `mi t`, `Mi-T` sont tous reconnus).
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function maxSoutenanceDepuisStatut(statut: string | null | undefined): number {
  const cle = (statut ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, '-');
  return cle === 'MI-T' || cle === 'MIT' ? MAX_SOUTENANCE_MI_TEMPS : MAX_SOUTENANCE_PLEIN_TEMPS;
}

/**
 * Capacité d'encadrement d'une ligne du classeur `profs.xlsx`.
 *
 * Le classeur récent comporte une colonne explicite « nombre de mémoire max »
 * : elle fait foi lorsqu'elle contient un nombre **strictement positif**
 * (`2`, `3`, `5`…). Une valeur `0` ou une valeur libre
 * (`0 sauf soutenance direction`) est considérée comme « capacité non
 * renseignée » : rien n'est pré-rempli (la capacité est fixée à la main dans
 * `/admin/dispos`).
 *
 * Le classeur **ancien** (sans colonne « nombre de mémoire max ») conserve
 * l'ancien règle : `MI-T` → 3, sinon 5.
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function maxSoutenanceDepuisLigne(ligne: {
  statut?: string;
  maxMemoires?: number | null;
}): number | undefined {
  if (ligne.maxMemoires !== undefined) {
    return ligne.maxMemoires !== null && ligne.maxMemoires > 0 ? ligne.maxMemoires : undefined;
  }
  return maxSoutenanceDepuisStatut(ligne.statut);
}

/**
 * `ProfsImportService` — import de la liste des professeurs (espace
 * administrateur), dans le **même format** que `profs.xlsx` (feuille
 * « Enseignants ») : colonnes « Identifiant Oasis », « Nom usuel »,
 * « Prénom usuel », « secteur 1 », « Administration / Statut »,
 * « Administration / Type d'enseignant », « nombre de mémoire max » et
 * (facultative) « Email ».
 *
 * L'import écrit une partition `users/{uid}` par professeur, avec `uid` dérivé
 * du nom affiché (`anon_<sha256(nomComplet)[:12]>`) — le même identifiant que
 * celui produit par la connexion « nom seul ». L'adresse électronique, le
 * statut et le secteur du fichier sont enregistrés avec la fiche.
 */
@Injectable({ providedIn: 'root' })
export class ProfsImportService {
  private readonly backend = inject(FIRESTORE_BACKEND);
  private readonly xlsx: XLSXBackend = inject(XLSX_BACKEND);

  /** Lit, normalise et valide un fichier `profs.xlsx`. Ne bloque pas sur les lignes invalides. */
  async lire(fichier: File): Promise<ResultatImportProfs> {
    const nom = fichier.name.toLowerCase();
    if (!nom.endsWith(EXTENSION_ACCEPTEE)) {
      throw new ErreurImport(MESSAGE_FORMAT);
    }

    let rangees: unknown[][];
    try {
      rangees = await this.xlsx.lire(fichier);
    } catch {
      throw new ErreurImport('Fichier illisible ou corrompu : impossible de lire le classeur.');
    }

    const lignes = lireLignesProfs(rangees);
    const loginsEnBase = await this.loginsEnBase();
    const vusDansFichier = new Set<string>();
    const valides: LigneProfImport[] = [];
    const invalides: LigneProfImport[] = [];

    for (const ligne of lignes) {
      if (ligne.erreur === undefined && loginsEnBase.has(ligne.login)) {
        ligne.erreur = 'Professeur déjà présent en base.';
      }
      if (ligne.erreur === undefined) {
        if (vusDansFichier.has(ligne.login)) {
          ligne.erreur = 'Doublon dans le fichier.';
        } else {
          vusDansFichier.add(ligne.login);
        }
      }
      (ligne.erreur === undefined ? valides : invalides).push(ligne);
    }

    return { valides, invalides };
  }

  /**
   * Upsert batch des professeurs dans `users/{uid}`, par lots de 500.
   *
   * La **capacité d'encadrement** (`max_soutenance`) est pré-remplie depuis la
   * colonne « nombre de mémoire max » du classeur lorsqu'elle est exploitable,
   * sinon d'après le statut de la ligne (`MI-T` → 3, sinon 5) : elle reste
   * modifiable à la main depuis le module « disponibilités des professeurs ».
   * Une capacité déjà renseignée en base n'est jamais écrasée par l'import.
   *
   * @returns le nombre de professeurs écrits.
   */
  async importer(lignes: readonly LigneProfImport[]): Promise<{ importes: number }> {
    if (!this.backend.configure) {
      throw new ErreurImport(MESSAGE_CONFIG_MANQUANTE);
    }
    const capacitesExistantes = await this.capacitesEnBase();
    const items = lignes
      .filter((ligne) => ligne.erreur === undefined)
      .map((ligne) => {
        const uid = utilisateurAnonyme([ligne.prenom, ligne.nom].filter(Boolean).join(' ')).uid;
        const dejaRenseigne = capacitesExistantes.get(uid);
        const capacite = maxSoutenanceDepuisLigne(ligne);
        return {
          uid,
          data: {
            login: ligne.login,
            nom: ligne.nom,
            prenom: ligne.prenom,
            ...(ligne.secteur ? { secteur: ligne.secteur } : {}),
            ...(ligne.secteur2 ? { secteur_2: ligne.secteur2 } : {}),
            ...(ligne.email ? { email: ligne.email } : {}),
            ...(ligne.statut ? { statut: ligne.statut } : {}),
            ...(ligne.type ? { type_enseignant: ligne.type } : {}),
            // Capacité par défaut : elle ne remplace pas une valeur déjà
            // enregistrée (réglée à la main par l'administration).
            ...(dejaRenseigne === undefined && capacite !== undefined
              ? { max_soutenance: capacite }
              : {}),
            updatedAt: Date.now(),
          },
        };
      });
    const importes = await this.backend.upsertProfils(items);
    return { importes };
  }

  /**
   * Capacités d'encadrement déjà enregistrées (`users/{uid}.max_soutenance`),
   * par `uid`. Une lecture en échec ne bloque pas l'import : la capacité par
   * défaut est alors appliquée.
   */
  private async capacitesEnBase(): Promise<Map<string, number>> {
    const capacites = new Map<string, number>();
    if (!this.backend.configure) {
      return capacites;
    }
    try {
      const profils = await this.backend.listerProfils();
      for (const profil of profils) {
        const valeur = profil.data?.['max_soutenance'];
        if (typeof valeur === 'number' && Number.isFinite(valeur)) {
          capacites.set(profil.uid, valeur);
        }
      }
    } catch {
      // Lecture impossible : on applique la capacité par défaut.
    }
    return capacites;
  }

  /** Logins déjà présents dans `users` (détection des doublons en base). */
  private async loginsEnBase(): Promise<Set<string>> {
    if (!this.backend.configure) {
      return new Set<string>();
    }
    try {
      const profils = await this.backend.listerProfils();
      return new Set(
        profils
          .map((profil) => (typeof profil.data?.['login'] === 'string' ? profil.data['login'] : ''))
          .filter((login) => login.length > 0),
      );
    } catch {
      return new Set<string>();
    }
  }
}
