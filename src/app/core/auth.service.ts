import { Injectable, inject, signal } from '@angular/core';
import type { Unsubscribe, User as FirebaseUser } from 'firebase/auth';

import { MESSAGE_CONFIG_MANQUANTE, chargerAuth, firebaseAuth } from './firebase';
import { CookieService } from './cookie.service';
import { normaliserNom } from '../shared/date.util';
import { sha256Hex } from '../shared/sha256.util';
import { firebaseConfigure } from '../../environments/firebase.config';
import { ProfilService, type IdentiteProf } from '../data/profil.service';

/**
 * Forme **unifiée** de l'identité. Deux sessions coexistent :
 *  - session « nom seul »  → `{ uid: 'anon_<sha256[:12]>', displayName, session: 'nom' }`
 *    (cookie `mesdispos_nom`, aucune session Firebase) ;
 *  - session « Firebase »  → `{ uid: <uid Google>, displayName, session: 'firebase' }`
 *    (connexion **Google** réservée à l'espace administrateur).
 *
 * L'`uid` anonyme n'est jamais rendu à l'utilisateur : il sert uniquement de
 * chemin Firestore (sous-collection `users/anon_…/dispos`) et reste donc isolé
 * des partitions Firebase (les écritures de l'admin).
 */
export interface Utilisateur {
  readonly uid: string;
  readonly displayName: string;
  /** Nature de la session : cookie seul (« nom ») ou session Firebase. */
  readonly session: 'nom' | 'firebase';
  /**
   * Identité du professeur, quand elle est connue : `login` (identifiant
   * LDAP Oasis), `nom` et `prénom` d'usage. Ces champs sont persistés dans
   * le document Firestore `users/{uid}`.
   */
  readonly login?: string;
  readonly nom?: string;
  readonly prenom?: string;
}

/**
 * Consultation « en tant que » : partition d'un professeur dont les
 * disponibilités sont ouvertes depuis l'espace administrateur.
 *
 * Le clic sur le nom d'un professeur dans le module « disponibilités des
 * professeurs » ouvre **ses** disponibilités, comme si ce professeur avait
 * été sélectionné dans la liste de la page de connexion. L'état est
 * éphémère : il ne touche ni au cookie de session, ni à la session
 * administrateur.
 */
export interface ConsultationProf {
  /** Partition Firestore du professeur (`users/{uid}`). */
  readonly uid: string;
  /** Nom affiché (« Judith ABENSOUR »). */
  readonly nomComplet: string;
  /** Login Oasis. */
  readonly login?: string;
  /** Nom d'usage. */
  readonly nom?: string;
  /** Prénom d'usage. */
  readonly prenom?: string;
}

/** Délai maximal d'attente de la restauration de session avant de laisser passer. */
const DELAI_SESSION_MS = 5000;

/** Vrai sur mobile/tablette → le popup Google est remplacé par un redirect. */
export function estMobile(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent ?? '';
  return (
    /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(ua) ||
    (typeof window !== 'undefined' && window.innerWidth < 820)
  );
}

/**
 * Identité « nom seul » (§5) : `uid = 'anon_' + sha256(nom normalisé).slice(0, 12)`.
 * L'`uid` n'est jamais rendu à l'utilisateur ; le prénom normalisé reste la
 * valeur d'affichage.
 *
 * `identite` (login / nom / prénom) est optionnelle : la saisie libre ne
 * fournit qu'un prénom.
 */
export function utilisateurAnonyme(nom: string, identite?: Partial<IdentiteProf>): Utilisateur {
  const affichable = normaliserNom(nom);
  return {
    uid: `anon_${sha256Hex(affichable).slice(0, 12)}`,
    displayName: affichable,
    session: 'nom',
    ...(identite?.login ? { login: identite.login } : {}),
    ...(identite?.nom ? { nom: identite.nom } : {}),
    ...(identite?.prenom ? { prenom: identite.prenom } : {}),
  };
}

/** Conversion d'un utilisateur Google vers la forme unifiée (espace admin). */
export function utilisateurGoogle(fb: FirebaseUser): Utilisateur {
  const repli = fb.email ? (fb.email.split('@')[0] ?? 'Administrateur') : 'Administrateur';
  return {
    uid: fb.uid,
    displayName: fb.displayName?.trim() || repli,
    session: 'firebase',
  };
}

/**
 * Conversion d'une session **anonyme** (Firebase Auth, sans e-mail ni compte
 * tiers) vers la forme unifiée : c'est la session ouverte par l'accès
 * « administrateur par mot de passe ».
 */
export function utilisateurAdminAnonyme(fb: FirebaseUser): Utilisateur {
  return {
    uid: fb.uid,
    displayName: 'Administrateur',
    session: 'firebase',
  };
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  /**
   * Signal unifié consommé par le header et par les guards (§7) : l'identité
   * « nom seul » (cookie) si elle existe, sinon la session Firebase.
   */
  readonly user = signal<Utilisateur | null>(null);

  /**
   * Session Firebase obtenue par connexion **Google** (candidat
   * administrateur), quelle que soit la session « nom seul » éventuellement
   * ouverte : elle conditionne l'accès à `/admin/import` via `admins/{uid}`.
   */
  readonly sessionAdmin = signal<Utilisateur | null>(null);

  /** Vrai tant que la restauration de session n'a pas répondu. */
  readonly chargement = signal<boolean>(true);

  /** Message d'erreur d'authentification, `null` si aucun. */
  readonly erreur = signal<string | null>(null);

  /**
   * Consultation « en tant que » : le professeur dont les disponibilités
   * sont ouvertes depuis l'espace administrateur.
   *
   * `null` (cas nominal) : l'utilisateur consulte **ses propres**
   * disponibilités. Sinon, la page `/dispos` affiche celles du professeur
   * ciblé et les écritures portent sur sa partition — l'administrateur y a
   * droit (`firestore.rules` : `admin()`).
   *
   * L'état est éphémère : il ne modifie ni le cookie de session, ni la
   * session Firebase de l'administrateur.
   */
  readonly consultation = signal<ConsultationProf | null>(null);

  /**
   * Ouvre la consultation des disponibilités d'un professeur.
   *
   * Équivalent du choix de ce professeur dans la liste de la page de
   * connexion : la partition lue et écrite est la sienne.
   */
  consulter(prof: ConsultationProf): void {
    this.consultation.set(prof);
    // Le profil lu (préférence « soutenance en anglais ») est celui du
    // professeur consulté.
    void this.profils.charger(prof.uid);
  }

  /** Pose la consultation sans recharger le profil (profil déjà lu). */
  private appliquerConsultation(prof: ConsultationProf): void {
    this.consultation.set(prof);
  }

  /**
   * Ouvre la consultation à partir du **seul `uid`** (lu dans l'URL,
   * paramètre `?prof=…`).
   *
   * L'identité affichée (nom, prénom, login) est relue depuis le document
   * `users/{uid}` : l'URL suffit donc à retrouver la bonne partition, même
   * après un rechargement de page.
   */
  async consulterParUid(uid: string): Promise<void> {
    const profil = await this.profils.charger(uid);
    const nomComplet =
      [profil?.prenom, profil?.nom].filter(Boolean).join(' ') ||
      profil?.login ||
      'Professeur';
    this.appliquerConsultation({
      uid,
      nomComplet,
      ...(profil?.login ? { login: profil.login } : {}),
      ...(profil?.nom ? { nom: profil.nom } : {}),
      ...(profil?.prenom ? { prenom: profil.prenom } : {}),
    });
  }

  /** Referme la consultation : on revient à ses propres disponibilités. */
  arreterConsultation(): void {
    this.consultation.set(null);
    const courant = this.user();
    if (courant?.session === 'nom') {
      void this.restaurerProfil(courant.uid);
    }
  }

  private desabonnerAuth: Unsubscribe | null = null;
  private attente: Promise<Utilisateur | null> | null = null;
  private premiereReponseFirebase = false;
  private resolveurSession: ((u: Utilisateur | null) => void) | null = null;
  private readonly cookie = inject(CookieService);
  private readonly profils = inject(ProfilService);

  /**
   * Restauration de session au démarrage : le cookie « nom seul » d'abord,
   * puis la session Firebase (Google) de l'espace administrateur.
   */
  constructor() {
    const nom = this.cookie.lireNom();
    if (nom) {
      const utilisateur = utilisateurAnonyme(nom);
      this.user.set(utilisateur);
      this.chargement.set(false);
      // Le cookie ne porte que le nom : le `login`, le `nom` et le `prénom`
      // sont relus depuis `users/{uid}` (document de profil).
      void this.restaurerProfil(utilisateur.uid);
    }
    void this.demarrer();
  }

  /**
   * Restaure l'identité complète du professeur depuis `users/{uid}` et
   * complète l'utilisateur courant. Silencieux en cas d'échec : le parcours
   * reste utilisable avec le seul nom du cookie.
   */
  private async restaurerProfil(uid: string): Promise<void> {
    const profil = await this.profils.charger(uid);
    if (!profil) {
      return;
    }
    const courant = this.user();
    if (!courant || courant.uid !== uid) {
      return;
    }
    this.user.set({
      ...courant,
      ...(profil.login ? { login: profil.login } : {}),
      ...(profil.nom ? { nom: profil.nom } : {}),
      ...(profil.prenom ? { prenom: profil.prenom } : {}),
    });
  }

  /**
   * Session « nom seul » : délègue la validation et la pose du cookie à
   * `CookieService`, puis publie l'identité anonyme.
   * Aucun appel Firebase Auth, aucune requête réseau.
   *
   * `identite` (login / nom / prénom) est optionnelle ; lorsqu'elle est
   * fournie, elle est **persistée** dans le document Firestore `users/{uid}`.
   */
  async connecterParNom(nom: string, identite?: Partial<IdentiteProf>): Promise<boolean> {
    this.erreur.set(null);
    const resultat = this.cookie.setNom(nom);
    if (!resultat.ok) {
      this.erreur.set(resultat.erreur);
      return false;
    }
    const utilisateur = utilisateurAnonyme(resultat.valeur, identite);
    this.user.set(utilisateur);
    // Le profil (`users/{uid}`) est relu : identité complète **et** préférence
    // « peut suivre des soutenances en anglais » — la case à cocher doit
    // refléter la valeur déjà enregistrée dans Firebase.
    void this.restaurerProfil(utilisateur.uid);
    if (identite) {
      // Best effort : l'échec d'écriture du profil ne bloque pas la session.
      void this.profils.enregistrer(utilisateur.uid, {
        login: identite.login ?? '',
        nom: identite.nom ?? '',
        prenom: identite.prenom ?? '',
        updatedAt: Date.now(),
      });
    }
    return true;
  }

  /** « Utiliser un autre nom » : efface le cookie et l'identité. */
  oublierNom(): void {
    this.cookie.effacer();
    this.user.set(null);
  }

  /**
   * Connexion **Google** — réservée à l'espace administrateur.
   *
   * L'uid obtenu doit être inscrit une fois dans la collection `admins`
   * (console Firebase) pour ouvrir `/admin/import` (`adminGuard`).
   * Popup sur desktop, redirect sur mobile ; le redirect est rattrapé au
   * démarrage par `onAuthStateChanged` (retour sur `/login`).
   */
  async connecterGoogle(): Promise<boolean> {
    this.erreur.set(null);
    if (!firebaseConfigure()) {
      this.erreur.set(MESSAGE_CONFIG_MANQUANTE);
      return false;
    }
    try {
      const [
        auth,
        {
          GoogleAuthProvider,
          browserLocalPersistence,
          setPersistence,
          signInWithPopup,
          signInWithRedirect,
        },
      ] = await Promise.all([firebaseAuth(), chargerAuth()]);
      const provider = new GoogleAuthProvider();
      await setPersistence(auth, browserLocalPersistence);
      if (estMobile()) {
        await signInWithRedirect(auth, provider);
        return true;
      }
      const credential = await signInWithPopup(auth, provider);
      this.appliquerAdmin(credential.user);
      return true;
    } catch {
      // Popup bloqué / non supporté → redirect.
      try {
        const [auth, { GoogleAuthProvider, signInWithRedirect }] = await Promise.all([
          firebaseAuth(),
          chargerAuth(),
        ]);
        await signInWithRedirect(auth, new GoogleAuthProvider());
        return true;
      } catch {
        this.erreur.set('Connexion Google impossible. Réessayez dans un autre navigateur.');
        return false;
      }
    }
  }

  /**
   * Connexion **par mot de passe** — réservée à l'espace administrateur.
   *
   * Aucun compte tiers, aucun e-mail : une session Firebase **anonyme**
   * (`signInAnonymously`) est ouverte, ce qui donne au client une session
   * authentifiée (`request.auth != null`). Le mot de passe n'est jamais
   * transmis à Firebase : seule son empreinte SHA-256 est comparée — côté
   * serveur — à celle stockée dans `config/admin` (cf. `firestore.rules`).
   *
   * Nécessite l'activation du fournisseur « Anonyme » dans la console Firebase
   * (Authentication → Sign-in methods).
   */
  async connecterAnonymeAdmin(): Promise<boolean> {
    this.erreur.set(null);
    if (!firebaseConfigure()) {
      this.erreur.set(MESSAGE_CONFIG_MANQUANTE);
      return false;
    }
    try {
      const [auth, { signInAnonymously }] = await Promise.all([firebaseAuth(), chargerAuth()]);
      const credential = await signInAnonymously(auth);
      this.appliquerAdmin(credential.user);
      return true;
    } catch {
      this.erreur.set(
        'Connexion administrateur impossible : activez le fournisseur « Anonyme » dans la console Firebase (Authentication → Sign-in methods).',
      );
      return false;
    }
  }

  /**
   * Restauration de session Firebase (`onAuthStateChanged`).
   * Idempotent : guards, header et page `/dispos` peuvent tous l'appeler.
   * Charge `firebase/auth` à la demande (import dynamique).
   */
  async demarrer(): Promise<void> {
    if (this.desabonnerAuth) {
      return;
    }
    if (!firebaseConfigure()) {
      this.premiereReponseFirebase = true;
      this.chargement.set(false);
      this.notifierResolvers();
      return;
    }
    try {
      const [{ onAuthStateChanged }, auth] = await Promise.all([chargerAuth(), firebaseAuth()]);
      if (this.desabonnerAuth) {
        return; // une autre branche a déjà pris le relais
      }
      this.desabonnerAuth = onAuthStateChanged(
        auth,
        (fb) => {
          this.appliquerEtatFirebase(fb);
        },
        () => {
          this.chargement.set(false);
        },
      );
    } catch {
      this.premiereReponseFirebase = true;
      this.chargement.set(false);
      this.notifierResolvers();
    }
  }

  private appliquerAdmin(fb: FirebaseUser): void {
    const admin = fb.isAnonymous ? utilisateurAdminAnonyme(fb) : utilisateurGoogle(fb);
    this.sessionAdmin.set(admin);
    // Le cookie « nom seul » prime pour l'affichage : la session Google
    // reste ouverte mais ne remplace pas l'identité du professeur.
    if (!this.cookie.lireNom()) {
      this.user.set(admin);
    }
  }

  private appliquerEtatFirebase(fb: FirebaseUser | null): void {
    if (fb) {
      this.appliquerAdmin(fb);
    } else {
      this.sessionAdmin.set(null);
      if (!this.cookie.lireNom()) {
        this.user.set(null);
      }
    }
    this.premiereReponseFirebase = true;
    this.chargement.set(false);
    this.notifierResolvers();
  }

  private notifierResolvers(): void {
    const resoudre = this.resolveurSession;
    this.resolveurSession = null;
    resoudre?.(this.user());
  }

  /**
   * `uid` sous lequel les disponibilités sont écrites.
   *
   * - session « nom seul » → `anon_<sha256[:12]>` (règle : `request.auth == null`) ;
   * - session Firebase (administrateur) → l'uid Firebase, qui correspond à
   *   `request.auth.uid` (règle : `request.auth.uid == uid`).
   */
  uidEcriture(): string | null {
    // Consultation « en tant que » : on lit et on écrit dans la partition
    // du professeur ciblé (l'administrateur y a droit, cf. `firestore.rules`).
    const consultation = this.consultation();
    if (consultation) {
      return consultation.uid;
    }
    const courant = this.user();
    if (courant?.session === 'nom') {
      return courant.uid;
    }
    return this.sessionAdmin()?.uid ?? courant?.uid ?? null;
  }

  /**
   * Identité du professeur correspondant à la partition d'écriture
   * (`uidEcriture`) : sert à dénormaliser `login`, `nom` et `prénom` dans
   * chaque document `users/{uid}/dispos/{creneauId}`.
   */
  identiteEcriture(): { login?: string; nom?: string; prenom?: string } {
    const uid = this.uidEcriture();
    if (!uid) {
      return {};
    }
    // Consultation « en tant que » : les documents écrits sont dénormalisés
    // avec l'identité du professeur consulté.
    const consultation = this.consultation();
    if (consultation && consultation.uid === uid) {
      return {
        ...(consultation.login ? { login: consultation.login } : {}),
        ...(consultation.nom ? { nom: consultation.nom } : {}),
        ...(consultation.prenom ? { prenom: consultation.prenom } : {}),
      };
    }
    const courant = this.user();
    if (courant?.uid === uid) {
      return {
        ...(courant.login ? { login: courant.login } : {}),
        ...(courant.nom ? { nom: courant.nom } : {}),
        ...(courant.prenom ? { prenom: courant.prenom } : {}),
      };
    }
    const admin = this.sessionAdmin();
    if (admin?.uid === uid) {
      return {
        ...(admin.login ? { login: admin.login } : {}),
        ...(admin.nom ? { nom: admin.nom } : {}),
        ...(admin.prenom ? { prenom: admin.prenom } : {}),
      };
    }
    return {};
  }

  /**
   * Promesse de session utilisée par les guards : répond `null` si aucun
   * utilisateur n'est restaurable. Ne bloque jamais la navigation plus de
   * {@link DELAI_SESSION_MS}.
   */
  attendreSession(): Promise<Utilisateur | null> {
    const courant = this.user();
    if (courant) {
      return Promise.resolve(courant);
    }
    if (!this.attente) {
      this.attente = new Promise<Utilisateur | null>((resolve) => {
        if (this.premiereReponseFirebase) {
          resolve(this.user());
          return;
        }
        this.resolveurSession = resolve;
        // Filet de sécurité : si Firebase ne répond jamais, on ne bloque pas la route.
        setTimeout(() => {
          this.resolveurSession = null;
          resolve(this.user());
        }, DELAI_SESSION_MS);
        void this.demarrer();
      });
    }
    return this.attente;
  }

  /**
   * Déconnexion : efface le cookie « nom seul » et ferme la session Firebase
   * (Google) si elle existe. Dans les deux cas `user` repasse à `null`.
   */
  async signOut(): Promise<void> {
    this.cookie.effacer();
    if (this.sessionAdmin()) {
      try {
        const [auth, { signOut }] = await Promise.all([firebaseAuth(), chargerAuth()]);
        await signOut(auth);
      } catch {
        // Firebase déjà déconnecté ou indisponible : on ne bloque pas l'UI.
      }
    }
    this.sessionAdmin.set(null);
    this.user.set(null);
  }
}
