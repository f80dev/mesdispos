import {
  Component,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatRadioChange, MatRadioModule } from '@angular/material/radio';
import { ActivatedRoute, Router } from '@angular/router';

import { ROUTES } from '../../app.routes';

import { CreneauCardComponent } from './creneau-card.component';
import { CreneauCalendarComponent } from './creneau-calendar.component';
import { AuthService } from '../../core/auth.service';
import { NB_CRENEAUX_MIN } from '../../core/dispo.guard';
import { NotifService } from '../../core/notif.service';
import { RappelService } from '../../core/rappel.service';
import { CreneauService } from '../../data/creneau.service';
import { DispoService } from '../../data/dispo.service';
import { ProfilService } from '../../data/profil.service';
import { StatistiquesService } from '../../data/statistiques.service';
import { filtrerParRecherche } from '../../data/prof.service';
import { DateGroupPipe } from '../../layout/date-group.pipe';
import { grouperParJour } from '../../shared/date.util';
import type { Creneau } from '../../data/models';

// Mobile: liste des « Créneaux disponibles » en tête, puis le calendrier des
//           « Mes disponibilités (N) » (vue « jour ») — une colonne, lignes
//           ≥ 48 px.
// Desktop: liste des créneaux disponibles au-dessus du calendrier de vos
//           disponibilités, largeur max 1100 px.
@Component({
  selector: 'app-dispos-page',
  imports: [
    CreneauCalendarComponent,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatRadioModule,
  ],
  templateUrl: './dispos-page.component.html',
  styleUrl: './dispos-page.component.scss',
})
export class DisposPageComponent implements OnDestroy {
  private readonly creneauxService = inject(CreneauService);
  private readonly dispoService = inject(DispoService);
  private readonly auth = inject(AuthService);
  private readonly notif = inject(NotifService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** Profil du professeur (identité + préférence « soutenance en anglais »). */
  private readonly profilService = inject(ProfilService);

  /** Compteurs globaux de participation (temps réel). */
  private readonly statistiques = inject(StatistiquesService);

  /** Nombre total de professeurs connus de l'application. */
  readonly nombreProfesseurs = this.statistiques.total;

  /** Nombre de professeurs ayant déclaré au moins une disponibilité. */
  readonly nombreRepondants = this.statistiques.repondants;

  /**
   * Liste des professeurs connus avec leur nombre de créneaux renseignés
   * (compteur `users/{uid}.nbDispos`, mis à jour en temps réel).
   */
  readonly professeurs = this.statistiques.professeurs;

  /** Texte de recherche dans la liste des professeurs. */
  readonly rechercheProfs = signal<string>('');

  /** Professeurs affichés (après recherche), triés par nom. */
  readonly professeursAffiches = computed(() =>
    filtrerParRecherche(
      this.professeurs(),
      this.rechercheProfs(),
      (prof) => `${prof.nomComplet} ${prof.login}`,
    ),
  );
  /**
   * Préférence « peut suivre des soutenances en anglais » : lue dans
   * `users/{uid}.soutenanceAnglais` (document de profil).
   */
  readonly soutenanceAnglais = computed(
    () => this.profilService.profil()?.soutenanceAnglais === true,
  );

  /**
   * Valeur de la liste déroulante « Peut-il suivre des soutenances en
   * anglais ? » : `''` (aucune réponse, valeur par défaut), `'oui'` ou
   * `'non'`.
   */
  readonly choixAnglais = signal<'' | 'oui' | 'non'>('');

  /** `true` pendant l'écriture de la préférence (champ désactivé). */
  readonly enregistrementAnglais = signal<boolean>(false);

  /** Identifiants des créneaux retenus (coloration du calendrier). */
  readonly idsSelectionnes = this.dispoService.idsSelectionnes;

  /** Créneaux retenus par l'utilisateur — compteur et liste de la section. */
  readonly creneauxRetenus = this.dispoService.retenus;

  /**
   * **Tous** les créneaux proposés (retenus ou non) — source du calendrier :
   * chaque créneau y est positionné, rouge quand le professeur ne s'est pas
   * déclaré disponible, vert quand il l'a fait.
   */
  readonly creneauxDuCalendrier = this.creneauxService.creneaux;

  /** Groupes de jours pour la section « Créneaux disponibles ». */
  readonly groupesDisponibles = computed(() => grouperParJour(this.dispoService.disponibles()));

  /** Compteur temps réel « Mes disponibilités (N) » (F3). */
  readonly nombreRetenus = this.dispoService.nombreRetenus;

  /**
   * Consultation « en tant que » : professeur dont les disponibilités sont
   * ouvertes depuis l'espace administrateur (clic sur son nom dans le module
   * « disponibilités des professeurs »).
   */
  readonly consultation = this.auth.consultation;

  /** `true` lorsqu'une consultation « en tant que » est ouverte. */
  readonly enConsultation = computed(() => this.consultation() !== null);

  /** Nom du professeur consulté (`null` hors consultation). */
  readonly nomConsultation = computed(() => this.consultation()?.nomComplet ?? '');

  /**
   * `uid` du professeur consulté, lu dans l'URL (`?prof=<uid>`).
   *
   * `null` hors consultation : l'utilisateur consulte ses propres
   * disponibilités.
   */
  readonly uidConsulte = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('prof'))),
    { initialValue: null },
  );

  /** Compteur temps réel « Créneaux disponibles (N) ». */
  readonly nombreDisponibles = computed(() => this.dispoService.disponibles().length);

  /** Chargement tant qu'un `onSnapshot` n'a pas répondu. */
  readonly chargement = computed(
    () => this.creneauxService.chargement() || this.dispoService.chargement(),
  );

  /** Message d'erreur de lecture (avec action « Réessayer »). */
  readonly erreur = computed(() => this.creneauxService.erreur() ?? this.dispoService.erreur());

  /**
   * Fenêtre d'avertissement du seuil minimal — **confirmation** au milieu de
   * l'écran.
   *
   * Le service est aussi piloté par le guard de sortie : quand le professeur
   * tente de quitter la page sans 4 créneaux, la fenêtre s'ouvre et attend
   * son choix (« Revenir sur la page » ou « Quitter »).
   */
  private readonly rappelService = inject(RappelService);

  /** `true` tant que la fenêtre d'avertissement est affichée. */
  readonly rappelVisible = this.rappelService.visible;

  /** Message affiché dans la fenêtre d'avertissement. */
  readonly rappelMessage = this.rappelService.message;

  constructor() {
    this.creneauxService.ecouter();
    this.statistiques.ecouter();
    effect(() => {
      const preference = this.profilService.profil()?.soutenanceAnglais;
      this.choixAnglais.set(preference === true ? 'oui' : preference === false ? 'non' : '');
    });
    // Consultation « en tant que » : la partition lue change, on réécoute
    // les disponibilités du professeur consulté.
    effect(() => {
      const consultation = this.auth.consultation();
      // Session administratrice sans consultation ouverte : on n'écoute
      // encore aucune partition — la consultation est d'abord rétablie à
      // partir de l'URL (`?prof=<uid>`), puis l'écoute suit.
      if (!consultation && this.auth.sessionAdmin()) {
        return;
      }
      untracked(() => this.dispoService.ecouter());
    });
    // L'identifiant du professeur consulté est porté par l'URL
    // (`/dispos?prof=<uid>`) : la consultation est restaurée à partir de lui
    // (rechargement de page, lien partagé).
    effect(() => {
      const uid = this.uidConsulte();
      if (!uid) {
        return;
      }
      // La consultation « en tant que » est réservée à l'administrateur :
      // un professeur ne consulte que ses propres disponibilités.
      if (!this.auth.sessionAdmin()) {
        return;
      }
      if (this.auth.consultation()?.uid === uid) {
        return;
      }
      untracked(() => void this.ouvrirConsultation(uid));
    });
    // Fenêtre d'avertissement : si le professeur atteint le seuil pendant
    // qu'elle est ouverte, elle se referme aussitôt et la navigation en
    // attente est autorisée (le rappel n'a plus lieu d'être).
    effect(() => {
      if (this.rappelVisible() && this.nombreRetenus() >= NB_CRENEAUX_MIN) {
        this.rappelService.repondre('quitter');
      }
    });
  }

  ngOnDestroy(): void {
    this.creneauxService.arreter();
    this.dispoService.arreter();
    this.statistiques.arreter();
    // La popup de rappel est liée à cette page : elle se referme et son
    // retour automatique est annulé si la page est quittée autrement.
    this.rappelService.masquer();
    // Consultation administrateur refermée dès que l'on quitte la page.
    if (this.auth.sessionAdmin()) {
      this.auth.arreterConsultation();
    }
  }

  /** F4 — le clic EST l'enregistrement : mise à jour optimiste + écriture immédiate. */
  basculer(creneau: Creneau): void {
    void this.dispoService.basculer(creneau);
  }

  /**
   * « Revenir sur la page » : la navigation demandée est annulée, le
   * professeur continue à saisir ses disponibilités.
   */
  revenirSurLaPage(): void {
    this.rappelService.repondre('revenir');
  }

  /**
   * « Quitter » : la navigation demandée est autorisée, même si le seuil
   * minimal de créneaux n'est pas atteint.
   */
  quitterPage(): void {
    this.rappelService.repondre('quitter');
  }

  /**
   * Ouvre la consultation « en tant que » à partir de l'`uid` porté par
   * l'URL. L'identité du professeur est relue depuis `users/{uid}`.
   */
  async ouvrirConsultation(uid: string): Promise<void> {
    await this.auth.consulterParUid(uid);
  }

  /**
   * Referme la consultation « en tant que » : on revient à ses propres
   * disponibilités — ou à l'espace administrateur si l'on est administrateur.
   */
  async quitterConsultation(): Promise<void> {
    this.auth.arreterConsultation();
    if (this.auth.sessionAdmin()) {
      await this.router.navigateByUrl(ROUTES.adminDispos);
      return;
    }
    // L'identifiant du professeur retiré de l'URL : on consulte de nouveau
    // ses propres disponibilités.
    await this.router.navigate([ROUTES.dispos], { queryParams: {} });
    this.dispoService.ecouter();
  }

  estEnCours(creneauId: string): boolean {
    return this.dispoService.estEnCours(creneauId);
  }

  /** Met à jour le texte de recherche des professeurs à partir de l'input. */
  surRechercheProfs(evenement: Event): void {
    this.rechercheProfs.set((evenement.target as HTMLInputElement).value);
  }

  /** Nombre minimal de créneaux à retenir pour quitter la page. */
  readonly seuilMinimum = NB_CRENEAUX_MIN;

  /** Bouton « Réessayer » de l'état d'erreur (F3). */
  reessayerLecture(): void {
    this.creneauxService.reecouter();
    this.dispoService.reecouter();
  }

  /**
   * Sélection dans la liste déroulante « Oui / Non ».
   *
   * L'écriture est **immédiate** (comme le clic sur un créneau) : la valeur
   * choisie est appliquée localement puis `users/{uid}.soutenanceAnglais` est
   * écrit. En cas d'échec, la valeur est remise à sa valeur précédente et un
   * message « Réessayer » s'affiche.
   */
  async choisirAnglais(evenement: MatRadioChange): Promise<void> {
    const valeur: unknown = evenement.value;
    const nouveau: '' | 'oui' | 'non' =
      valeur === 'oui' || valeur === 'non' ? (valeur as 'oui' | 'non') : '';
    const precedent = this.choixAnglais();
    this.choixAnglais.set(nouveau);
    if (nouveau === '') {
      return;
    }
    const ok = await this.definirSoutenanceAnglais(nouveau === 'oui');
    if (!ok) {
      this.choixAnglais.set(precedent);
    }
  }

  /**
   * Case à cocher « je peux suivre des soutenances en anglais ».
   *
   * L'écriture est **immédiate** (comme le clic sur un créneau) : mise à jour
   * optimiste, puis `users/{uid}.soutenanceAnglais`. En cas d'échec, l'état
   * est remis à sa valeur précédente et un message « Réessayer » s'affiche.
   */
  async definirSoutenanceAnglais(valeur: boolean): Promise<boolean> {
    const uid = this.auth.uidEcriture();
    if (!uid) {
      this.notif.info('Session expirée : reconnectez-vous pour enregistrer cette préférence.');
      return false;
    }
    this.enregistrementAnglais.set(true);
    try {
      const ok = await this.profilService.definirSoutenanceAnglais(uid, valeur);
      if (!ok) {
        this.notif.reessayer('Enregistrement impossible. Réessayer', () => {
          void this.definirSoutenanceAnglais(valeur);
        });
      }
      return ok;
    } finally {
      this.enregistrementAnglais.set(false);
    }
  }
}
