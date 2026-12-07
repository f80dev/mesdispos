import { A11yModule } from '@angular/cdk/a11y';
import {
  Component,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelect, MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';

import { AuthService } from '../../core/auth.service';
import { CookieService } from '../../core/cookie.service';
import { AdminService } from '../../core/admin.service';
import { ROUTES } from '../../app.routes';
import { ThemeSwitcherComponent } from '../../layout/theme-switcher.component';
import { filtrerProfs, type Prof } from '../../data/prof.service';
import { LoginsService } from '../../data/logins.service';
import { profilDepuisProf, profilDepuisSaisieLibre } from '../../data/profil.service';
import { LONGUEUR_NOM_MAX } from '../../shared/date.util';
import { sha256Hex } from '../../shared/sha256.util';
import { MatExpansionPanel, MatExpansionPanelHeader } from '@angular/material/expansion';
import packageJson from '../../../../package.json';
import { settings } from '../../../environments/settings';

/** Valeur synthétique du sélecteur : « je ne suis pas dans la liste ». */
export const CHOIX_AUTRE = '__autre__';

// Mobile : carte unique centrée, liste déroulante ≥ 48 px, aucun scroll
//           horizontal à 375 px.
// Desktop: carte centrée 420 px max, liste déroulante + bouton.
@Component({
  selector: 'app-login',
  imports: [
    ReactiveFormsModule,
    A11yModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatExpansionPanel,
    MatExpansionPanelHeader,
    ThemeSwitcherComponent,
  ],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly auth = inject(AuthService);
  private readonly cookie = inject(CookieService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly loginsService = inject(LoginsService);
  private readonly adminService = inject(AdminService);

  private readonly champ = viewChild<ElementRef<HTMLInputElement>>('champ');
  private readonly liste = viewChild<MatSelect>('liste');

  readonly maxLength = LONGUEUR_NOM_MAX;
  /** Version de l'application, lue dans `package.json`. */
  readonly version = packageJson.version;
  readonly choixAutre = CHOIX_AUTRE;

  /**
   * Formulaire du mode « nom seul » : `prof` porte le `login` de l'enseignant
   * choisi dans la liste, `prenom` ne sert qu'au saisie libre (« Autre nom »).
   *
   * Aucun validateur `required` : la liste déroulante vide ne doit pas
   * s'afficher en état d'erreur Material (rouge) — c'est le bouton
   * « Continuer » qui est désactivé tant qu'aucun nom n'est choisi.
   */
  readonly formulaire = this.fb.group({
    prof: [''],
    prenom: ['', Validators.maxLength(LONGUEUR_NOM_MAX)],
  });

  /**
   * Formulaire de l'espace administrateur : le mot de passe saisi n'est
   * jamais stocké ailleurs que dans le contrôle (jamais en clair dans le
   * Firestore : seule son empreinte SHA-256 est transmise).
   */
  readonly formulaireAdmin = this.fb.group({
    motDePasse: [''],
  });

  /** Enseignants proposés, chargés depuis la collection `users` (logins possibles). */
  readonly profs = this.loginsService.logins;
  readonly chargementProfs = this.loginsService.chargement;
  readonly erreurProfs = this.loginsService.erreur;

  /** Requête de filtrage saisie par l'utilisateur (nom / prénom). */
  readonly filtre = signal<string>('');

  /** Enseignants correspondant au filtre (nom ou prénom). */
  readonly profsFiltres = computed(() => filtrerProfs(this.profs(), this.filtre()));

  /**
   * Vrai quand la liste **complète** des professeurs est disponible.
   *
   * La connexion administrateur n'est autorisée qu'une fois cette liste
   * chargée : tant que le chargement est en cours (ou a échoué), les
   * boutons d'administration restent désactivés.
   */
  readonly listeProfetesComplete = computed(
    () => !this.chargementProfs() && !this.erreurProfs() && this.profs().length > 0,
  );

  /** Vrai quand un filtre est actif mais ne retourne aucun résultat. */
  readonly filtreSansResultat = computed(
    () => this.filtre().trim().length > 0 && this.profsFiltres().length === 0,
  );

  /** Met à jour le filtre de recherche. */
  filtrer(valeur: string): void {
    this.filtre.set(valeur);
  }

  /**
   * Choix courant du sélecteur (`login` ou `CHOIX_AUTRE`).
   *
   * Signal **explicite** (et non dérivé de `valueChanges`) : le contrôle est
   * désactivé pendant le chargement de la liste, or un contrôle désactivé
   * n'émet plus `valueChanges` — la sélection mémorisée par le cookie
   * risquerait alors de ne jamais être prise en compte.
   */
  readonly choix = signal<string>('');

  /** Saisie libre courante. */
  readonly prenom = toSignal(this.formulaire.controls.prenom.valueChanges, { initialValue: '' });

  /** Vrai lorsque la saisie libre est active (option « Autre nom »). */
  readonly saisieLibre = computed(() => this.choix() === CHOIX_AUTRE);

  /** « Continuer » reste désactivé tant qu'aucun enseignant n'est choisi. */
  readonly peutContinuer = computed(() =>
    this.saisieLibre() ? this.prenom().trim().length > 0 : this.choix().length > 0,
  );

  /** Route initialement demandée (`?retour=/admin/import` ou `?retour=/dispos`). */
  private readonly retour = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('retour'))),
    { initialValue: null },
  );

  /** Vrai quand l'utilisateur tente d'atteindre l'espace administrateur. */
  readonly demandeAdmin = computed(() => this.retour() === ROUTES.admin);

  readonly enCoursAdmin = signal<boolean>(false);
  readonly erreurAdmin = signal<string | null>(null);
  readonly uidAdmin = signal<string | null>(null);

  /**
   * Vrai pendant la connexion administrateur **par mot de passe** : le
   * contrôle automatique déclenché par l'ouverture de la session Firebase
   * anonyme ne doit pas conclure à un refus (la fiche `admins/{uid}` n'existe
   * pas encore à cet instant — elle est créée juste après).
   */
  private connexionMotDePasseEnCours = false;

  /** Message d'erreur de la session « nom seul » (nom invalide). */
  readonly erreur = signal<string | null>(null);

  constructor() {
    // Le sélecteur est désactivé tant que la liste des enseignants n'est pas
    // arrivée (en cas d'échec, la saisie libre reste possible).
    effect(() => {
      const controle = this.formulaire.controls.prof;
      if (this.chargementProfs()) {
        controle.disable({ emitEvent: false });
      } else {
        controle.enable({ emitEvent: false });
      }
    });

    // La liste déroulante prend le focus à l'ouverture de /login, pour que le
    // parcours complet tienne en moins de 3 interactions au pouce.
    afterNextRender(() => {
      void this.loginsService.charger().then(() => {
        this.reprendreNomDuCookie();
        if (this.erreurProfs()) {
          // Liste indisponible : on bascule d'emblée en saisie libre.
          this.selectionner(CHOIX_AUTRE);
        } else {
          this.liste()?.focus();
        }
      });
    });

    // Le champ de saisie libre prend le focus dès qu'il apparaît (il n'existe
    // qu'en mode « Autre nom »). `viewChild` étant un signal, l'effet est
    // rejoué dès que l'élément est rendu.
    //
    // Le focus est posé avec un petit délai : à la fermeture du panneau
    // `mat-select`, Material rend le focus à son déclencheur — il faut donc
    // passer **après** cette restauration, sinon le champ libre ne le garde
    // pas.
    effect(() => {
      const champ = this.champ();
      if (this.saisieLibre() && champ) {
        setTimeout(() => champ.nativeElement.focus(), 250);
      }
    });

    // Retour d'une connexion Google par redirect (mobile) : la session admin
    // est restaurée par `onAuthStateChanged` après le rechargement. On vérifie
    // alors les droits et on ouvre l'import si l'utilisateur est autorisé.
    effect(() => {
      const admin = this.auth.sessionAdmin();
      if (admin && this.demandeAdmin() && !this.connexionMotDePasseEnCours) {
        void this.verifierEtOuvrir(admin.uid);
      }
    });

    // Filtre réduit à un seul enseignant : cet enseignant est
    // automatiquement sélectionné (le choix reste explicite côté bouton
    // « Continuer », on ne connecte jamais tout seul).
    effect(() => {
      const resultats = this.profsFiltres();
      if (resultats.length !== 1) {
        return;
      }
      const seul = resultats[0];
      if (!seul || this.saisieLibre() || this.choix() === seul.login) {
        return;
      }
      this.selectionner(seul.login);
    });
  }

  /** Enseignant correspondant au `login` sélectionné. */
  private profChoisi(): Prof | null {
    const login = this.choix();
    if (!login || login === CHOIX_AUTRE) {
      return null;
    }
    return this.profs().find((prof) => prof.login === login) ?? null;
  }

  /**
   * Pré-sélection : si le cookie contient le nom d'un enseignant connu, on
   * le sélectionne dans la liste ; sinon on bascule en saisie libre afin que
   * l'utilisateur retrouve exactement ce qu'il avait saisi.
   */
  private reprendreNomDuCookie(): void {
    const nomCookie = this.cookie.lireNom();
    if (!nomCookie) {
      return;
    }
    const prof = this.profs().find((p) => p.nomComplet === nomCookie);
    if (prof) {
      this.selectionner(prof.login);
    } else {
      this.formulaire.controls.prenom.setValue(nomCookie);
      this.selectionner(CHOIX_AUTRE);
    }
  }

  /**
   * Applique un choix : le signal `choix` (source de vérité de l'affichage) et
   * le contrôle de formulaire sont mis à jour de concert.
   */
  private selectionner(valeur: string): void {
    this.choix.set(valeur);
    this.formulaire.controls.prof.setValue(valeur);
  }

  /** Changement de sélection dans la liste déroulante. */
  choisir(valeur: string): void {
    this.selectionner(valeur);
    if (this.saisieLibre()) {
      this.formulaire.controls.prenom.setValue('');
    }
  }

  /** Relance le chargement de la liste des enseignants. */
  reessayerProfs(): void {
    this.loginsService.reessayer();
  }

  /** Soumission du formulaire « nom seul ». */
  async continuer(): Promise<void> {
    if (!this.peutContinuer()) {
      return;
    }
    const prof = this.profChoisi();
    const nom = this.saisieLibre() ? this.prenom() : (prof?.nomComplet ?? '');
    if (!nom.trim()) {
      return;
    }
    // Une session « nom seul » n'ouvre pas l'espace administrateur : on
    // renvoie le professeur vers ses disponibilités.
    const cible =
      this.demandeAdmin() && !this.auth.sessionAdmin()
        ? ROUTES.dispos
        : (this.retour() ?? ROUTES.dispos);
    this.erreur.set(null);
    // Identité persistée dans `users/{uid}` : `login`, `nom` et `prénom`.
    const identite = this.saisieLibre()
      ? profilDepuisSaisieLibre(this.prenom())
      : prof
        ? profilDepuisProf({
            login: prof.login,
            nom: prof.nom,
            prenom: prof.prenom,
            email: prof.mailPro,
            statut: prof.statut,
            secteur: prof.secteur,
            secteur2: prof.secteur2,
            typeEnseignant: prof.typeEnseignant,
          })
        : undefined;
    const ok = await this.auth.connecterParNom(nom, identite);
    if (ok) {
      // L'identifiant du professeur est porté par l'URL (`/dispos?prof=<uid>`) :
      // la page ouverte est ainsi celle du professeur connecté — URL
      // partageable et rejouable.
      const uid = this.auth.user()?.uid;
      if (uid && cible.split('?')[0] === ROUTES.dispos) {
        await this.router.navigate([ROUTES.dispos], { queryParams: { prof: uid } });
      } else {
        await this.router.navigateByUrl(cible);
      }
    } else {
      this.erreur.set(this.auth.erreur() ?? 'Nom invalide.');
    }
  }

  /**
   * Connexion administrateur : **Google** (Firebase Auth). L'uid obtenu doit
   * exister dans la collection `admins` pour ouvrir `/admin/import`.
   */
  async connecterAdmin(): Promise<void> {
    if (!this.listeProfetesComplete()) {
      this.erreurAdmin.set(
        'Chargement de la liste des professeurs en cours. Réessayez dans un instant.',
      );
      return;
    }
    this.erreurAdmin.set(null);
    this.uidAdmin.set(null);
    this.uidVerifie = null;
    this.enCoursAdmin.set(true);
    try {
      const ok = await this.auth.connecterGoogle();
      if (!ok) {
        this.erreurAdmin.set(this.auth.erreur() ?? 'Connexion administrateur impossible.');
        return;
      }
      const uid = this.auth.sessionAdmin()?.uid ?? null;
      if (uid) {
        await this.verifierEtOuvrir(uid);
      }
    } finally {
      this.enCoursAdmin.set(false);
    }
  }

  /**
   * Connexion administrateur **par mot de passe** (ni e-mail, ni compte
   * tiers) : une session Firebase **anonyme** est ouverte, puis la fiche
   * `admins/{uid}` est créée. `firestore.rules` n'accepte cette écriture que
   * si l'empreinte SHA-256 du mot de passe correspond à celle stockée dans
   * `config/admin` — la comparaison se fait donc côté serveur, sans que le
   * secret transite en clair.
   */
  async connecterAdminParMotDePasse(): Promise<void> {
    if (!this.listeProfetesComplete()) {
      this.erreurAdmin.set(
        'Chargement de la liste des professeurs en cours. Réessayez dans un instant.',
      );
      return;
    }
    const motDePasse = this.formulaireAdmin.controls.motDePasse.value.trim();
    if (!motDePasse) {
      this.erreurAdmin.set('Saisissez le mot de passe administrateur.');
      return;
    }
    this.erreurAdmin.set(null);
    this.uidAdmin.set(null);
    this.uidVerifie = null;
    this.enCoursAdmin.set(true);
    this.connexionMotDePasseEnCours = true;
    try {
      const connecte = await this.auth.connecterAnonymeAdmin();
      if (!connecte) {
        this.erreurAdmin.set(this.auth.erreur() ?? 'Connexion administrateur impossible.');
        return;
      }
      const uid = this.auth.sessionAdmin()?.uid ?? null;
      if (!uid) {
        this.erreurAdmin.set('Connexion administrateur impossible.');
        return;
      }
      try {
        await this.adminService.autoriserParMotDePasse(uid, sha256Hex(motDePasse));
      } catch (erreur) {
        this.erreurAdmin.set(this.messageEchecAdmin(erreur));
        return;
      }
      await this.router.navigateByUrl(this.retour() ?? ROUTES.admin);
    } finally {
      this.connexionMotDePasseEnCours = false;
      this.enCoursAdmin.set(false);
      this.formulaireAdmin.controls.motDePasse.setValue('');
    }
  }

  /** Dernier `uid` dont les droits ont été vérifiés (évite les appels en boucle). */
  private uidVerifie: string | null = null;

  /**
   * Message d'échec de la connexion administrateur par mot de passe.
   *
   * Le refus vient des règles de sécurité : soit l'empreinte ne correspond
   * pas à celle de `config/admin` (mot de passe différent), soit le document
   * `config/admin` est absent (la comparaison côté serveur échoue alors sur
   * une valeur nulle), soit les règles ne sont pas déployées sur le projet.
   * Le code d'erreur est renvoyé tel quel pour que l'humain puisse trancher.
   */
  private messageEchecAdmin(erreur: unknown): string {
    const code =
      typeof (erreur as { code?: unknown })?.code === 'string'
        ? (erreur as { code: string }).code
        : '';
    console.warn('[MesDispos] Connexion administrateur refusée :', code, erreur);
    const base =
      'Mot de passe incorrect, ou document « config/admin » absent de la console Firebase (champ « empreinte »).';
    if (!code) {
      return base;
    }
    return `${base} (code Firestore : ${code})`;
  }

  /**
   * Vérifie `admins/{uid}` puis ouvre l'import. Sinon, affiche l'erreur et
   * l'identifiant à inscrire dans la console Firebase.
   */
  private async verifierEtOuvrir(uid: string): Promise<void> {
    if (this.uidVerifie === uid) {
      return;
    }
    this.uidVerifie = uid;
    this.uidAdmin.set(uid);
    if (await this.adminService.verifier(uid)) {
      await this.router.navigateByUrl(ROUTES.admin);
      return;
    }
    this.erreurAdmin.set(
      "Accès refusé : ce compte Google n'est pas administrateur. Ajoutez le document admins/" +
        `${uid} depuis la console Firebase.`,
    );
  }

  protected readonly settings = settings;
}
