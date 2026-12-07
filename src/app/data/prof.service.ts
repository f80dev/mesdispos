import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { CoursServices, type ProfOasis, type SujetOasis } from '../core/cours.services';
import { XLSX_BACKEND } from '../core/xlsx.backend';
import type { ProfilAdmin } from '../core/firestore.backend';

/** Fichier de repli servi par l'hébergement (`public/profs.xlsx`). */
export const URL_PROFS = '/profs.xlsx';

/** Feuille du classeur `profs.xlsx` qui contient la liste des enseignants. */
export const FEUILLE_ENSEIGNANTS = 'Enseignants';

/**
 * Un professeur de l'ENSAD, vu par l'application (mode A de la connexion).
 *
 * `login` est l'identifiant stable côté API Oasis (LDAP) : il sert de clé de
 * dédoublonnage et de valeur du sélecteur de la page de connexion.
 */
export interface Prof {
  /** Identifiant LDAP Oasis, ex. `judith.abensour`. */
  readonly login: string;
  /** Numéro d'identification de la personne (NIP). */
  readonly nip?: string;
  /** Prénom d'usage, ex. `Judith`. */
  readonly prenom: string;
  /** Nom d'usage, ex. `ABENSOUR`. */
  readonly nom: string;
  /** Nom affichable complet, ex. `Judith ABENSOUR`. */
  readonly nomComplet: string;
  /** Civilité (`F`, `M`, …). */
  readonly civilite?: string;
  /** Messagerie professionnelle. */
  readonly mailPro?: string;
  /** Secteur d'enseignement rattaché (colonne « secteur 1 »). */
  readonly secteur?: string;
  /** Second secteur d'enseignement (colonne « Secteur 2 »), facultatif. */
  readonly secteur2?: string;
  /** Libellé du service / direction d'études (facultatif). */
  readonly service?: string;
  /** Statut dans l'établissement (`C`, `T`, `V`, …). */
  readonly statutEtab?: string;
  /**
   * Statut fonctionnel issu du fichier `profs.xlsx` (colonne
   * « Administration / Statut » : `Actif`, `Inactif`, … ; le format ancien
   * portait `TP` — temps plein, `MI-T` — mi-temps).
   */
  readonly statut?: string;
  /**
   * Type d'enseignant (colonne « Administration / Type d'enseignant » :
   * `Titulaire`, `Contractuel`, `Vacataire`).
   */
  readonly typeEnseignant?: string;
  /**
   * Capacité d'encadrement lue dans la colonne « nombre de mémoire max »
   * (nombre de soutenances que le professeur peut suivre).
   */
  readonly maxMemoires?: number;
  /** Matières / domaines enseignés (ex. `['DESSIN']`). */
  readonly subjects: readonly string[];
}

/**
 * Extrait les libellés de matière d'un champ `subjects` hétérogène.
 *
 * L'API renvoie tantôt une chaîne (`'Art'`), tantôt un objet
 * (`{ code: 'DESSIN', year: '2026', description: '…' }`). On ne garde que
 * le `code` (ou la chaîne brute), sans quoi le tri et l'affichage cassent.
 */
export function libellesSubjects(subjects: readonly SujetOasis[] | null | undefined): string[] {
  if (!Array.isArray(subjects)) {
    return [];
  }
  const libelles: string[] = [];
  for (const sujet of subjects) {
    if (typeof sujet === 'string') {
      const texte = sujet.trim();
      if (texte) {
        libelles.push(texte);
      }
      continue;
    }
    const code = sujet?.code?.trim();
    if (code) {
      libelles.push(code);
    }
  }
  return libelles;
}

/**
 * Normalise la réponse brute de `/api/v1/profs`.
 *
 * L'API renvoie des doublons (un même enseignant apparaît plusieurs fois) et
 * des sortants (`present` = `'INA'`). On ne garde que les enseignants
 * présents, on dédoublonne par `login`, puis on trie par nom puis prénom.
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function normaliserProfs(elements: readonly ProfOasis[] | null | undefined): Prof[] {
  if (!elements) {
    return [];
  }
  const parLogin = new Map<string, Prof>();
  for (const element of elements) {
    // Une entrée malformée ne doit pas faire échouer toute la liste.
    let prof: Prof | null;
    try {
      prof = construireProf(element);
    } catch {
      continue;
    }
    if (!prof || parLogin.has(prof.login)) {
      continue;
    }
    parLogin.set(prof.login, prof);
  }
  return [...parLogin.values()].sort((a, b) =>
    a.nomComplet.localeCompare(b.nomComplet, 'fr', { sensitivity: 'base' }),
  );
}

/** Construit un `Prof` à partir d'une entrée de l'API, ou `null` si inexploitable. */
function construireProf(element: ProfOasis): Prof | null {
  const login = (element?.login ?? '').trim();
  if (!login) {
    return null;
  }
  if (element.present && element.present !== 'ACT') {
    return null;
  }
  const prenom = (element.prenom_usuel ?? '').trim();
  const nom = (element.nom_usuel ?? '').trim();
  const nomComplet = [prenom, nom].filter(Boolean).join(' ');
  if (!nomComplet) {
    return null;
  }
  return {
    login,
    nip: element.nip?.trim() || undefined,
    prenom,
    nom,
    nomComplet,
    civilite: element.civilite?.trim() || undefined,
    mailPro: element.mail_pro?.trim() || undefined,
    secteur: element.secteur?.trim() || undefined,
    service: element.service_libelle?.trim() || undefined,
    statutEtab: element.statut_etab?.trim() || undefined,
    subjects: libellesSubjects(element.subjects),
  };
}

/**
 * Normalise une chaîne pour la recherche : minuscules, sans accents et sans
 * ponctuation, pour que « abe » retrouve « ABENSOUR ».
 */
export function normaliserRecherche(texte: string | null | undefined): string {
  return (texte ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Filtre une liste sur un texte libre : chaque mot de la requête (normalisé)
 * doit apparaître dans le texte de l'élément produit par `texteDe`.
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function filtrerParRecherche<T>(
  elements: readonly T[],
  requete: string | null | undefined,
  texteDe: (element: T) => string,
): T[] {
  const mots = normaliserRecherche(requete).split(' ').filter(Boolean);
  if (mots.length === 0) {
    return [...elements];
  }
  return elements.filter((element) => {
    const cible = normaliserRecherche(texteDe(element));
    return mots.every((mot) => cible.includes(mot));
  });
}

/**
 * Filtre la liste des enseignants sur le **nom** et le **prénom** (et, par
 * commodité, le `login`). La requête est découpée en mots : tous les mots
 * doivent être présents, dans le nom ou le prénom.
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function filtrerProfs(profs: readonly Prof[], requete: string | null | undefined): Prof[] {
  return filtrerParRecherche(
    profs,
    requete,
    (prof) => `${prof.prenom} ${prof.nom} ${prof.login} ${prof.nomComplet}`,
  );
}

/**
 * Normalise un en-tête de colonne : minuscules, sans accents ni ponctuation.
 */
function normaliserEntete(texte: unknown): string {
  return String(texte ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Index de la première colonne dont l'en-tête contient `motif` (hors colonnes exclues). */
function indexDeColonne(
  entetes: readonly string[],
  motif: string,
  exclus: readonly number[] = [],
): number {
  return entetes.findIndex((entete, index) => !exclus.includes(index) && entete.includes(motif));
}

/** Valeur d'une cellule ramenée à une chaîne nettoyée. */
function texteCellule(cellule: unknown): string {
  return typeof cellule === 'string' ? cellule.trim() : cellule == null ? '' : String(cellule).trim();
}

/** Index des colonnes du classeur `profs.xlsx` (feuille « Enseignants »). */
interface ColonnesProfs {
  login: number;
  nom: number;
  prenom: number;
  secteur: number;
  secteur2: number;
  statut: number;
  type: number;
  email: number;
  maxMemoires: number;
}

/**
 * Repère les colonnes de la feuille `Enseignants` à partir de ses en-têtes.
 *
 * Chaque colonne est repérée par un motif **normalisé** (minuscules, sans
 * accents) : `normaliserEntete` transforme par exemple
 * « Identité / Identifiant Oasis » en `identite identifiant oasis`.
 *
 * Une colonne absente vaut `-1` (et non un index de repli) : le classeur
 * récent ne comporte plus de colonne « Email » et sa colonne « Statut »
 * (« Administration / Statut ») ne dit plus `TP`/`MI-T` mais `Actif`.
 */
function colonnesProfsBrutes(entetes: readonly string[]): ColonnesProfs {
  // Le prénom est cherché avant le nom : « prenom usuel » contient « nom usuel ».
  let indexPrenom = indexDeColonne(entetes, 'prenom usuel');
  if (indexPrenom < 0) {
    indexPrenom = indexDeColonne(entetes, 'prenom');
  }
  let indexNom = indexDeColonne(entetes, 'nom usuel', indexPrenom >= 0 ? [indexPrenom] : []);
  if (indexNom < 0) {
    // « nom » seul : le motif est cherché comme mot entier pour ne pas
    // confondre avec « nombre de mémoire max ».
    indexNom = entetes.findIndex(
      (entete, index) => index !== indexPrenom && entete.split(' ').includes('nom'),
    );
  }
  let indexLogin = indexDeColonne(entetes, 'identifiant oasis');
  if (indexLogin < 0) {
    indexLogin = indexDeColonne(entetes, 'login');
  }
  // « secteur 1 » est le secteur principal, « Secteur 2 » le secteur secondaire.
  const indexSecteur2 = indexDeColonne(entetes, 'secteur 2');
  let indexSecteur = entetes.findIndex(
    (entete, index) => index !== indexSecteur2 && entete.includes('secteur'),
  );
  if (indexSecteur < 0) {
    indexSecteur = indexSecteur2;
  }
  let indexStatut = indexDeColonne(entetes, 'statut');
  const indexType = indexDeColonne(entetes, 'type d enseignant');
  let indexEmail = indexDeColonne(entetes, 'email');
  if (indexEmail < 0) {
    indexEmail = indexDeColonne(entetes, 'mail');
  }
  // Capacité d'encadrement : « nombre de mémoire max » (colonne explicite).
  let indexMax = indexDeColonne(entetes, 'memoire max');
  if (indexMax < 0) {
    indexMax = indexDeColonne(entetes, 'max soutenance');
  }
  if (indexMax < 0) {
    indexMax = indexDeColonne(entetes, 'max memoire');
  }

  return {
    login: indexLogin,
    nom: indexNom,
    prenom: indexPrenom,
    secteur: indexSecteur,
    secteur2: indexSecteur2,
    statut: indexStatut,
    type: indexType,
    email: indexEmail,
    maxMemoires: indexMax,
  };
}

/**
 * Colonnes de la feuille « Enseignants », avec repli sur l'ordre historique
 * du fichier (`login`, `nom`, `prénom`, `secteur`, `statut`, `email`) quand
 * aucun en-tête n'est reconnu.
 */
function colonnesProfsExcel(entetes: readonly string[]): ColonnesProfs {
  const colonnes = colonnesProfsBrutes(entetes);
  // Aucun en-tête reconnu (classeur non conforme) : on retombe sur l'ordre
  // historique des colonnes.
  if (colonnes.login < 0 && colonnes.nom < 0 && colonnes.prenom < 0) {
    return {
      login: 0,
      nom: 1,
      prenom: 2,
      secteur: 3,
      secteur2: -1,
      statut: 4,
      type: -1,
      email: 5,
      maxMemoires: -1,
    };
  }
  // Colonnes d'identité absentes : repli positionnel (les trois premières
  // colonnes du fichier historique). Les colonnes facultatives (secteur,
  // statut, email, capacité) restent à `-1` : une valeur absente ne doit
  // pas être lue dans une colonne sans rapport (le classeur récent n'a plus
  // de colonne « Email », et la colonne « Année » ne doit pas devenir un
  // email).
  return {
    ...colonnes,
    login: colonnes.login >= 0 ? colonnes.login : 0,
    nom: colonnes.nom >= 0 ? colonnes.nom : 1,
    prenom: colonnes.prenom >= 0 ? colonnes.prenom : 2,
  };
}

/**
 * Repère la **ligne d'en-têtes** de la feuille `Enseignants`.
 *
 * Le classeur récent commence par une ligne de gabarit
 * (`[[ CODE ]]`, `[[ LNAME ]]`, …) suivie de la ligne d'en-têtes : la ligne
 * d'en-têtes est donc recherchée au lieu d'être supposée être la première.
 *
 * Une ligne est retenue dès qu'elle contient au moins deux des colonnes
 * d'identité (`login`, `nom`, `prénom`).
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function detecterLigneEntetes(rangees: readonly unknown[][]): number {
  const limite = Math.min(rangees.length, 10);
  for (let index = 0; index < limite; index++) {
    const entetes = (rangees[index] ?? []).map(normaliserEntete);
    const colonnes = colonnesProfsBrutes(entetes);
    const reconnues = [colonnes.login, colonnes.nom, colonnes.prenom].filter((c) => c >= 0).length;
    if (reconnues >= 2) {
      return index;
    }
  }
  return 0;
}

/**
 * Normalise la feuille `Enseignants` du classeur `profs.xlsx`.
 *
 * Le classeur est la **source primaire** de la liste : mêmes notions, colonnes
 * libellées « Identité / Identifiant Oasis », « Identité / Nom usuel »,
 * « Identité / Prénom usuel » et « secteur 1 ». Les colonnes sont reconnues par
 * leur en-tête ; en cas d'en-tête inconnu, l'ordre des colonnes du fichier
 * (`login`, `nom`, `prénom`, `secteur`) est utilisé.
 *
 * La ligne d'en-têtes est **recherchée** (le classeur peut commencer par une
 * ligne de gabarit `[[ CODE ]]`).
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function normaliserProfsExcel(rangees: readonly unknown[][]): Prof[] {
  if (!rangees || rangees.length === 0) {
    return [];
  }
  const indexEntetes = detecterLigneEntetes(rangees);
  const entetes = (rangees[indexEntetes] ?? []).map(normaliserEntete);
  const colonnes = colonnesProfsExcel(entetes);

  const elements: ProfOasis[] = [];
  const complementsParLogin = new Map<
    string,
    { statut?: string; type?: string; maxMemoires?: number; secteur2?: string }
  >();
  for (const ligne of rangees.slice(indexEntetes + 1)) {
    const login = texteCellule(ligne?.[colonnes.login]);
    const nom = texteCellule(ligne?.[colonnes.nom]);
    const prenom = texteCellule(ligne?.[colonnes.prenom]);
    if (!login && !nom && !prenom) {
      continue;
    }
    const email = texteCellule(ligne?.[colonnes.email]) || undefined;
    const statut = texteCellule(ligne?.[colonnes.statut]) || undefined;
    const type = texteCellule(ligne?.[colonnes.type]) || undefined;
    const maxMemoires =
      colonnes.maxMemoires >= 0 ? lireCapacite(ligne?.[colonnes.maxMemoires]) : null;
    if (login) {
      const secteur2 = texteCellule(ligne?.[colonnes.secteur2]) || undefined;
      complementsParLogin.set(login, {
        ...(statut ? { statut } : {}),
        ...(type ? { type } : {}),
        ...(maxMemoires !== null && maxMemoires > 0 ? { maxMemoires } : {}),
        ...(secteur2 ? { secteur2 } : {}),
      });
    }
    elements.push({
      login,
      nom_usuel: nom,
      prenom_usuel: prenom,
      secteur: texteCellule(ligne?.[colonnes.secteur]) || undefined,
      mail_pro: email,
      // Un enseignant « Inactif » est écarté de l'annuaire (comme un
      // consequent `INA` de l'API Oasis).
      present: statut && statut.toLowerCase() === 'inactif' ? 'INA' : 'ACT',
    });
  }
  const profs = normaliserProfs(elements);
  return profs.map((prof) => {
    const complement = complementsParLogin.get(prof.login);
    if (!complement) {
      return prof;
    }
    return {
      ...prof,
      ...(complement.statut ? { statut: complement.statut } : {}),
      ...(complement.type ? { typeEnseignant: complement.type } : {}),
      ...(complement.maxMemoires !== undefined ? { maxMemoires: complement.maxMemoires } : {}),
      ...(complement.secteur2 ? { secteur2: complement.secteur2 } : {}),
    };
  });
}

/**
 * Une ligne du classeur `profs.xlsx` avant import (avec son éventuelle erreur).
 */
export interface LigneProfImport {
  /** N° de ligne dans le fichier (pour les messages d'erreur). */
  ligne: number;
  /** Identifiant LDAP Oasis (ex. `judith.abensour`). */
  login: string;
  /** Nom d'usage, ex. `ABENSOUR`. */
  nom: string;
  /** Prénom d'usage, ex. `Judith`. */
  prenom: string;
  /** Secteur de rattachement principal (colonne « secteur 1 »). */
  secteur?: string;
  /** Secteur de rattachement secondaire (colonne « Secteur 2 »). */
  secteur2?: string;
  /** Adresse électronique professionnelle (colonne « Email », absente du classeur récent). */
  email?: string;
  /** Statut (colonne « Administration / Statut » : `Actif`, `Inactif`, …). */
  statut?: string;
  /** Type d'enseignant (colonne « Administration / Type d'enseignant »). */
  type?: string;
  /**
   * Capacité d'encadrement lue dans la colonne « nombre de mémoire max ».
   *
   * - `undefined` : la colonne est absente du classeur (format ancien) ;
   * - `null` : la colonne est présente mais la valeur n'est pas un nombre
   *   (`0 sauf soutenance direction`) → capacité **non renseignée** ;
   * - un nombre : capacité d'encadrement du professeur (`0` signifie
   *   « aucune capacité déclarée », la valeur reste donc à fixer à la main).
   */
  maxMemoires?: number | null;
  /** Message français si la ligne est invalide. */
  erreur?: string;
}

/**
 * Lit une capacité d'encadrement depuis une cellule du classeur.
 *
 * La colonne « nombre de mémoire max » contient des nombres (`0`, `2`, `3`,
 * `5`…) mais aussi des valeurs libres (`0 sauf soutenance direction`) :
 * seules les valeurs numériques finies sont retenues, les autres renvoient
 * `null` (capacité **non renseignée**).
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function lireCapacite(cellule: unknown): number | null {
  if (typeof cellule === 'number') {
    return Number.isFinite(cellule) ? cellule : null;
  }
  if (typeof cellule === 'string') {
    const texte = cellule.trim();
    if (!/^\d+$/.test(texte)) {
      return null;
    }
    const valeur = Number(texte);
    return Number.isFinite(valeur) ? valeur : null;
  }
  return null;
}

/**
 * Lit la feuille `Enseignants` ligne à ligne, **sans** écarter les lignes
 * invalides : chaque ligne renvoie ses champs et, le cas échéant, un message
 * d'erreur (login manquant, nom/prénom manquant). Les lignes vides sont
 * ignorées.
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function lireLignesProfs(rangees: readonly unknown[][]): LigneProfImport[] {
  if (!rangees || rangees.length === 0) {
    return [];
  }
  const indexEntetes = detecterLigneEntetes(rangees);
  const entetes = (rangees[indexEntetes] ?? []).map(normaliserEntete);
  const colonnes = colonnesProfsExcel(entetes);

  const lignes: LigneProfImport[] = [];
  for (let index = indexEntetes + 1; index < rangees.length; index++) {
    const ligne = rangees[index] ?? [];
    const login = texteCellule(ligne?.[colonnes.login]);
    const nom = texteCellule(ligne?.[colonnes.nom]);
    const prenom = texteCellule(ligne?.[colonnes.prenom]);
    if (!login && !nom && !prenom) {
      continue;
    }
    const secteur = texteCellule(ligne?.[colonnes.secteur]) || undefined;
    const secteur2 = texteCellule(ligne?.[colonnes.secteur2]) || undefined;
    const email = texteCellule(ligne?.[colonnes.email]) || undefined;
    const statut = texteCellule(ligne?.[colonnes.statut]) || undefined;
    const type = texteCellule(ligne?.[colonnes.type]) || undefined;
    const maxMemoires =
      colonnes.maxMemoires >= 0 ? lireCapacite(ligne?.[colonnes.maxMemoires]) : undefined;
    const base: LigneProfImport = {
      ligne: index + 1,
      login,
      nom,
      prenom,
      ...(secteur ? { secteur } : {}),
      ...(secteur2 ? { secteur2 } : {}),
      ...(email ? { email } : {}),
      ...(statut ? { statut } : {}),
      ...(type ? { type } : {}),
      ...(maxMemoires !== undefined ? { maxMemoires } : {}),
    };
    if (!login) {
      lignes.push({ ...base, erreur: 'Identifiant Oasis manquant.' });
      continue;
    }
    if (!nom && !prenom) {
      lignes.push({ ...base, erreur: 'Nom ou prénom manquant.' });
      continue;
    }
    if (statut && statut.toLowerCase() === 'inactif') {
      lignes.push({ ...base, erreur: 'Statut inactif : professeur écarté.' });
      continue;
    }
    lignes.push(base);
  }
  return lignes;
}

/**
 * Construit la liste des professeurs à partir de l'inventaire `users/*`.
 *
 * Seules les partitions portant un `login` non vide (professeur identifié)
 * sont retenues : ce sont les « logins possibles » proposés à la connexion.
 * Les fiches de saisie libre (« Autre nom », sans login) en sont exclues.
 *
 * Fonction **pure** : testable sans Angular ni réseau.
 */
export function profsDepuisProfils(profils: readonly ProfilAdmin[]): Prof[] {
  const parLogin = new Map<string, Prof>();
  for (const profil of profils) {
    const login = texteCellule(profil.data?.['login']);
    const nom = texteCellule(profil.data?.['nom']);
    const prenom = texteCellule(profil.data?.['prenom']);
    const secteur = texteCellule(profil.data?.['secteur']) || undefined;
    const secteur2 = texteCellule(profil.data?.['secteur_2']) || undefined;
    const email = texteCellule(profil.data?.['email']) || undefined;
    const statut = texteCellule(profil.data?.['statut']) || undefined;
    const maxMemoires = lireCapacite(profil.data?.['max_soutenance']);
    const nomComplet = [prenom, nom].filter(Boolean).join(' ');
    if (!login || !nomComplet || parLogin.has(login)) {
      continue;
    }
    parLogin.set(login, {
      login,
      nom,
      prenom,
      nomComplet,
      subjects: [],
      ...(secteur ? { secteur } : {}),
      ...(secteur2 ? { secteur2 } : {}),
      ...(email ? { mailPro: email } : {}),
      ...(statut ? { statut } : {}),
      ...(maxMemoires !== null && maxMemoires > 0 ? { maxMemoires } : {}),
    });
  }
  return [...parLogin.values()].sort((a, b) =>
    a.nomComplet.localeCompare(b.nomComplet, 'fr', { sensitivity: 'base' }),
  );
}

/**
 * `ProfService` — charge la liste des professeurs depuis le classeur
 * `profs.xlsx` (repli : API Oasis `GET /api/v1/profs`) et l'expose sous forme
 * de signals.
 *
 * Le chargement est déclenché à la demande (`charger()`) et le résultat est
 * mis en cache pour la durée de la session de l'onglet : la liste des
 * enseignants est stable et volumineuse (≈ 400 entrées).
 */
@Injectable({ providedIn: 'root' })
export class ProfService {
  private readonly cours = inject(CoursServices);
  private readonly http = inject(HttpClient);
  private readonly xlsx = inject(XLSX_BACKEND);

  /** Enseignants normalisés, triés par nom. */
  readonly profs = signal<Prof[]>([]);

  /** Vrai pendant le chargement de la liste. */
  readonly chargement = signal<boolean>(false);

  /** Message d'erreur de chargement, `null` si aucun. */
  readonly erreur = signal<string | null>(null);

  /** Origine de la liste courante : API Oasis ou fichier `profs.xlsx`. */
  readonly source = signal<'api' | 'fichier' | null>(null);

  /** Nombre d'enseignants disponibles. */
  readonly nombre = computed(() => this.profs().length);

  private dejaCharge = false;

  /**
   * Charge la liste (une seule fois par session de l'onglet).
   *
   * Source primaire : le classeur `profs.xlsx` servi par l'hébergement
   * (feuille « Enseignants »). Si le fichier n'est pas disponible, on se replie
   * sur l'API Oasis (`GET /api/v1/profs`).
   * Le repli n'échoue silencieusement : si les deux sources sont injoignables,
   * un message d'erreur est affiché.
   */
  async charger(): Promise<void> {
    if (this.dejaCharge || this.chargement()) {
      return;
    }
    this.chargement.set(true);
    this.erreur.set(null);
    try {
      if (await this.chargerDepuisFichier()) {
        return;
      }
      try {
        const reponse = await firstValueFrom(this.cours.getProfs());
        this.profs.set(normaliserProfs(reponse?.elements));
        this.source.set('api');
        this.dejaCharge = true;
      } catch {
        this.erreur.set('Liste des professeurs indisponible. Réessayez.');
      }
    } finally {
      this.chargement.set(false);
    }
  }

  /**
   * Source primaire : charge la liste des enseignants depuis `public/profs.xlsx`.
   *
   * @returns `true` si la liste a été chargée depuis le fichier.
   */
  private async chargerDepuisFichier(): Promise<boolean> {
    let rangees: unknown[][];
    try {
      const buffer = await firstValueFrom(this.http.get(URL_PROFS, { responseType: 'arraybuffer' }));
      const fichier = new File([buffer], 'profs.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      try {
        rangees = await this.xlsx.lire(fichier, FEUILLE_ENSEIGNANTS);
      } catch {
        // Classeur sans feuille « Enseignants » : on tente la première feuille.
        rangees = await this.xlsx.lire(fichier);
      }
    } catch {
      return false;
    }
    const profs = normaliserProfsExcel(rangees);
    if (profs.length === 0) {
      return false;
    }
    this.profs.set(profs);
    this.source.set('fichier');
    this.dejaCharge = true;
    return true;
  }

  /** Force un nouveau chargement (bouton « Réessayer »). */
  reessayer(): void {
    this.dejaCharge = false;
    void this.charger();
  }
}
