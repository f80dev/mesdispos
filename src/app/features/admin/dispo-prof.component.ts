import { Component, computed, inject, signal, type OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { CalendarEvent } from 'angular-calendar';

import { AuthService } from '../../core/auth.service';
import { ComposantAdmin } from '../../core/composant-admin';
import { ROUTES } from '../../app.routes';
import { DispoProfService, filtrerProfsDispo, type ProfDispo } from '../../data/dispo-prof.service';
import { CreneauService } from '../../data/creneau.service';
import { PlanningExportService, completerAvecAnnuaire } from '../../data/planning-export.service';
import { ProfService, type Prof } from '../../data/prof.service';
import { copierDansPressePapier } from '../../data/prompt-ia.service';
import { creneauVersIntervalle } from '../../shared/date.util';
import { avecValeurs, basculerValeur } from '../../shared/collection.util';
import { ProfsCalendarComponent } from './profs-calendar.component';
import {
  MatAccordion,
  MatExpansionPanel,
  MatExpansionPanelHeader,
} from '@angular/material/expansion';
import { settings } from '../../../environments/settings';

/** Colonnes triables du tableau des professeurs. */
export type ColonneTri = 'prof' | 'nombre' | 'max' | 'secteur' | 'mail';

/** Sens de tri. */
export type SensTri = 'asc' | 'desc';

/**
 * Nombre de variantes de couleur attribuées aux professeurs dans le
 * calendrier (rôles M3 : primary, secondary, tertiary, success, error,
 * surface). Au-delà, les couleurs sont recyclées.
 */
export const PALETTE_PROFS = 6;

/**
 * Borne haute du curseur « max soutenances » : au-delà, la capacité
 * d'encadrement est fixée à la main par l'administration.
 */
export const MAX_SOUTENANCE_AUTORISE = 7;

/**
 * Temporisation (ms) avant l'écriture de la capacité d'encadrement : le
 * curseur émet une valeur à chaque pas de glissement, on n'écrit qu'une fois
 * la manipulation terminée.
 */
export const DELAI_ENREGISTREMENT_MAX_MS = 600;

// Mobile  : liste des professeurs (cases à cocher) au-dessus du calendrier,
//           colonne unique, cibles tactiles ≥ 48 px.
// Desktop : liste sur 2 colonnes au-dessus du calendrier, largeur max 1100 px.
@Component({
  selector: 'app-dispo-prof',
  imports: [
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSliderModule,
    MatTooltipModule,
    ProfsCalendarComponent,
    MatAccordion,
    MatExpansionPanel,
    MatExpansionPanelHeader,
  ],
  templateUrl: './dispo-prof.component.html',
  styleUrl: './dispo-prof.component.scss',
})
export class DispoProfComponent extends ComposantAdmin implements OnDestroy {
  private readonly service = inject(DispoProfService);
  private readonly annuaireService = inject(ProfService);
  private readonly creneauxService = inject(CreneauService);
  private readonly exportService = inject(PlanningExportService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Tous les professeurs ayant déclaré au moins une disponibilité. */
  readonly profs = this.service.profs;

  /** Nombre de variantes de couleur de la légende. */
  readonly paletteProfesseurs = PALETTE_PROFS;

  /** Vrai pendant la lecture des disponibilités. */
  readonly chargement = this.service.chargement;

  /** Message d'erreur de lecture. */
  readonly erreur = this.service.erreur;

  /** Texte de recherche dans la liste des professeurs. */
  readonly recherche = signal<string>('');

  /** `uid` des professeurs cochés. */
  readonly selection = signal<ReadonlySet<string>>(new Set<string>());

  /** Colonne de tri active (`null` : tri par défaut). */
  readonly triColonne = signal<ColonneTri | null>(null);

  /** Sens de tri actif. */
  readonly triSens = signal<SensTri>('asc');

  /** Professeurs affichés dans la liste (après recherche, puis tri). */
  readonly profsAffiches = computed(() => {
    const liste = filtrerProfsDispo(this.profs(), this.recherche(), (prof) => this.secteur(prof));
    const colonne = this.triColonne();
    if (!colonne) {
      return liste;
    }
    const sens = this.triSens() === 'asc' ? 1 : -1;
    return [...liste].sort((a, b) => sens * this.compareColonne(a, b, colonne));
  });

  /** Nombre de professeurs cochés. */
  readonly nombreCoches = computed(() => this.selection().size);

  /**
   * Événements du calendrier : une disponibilité par professeur et par
   * créneau. **Seuls les créneaux des professeurs cochés** dans le tableau
   * `tblProfs` sont affichés.
   */
  readonly evenements = computed<CalendarEvent[]>(() => {
    const selection = this.selection();
    const evenements: CalendarEvent[] = [];
    this.profs().forEach((prof, index) => {
      if (!selection.has(prof.uid)) {
        return;
      }
      for (const dispo of prof.dispos) {
        const intervalle = creneauVersIntervalle(dispo);
        if (!intervalle) {
          continue;
        }
        const classes = ['creneau-evenement', 'prof-evenement', `prof-c${index % PALETTE_PROFS}`];
        classes.push('prof-selectionne');
        evenements.push({
          id: `${prof.uid}_${dispo.creneauId}`,
          // Le nom du professeur est porté par l'événement : il apparaît dans
          // l'infobulle et dans toute vue « agenda » (titre de l'événement).
          title: `${prof.nomComplet} — ${dispo.heureDebut} – ${dispo.heureFin}`,
          start: intervalle.debut,
          end: intervalle.fin,
          cssClass: classes.join(' '),
          meta: { prof, dispo },
        });
      }
    });
    return evenements;
  });

  /** Nombre de disponibilités affichées dans le calendrier. */
  readonly nombreEvenements = computed(() => this.evenements().length);

  /**
   * Légende des couleurs : pour chaque professeur coché, la couleur de ses
   * créneaux dans le planning. La couleur est celle du professeur dans la
   * liste (index stable), pas celle de sa position dans la sélection.
   */
  readonly legendes = computed(() => {
    const selection = this.selection();
    return this.profs()
      .map((prof, index) => ({ prof, couleur: index % PALETTE_PROFS }))
      .filter((entree) => selection.has(entree.prof.uid));
  });

  /**
   * Annuaire des enseignants (API Oasis) indexé par `login` : il apporte le
   * secteur de rattachement et l'adresse professionnelle, absents des
   * documents de disponibilité.
   */
  readonly annuaire = computed<ReadonlyMap<string, Prof>>(
    () => new Map(this.annuaireService.profs().map((prof) => [prof.login, prof])),
  );

  /**
   * Professeurs exportés : tous les professeurs connus (ceux qui ont déclaré
   * des disponibilités **et** ceux qui n'ont renseigné aucun créneau),
   * complétés par l'annuaire des enseignants.
   */
  readonly profsExport = computed(() =>
    completerAvecAnnuaire(this.profs(), this.annuaireService.profs()),
  );

  /**
   * Adresses électroniques des professeurs qui n'ont déclaré **aucune**
   * disponibilité (professeurs connectés sans créneau et enseignants de
   * l'annuaire n'ayant pas répondu), sans doublon.
   */
  readonly mailsSansDispo = computed(() => {
    const mails: string[] = [];
    const vus = new Set<string>();
    for (const prof of this.profsExport()) {
      if (prof.dispos.length > 0) {
        continue;
      }
      const mail = prof.email?.trim().toLowerCase() ?? '';
      if (!mail || vus.has(mail)) {
        continue;
      }
      vus.add(mail);
      mails.push(mail);
    }
    return mails;
  });

  /** `true` pendant la génération du classeur Excel. */
  readonly exportEnCours = signal<boolean>(false);

  /** `uid` des professors dont la capacité est en cours d'enregistrement. */
  readonly enregistrementEnCours = signal<ReadonlySet<string>>(new Set<string>());

  /**
   * Valeurs **brouillon** des curseurs « max soutenances », par `uid`.
   *
   * Elles permettent d'afficher la position du curseur pendant le glissement
   * (avant la validation) et de revenir à la valeur persistée en cas
   * d'échec d'écriture (rollback).
   */
  readonly brouillonMax = signal<ReadonlyMap<string, number>>(new Map<string, number>());

  /** Temporisateurs d'écriture en attente, par `uid`. */
  private readonly temporisateursEnregistrement = new Map<string, number>();

  constructor() {
    super();
    void this.service.charger();
    void this.annuaireService.charger();
    // Les créneaux proposés sont chargés en temps réel : ils constituent les
    // colonnes du planning exporté.
    this.creneauxService.ecouter();
  }

  ngOnDestroy(): void {
    this.creneauxService.arreter();
    this.temporisateursEnregistrement.forEach((minuteur) => window.clearTimeout(minuteur));
    this.temporisateursEnregistrement.clear();
  }

  /**
   * Exporte le planning des professeurs dans un classeur Excel : une ligne
   * par professeur, une colonne « Anglais » (capacité à comprendre l’anglais)
   * puis une colonne par créneau (`X` = disponible).
   *
   * L'export reprend **tous** les professeurs : ceux qui ont déclaré des
   * disponibilités, ceux qui se sont connectés sans renseigner de créneau et
   * les enseignants de l'annuaire qui n'ont pas répondu.
   */
  async exporter(): Promise<void> {
    if (!this.exigerAdmin()) {
      return;
    }
    this.exportEnCours.set(true);
    try {
      const resultat = await this.exportService.exporter(
        this.profsExport(),
        this.creneauxService.creneaux(),
      );
      this.notif.succes(
        `Planning exporté : ${resultat.professeurs} professeur(s), ${resultat.creneaux} créneau(x).`,
      );
    } catch (erreur) {
      console.warn('[MesDispos] Export du planning impossible :', erreur);
      this.notif.erreur(erreur instanceof Error ? erreur.message : "L'export a échoué. Réessayez.");
    } finally {
      this.exportEnCours.set(false);
    }
  }

  /**
   * Copie dans le presse-papiers les adresses électroniques des
   * professeurs n'ayant déclaré aucune disponibilité (une adresse par
   * ligne).
   */
  async copierMailsSansDispo(): Promise<void> {
    if (!this.exigerAdmin()) {
      return;
    }
    const mails = this.mailsSansDispo();
    if (mails.length === 0) {
      this.notif.erreur("Aucun professeur sans disponibilité n'a d'adresse électronique.");
      return;
    }
    const copie = await copierDansPressePapier(mails.join('\n'));
    if (!copie) {
      this.notif.erreur('La copie dans le presse-papiers a échoué. Réessayez.');
      return;
    }
    this.notif.succes(`${mails.length} adresse(s) copiée(s) dans le presse-papiers.`);
  }

  /**
   * Ouvre les disponibilités d'un professeur : le clic sur son nom équivaut
   * à ce qu'il ait été sélectionné dans la liste de la page de connexion.
   *
   * La consultation est « en tant que » : la page `/dispos` affiche les
   * créneaux de **ce** professeur, et l'administrateur peut y ajuster les
   * disponibilités (il a droit d'écriture sur toutes les partitions).
   */
  async ouvrirDisponibilites(prof: ProfDispo): Promise<void> {
    if (!this.exigerAdmin()) {
      return;
    }
    this.auth.consulter({
      uid: prof.uid,
      nomComplet: prof.nomComplet,
      ...(prof.login ? { login: prof.login } : {}),
      ...(prof.nom ? { nom: prof.nom } : {}),
      ...(prof.prenom ? { prenom: prof.prenom } : {}),
    });
    // L'identifiant du professeur est porté par l'URL (`?prof=<uid>`) : la
    // page est rejouable (rechargement, partage du lien) et la consultation
    // est restaurée à partir de l'URL.
    await this.router.navigate([ROUTES.dispos], {
      queryParams: { prof: prof.uid },
    });
  }

  /** Secteur de rattachement d'un professeur (`—` si inconnu). */
  secteur(prof: ProfDispo): string {
    const secteur = this.annuaire().get(prof.login)?.secteur?.trim();
    return secteur && secteur.length > 0 ? secteur : '—';
  }

  /** Adresse professionnelle d'un professeur (`null` si inconnue). */
  mail(prof: ProfDispo): string | null {
    const mail =
      this.annuaire().get(prof.login)?.mailPro?.trim() ?? prof.email?.trim() ?? null;
    return mail && mail.length > 0 ? mail : null;
  }

  /**
   * Nombre de créneaux **déclarés** par un professeur : tous les créneaux
   * qu'il a rendus disponibles, cochés ou non. La case à cocher ne modifie
   * que la mise en évidence dans le calendrier, pas le décompte.
   */
  nombreCreneauxPlannifies(prof: ProfDispo): number {
    return prof.dispos.length;
  }

  /**
   * Adresse `mailto:` pour contacter un professeur (sujet et corps préremplis).
   * `null` si l'adresse professionnelle est inconnue.
   */
  lienMail(prof: ProfDispo): string | null {
    const mail = this.mail(prof);
    if (!mail) {
      return null;
    }
    const sujet = 'Vos disponibilités — MesDispos';
    const corps = `Bonjour ${prof.prenom || prof.nomComplet},\n\n. N'oubliez pas de saisir l'ensemble de vos disponibilités pour les soutenances de mémoire avant le 31 janvier afin que nous puissions plannifier l'ensemble de ses soutenances au plus vite`;
    return `mailto:${mail}?subject=${encodeURIComponent(sujet)}&body=${encodeURIComponent(corps)}`;
  }

  /**
   * Capacité d'encadrement du professeur (nombre maximal de soutenances).
   * `0` lorsque la capacité n'a pas été renseignée.
   */
  maxSoutenance(prof: ProfDispo): number {
    return prof.maxSoutenance ?? 0;
  }

  /**
   * Compare deux professeurs selon une colonne triable. Renvoie un nombre
   * négatif, nul ou positif (convention `Array.prototype.sort`).
   */
  private compareColonne(a: ProfDispo, b: ProfDispo, colonne: ColonneTri): number {
    switch (colonne) {
      case 'nombre':
        return this.nombreCreneauxPlannifies(a) - this.nombreCreneauxPlannifies(b);
      case 'max':
        return this.maxSoutenance(a) - this.maxSoutenance(b);
      case 'secteur':
        return this.compareTexte(this.secteur(a), this.secteur(b));
      case 'mail':
        return this.compareTexte(this.mail(a) ?? '', this.mail(b) ?? '');
      case 'prof':
      default:
        return this.compareTexte(a.nomComplet, b.nomComplet);
    }
  }

  /** Comparaison textuelle insensible à la casse et aux accents. */
  private compareTexte(a: string, b: string): number {
    return a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true });
  }

  /**
   * Tri par colonne : un premier clic sur une colonne trie par ordre
   * croissant, un second clic inverse le sens, un clic sur une autre colonne
   * change de colonne (réinitialisant le sens en croissant).
   */
  trier(colonne: ColonneTri): void {
    if (this.triColonne() === colonne) {
      this.triSens.set(this.triSens() === 'asc' ? 'desc' : 'asc');
      return;
    }
    this.triColonne.set(colonne);
    this.triSens.set('asc');
  }

  /** `aria-sort` de l'en-tête de colonne (pour les lecteurs d'écran). */
  ariaSort(colonne: ColonneTri): 'ascending' | 'descending' | 'none' {
    if (this.triColonne() !== colonne) {
      return 'none';
    }
    return this.triSens() === 'asc' ? 'ascending' : 'descending';
  }

  /** Icône de tri de l'en-tête (vide si la colonne n'est pas triée). */
  iconeTri(colonne: ColonneTri): string {
    if (this.triColonne() !== colonne) {
      return 'unfold_more';
    }
    return this.triSens() === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  /** Met à jour le texte de recherche à partir de l'événement `input`. */
  surRecherche(evenement: Event): void {
    this.recherche.set((evenement.target as HTMLInputElement).value);
  }

  /** Coche / décoche un professeur. */
  basculer(uid: string, coche: boolean): void {
    this.selection.set(basculerValeur(this.selection(), uid, coche));
  }

  /** `true` si le professeur est coché. */
  estCoche(uid: string): boolean {
    return this.selection().has(uid);
  }

  /** Coche tous les professeurs affichés (après recherche). */
  toutCocher(): void {
    this.selection.set(
      avecValeurs(
        this.selection(),
        this.profsAffiches().map((prof) => prof.uid),
      ),
    );
  }

  /** Décoche tous les professeurs. */
  toutDecocher(): void {
    this.selection.set(new Set<string>());
  }

  /** Bouton « Réessayer ». */
  recharger(): void {
    void this.service.charger();
  }

  /**
   * Valeur maximale du curseur « max soutenances » (borne haute du slider).
   */
  readonly maxSoutenanceAutorise = MAX_SOUTENANCE_AUTORISE;

  /**
   * Valeur affichée par le curseur : le brouillon en cours de manipulation,
   * sinon la valeur persistée (`0` si elle n'a jamais été renseignée).
   */
  valeurMax(prof: ProfDispo): number {
    const brouillon = this.brouillonMax().get(prof.uid);
    if (brouillon !== undefined) {
      return brouillon;
    }
    return prof.maxSoutenance ?? 0;
  }

  /**
   * Mémorise la position du curseur pendant le glissement et programme
   * l'enregistrement : la valeur n'est écrite dans Firestore qu'après une
   * courte temporisation (fin de manipulation).
   */
  surBrouillonMax(prof: ProfDispo, valeur: number): void {
    const borne = Math.round(valeur);
    const brouillon = new Map(this.brouillonMax());
    brouillon.set(prof.uid, borne);
    this.brouillonMax.set(brouillon);
    this.programmerEnregistrement(prof, borne);
  }

  /**
   * Retarde l'écriture de la capacité : le curseur émet une valeur à chaque
   * pas de glissement, on n'écrit qu'une fois la manipulation terminée.
   */
  private programmerEnregistrement(prof: ProfDispo, valeur: number): void {
    const existant = this.temporisateursEnregistrement.get(prof.uid);
    if (existant !== undefined) {
      window.clearTimeout(existant);
    }
    const minuteur = window.setTimeout(() => {
      this.temporisateursEnregistrement.delete(prof.uid);
      void this.enregistrerMaxSoutenance(prof, valeur);
    }, DELAI_ENREGISTREMENT_MAX_MS);
    this.temporisateursEnregistrement.set(prof.uid, minuteur);
  }

  /**
   * Enregistre la capacité d'encadrement d'un professeur
   * (`users/{uid}.max_soutenance`) à partir de la valeur du curseur.
   *
   * En cas d'échec, le curseur revient à la valeur persistée (rollback).
   */
  async enregistrerMaxSoutenance(prof: ProfDispo, valeur: number): Promise<void> {
    if (!this.exigerAdmin()) {
      return;
    }
    const borne = Math.round(valeur);
    if (!Number.isInteger(borne) || borne < 0) {
      this.notif.erreur('Le nombre maximal de soutenances doit être un entier positif.');
      this.rafraichirCurseur(prof);
      return;
    }
    await this.ecrireMaxSoutenance(prof, borne);
  }

  /** Écrit la capacité d'encadrement et gère l'état « en cours » / erreurs. */
  private async ecrireMaxSoutenance(prof: ProfDispo, valeur: number): Promise<void> {
    this.enregistrementEnCours.set(avecValeurs(this.enregistrementEnCours(), prof.uid));
    try {
      const ok = await this.service.definirMaxSoutenance(prof.uid, valeur);
      if (!ok) {
        this.notif.erreur("La capacité du professeur n'a pas été enregistrée. Réessayez.");
        this.rafraichirCurseur(prof);
        return;
      }
      const brouillon = new Map(this.brouillonMax());
      brouillon.delete(prof.uid);
      this.brouillonMax.set(brouillon);
    } finally {
      const enCours = new Set(this.enregistrementEnCours());
      enCours.delete(prof.uid);
      this.enregistrementEnCours.set(enCours);
    }
  }

  /**
   * Remet le curseur dans l'état du modèle : après un refus ou un échec
   * d'écriture (rollback), la valeur affichée est la valeur persistée.
   */
  private rafraichirCurseur(prof: ProfDispo): void {
    const brouillon = new Map(this.brouillonMax());
    brouillon.delete(prof.uid);
    this.brouillonMax.set(brouillon);
  }

  protected readonly settings = settings;
}
