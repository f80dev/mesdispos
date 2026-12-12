# MesDispos

Déclarez vos disponibilités, créneau par créneau, en deux clics. Application
Angular 22 (standalone, zoneless, Material 3) adossée à Firebase Auth +
Firestore. Aucun serveur applicatif, aucun Cloud Function. **Google est réservé
à l'espace administrateur** : les professeurs n'ont pas de compte tiers.

- **Session « nom seul »** (par défaut) : choisissez votre nom dans la liste des
  professeurs (API Oasis), cliquez sur un créneau, c'est enregistré. Aucun
  compte tiers, cookie fonctionnel 1 an.
- **Espace administrateur** : une session Firebase **Google** ; l'`uid` obtenu
  doit être inscrit dans la collection `admins` pour ouvrir `/admin/import`.

Le cahier des charges complet du projet est dans [`AGENTS.md`](./AGENTS.md) ; le
journal des décisions techniques est dans [`docs/decisions.md`](./docs/decisions.md).

## Sommaire

- [Installation](#installation)
- [Configuration Firebase (à faire une fois)](#configuration-firebase-à-faire-une-fois)
- [Créer le premier administrateur](#créer-le-premier-administrateur)
- [Liste des professeurs (API Oasis)](#liste-des-professeurs-api-oasis)
- [Rappel des 4 créneaux (fenêtre d'avertissement)](#rappel-des-4-créneaux-fenêtre-davertissement)
- [Format du fichier Excel](#format-du-fichier-excel)
- [Attribution automatique de créneaux (espace administrateur)](#attribution-automatique-de-créneaux-espace-administrateur)
- [Sauvegarde complète de la base (espace administrateur)](#sauvegarde-complète-de-la-base-espace-administrateur)
- [Effacer tous les professeurs (espace administrateur)](#effacer-tous-les-professeurs-espace-administrateur)
- [Thème clair / sombre](#thème-clair--sombre)
- [Commandes](#commandes)
- [Déploiement](#déploiement)
- [Émulateurs locaux](#émulateurs-locaux)
- [Structure du dépôt](#structure-du-dépôt)
- [Données personnelles (RGPD)](#données-personnelles-rgpd)
- [Preuves d'acceptation](#preuves-dacceptation)
- [Ce qui reste à faire](#ce-qui-reste-à-faire)

## Installation

Prérequis : **Node 22** et npm 10 (le projet est épinglé sur `packageManager:
npm@10.9.8`).

```bash
npm ci          # installe exactement ce que décrit package-lock.json
ng serve        # http://localhost:4200
```

L'application démarre **sans configuration Firebase** : le mode A fonctionne
immédiatement (aucune donnée n'est encore lue/écrite côté serveur, l'écran
d'/dispos affiche alors « Configuration Firebase non renseignée… »). Pour lire et
enregistrer des créneaux, renseignez la configuration ci-dessous.

## Configuration Firebase (à faire une fois)

### 1. Créer le projet

Console Firebase → Ajouter un projet → activer **Cloud Firestore** et
**Authentication** (méthode de connexion **Google** ; elle ne sert qu'à
l'espace administrateur — les professeurs n'utilisent pas Google).

### 2. Renseigner la configuration web

Ouvrez `src/environments/firebase.config.ts` et remplacez les valeurs
`REPLACE_ME_*` par celles de **Paramètres du projet → Vos applications → Config**
(la configuration Firebase Web `firebaseConfig`) :

```ts
export const FIREBASE_CONFIG = {
  apiKey: '…',
  authDomain: 'votre-projet.firebaseapp.com',
  projectId: 'votre-projet',
  storageBucket: 'votre-projet.appspot.com',
  messagingSenderId: '…',
  appId: '…',
};
```

Ces identifiants sont **publics par conception** (ils identifient le projet, ils
ne donnent aucun droit d'écriture : ce sont les `firestore.rules` qui protègent
les données) et peuvent donc être versionnés. Ne committez jamais de compte de
service, de clé privée ni de `.env`.

`firebaseConfigure()` (dans le même fichier) retourne `false` tant que les
valeurs ne sont pas remplacées : l'application affiche alors un message explicite
plutôt que d'échouer silencieusement, et **aucun octet de SDK Firebase n'est
téléchargé** pour le parcours « Nom seul ».

### 3. Renseigner l'identifiant de projet pour le CLI

```bash
cp .firebaserc.example .firebaserc   # ou : npx firebase use --add
```

## Créer le premier administrateur

Aucune graine n'est fournie. L'admin se connecte avec un **compte Google**.

1. Console Firebase → Authentication → Sign-in method → activer **Google**
   (ajouter le domaine de l'application aux domaines autorisés) ;
2. dans l'application, ouvrir `/admin/import` (ou `/login?retour=/admin/import`)
   et utiliser l'encart « Espace administrateur » → « Connexion avec Google » ;
3. si le compte n'est pas encore admin, la page affiche l'`uid`
   (« Identifiant de session ») ; depuis la **console Firebase**, créer la
   collection **`admins`** avec un document dont l'**ID est cet `uid`**
   (un champ `email` est facultatif) ;
4. recharger `/admin/import` : l'accès est alors ouvert.

Les règles interdisent toute écriture sur `admins` depuis l'application
(`allow write: if false`) : seul l'accès console / Admin SDK permet de nommer un
admin. Le lien « Importer des créneaux » n'apparaît alors que pour cette
session, et `/admin/import` refuse toute autre session.

**L'import des créneaux est réservé à l'administrateur** — trois barrières :

| Niveau    | Contrôle                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Route     | `adminGuard` : sans session Firebase inscrite dans `admins`, redirection (message « Accès réservé à un administrateur »)                      |
| Interface | `AdminService` : le lien du header et la zone de dépôt ne sont affichés que pour un administrateur ; les actions d'import sont refusées sinon |
| Données   | `firestore.rules` : l'écriture dans `creneaux` exige `request.auth != null` **et** `admins/{uid}` existant                                    |

La session « nom seul » (cookie `mesdispos_nom`) n'est **jamais** habilitée : un
professeur, même sur un poste partagé, ne peut pas importer de créneaux.

> ⚠️ L'`uid` affiché est celui du **compte Google** ; il reste stable quel que
> soit le navigateur. Le compte doit être autorisé par un document `admins/{uid}`.

### Accès administrateur par mot de passe (sans e-mail)

L'encart « Espace administrateur » de la page `/login` accepte également un
**simple mot de passe** : ni e-mail, ni compte tiers, ni popup.

Mise en place (une seule fois, par l'humain) :

1. Console Firebase → Authentication → Sign-in method → activer le
   fournisseur **Anonyme** (c'est lui qui ouvre la session technique de
   l'administrateur) ;
2. calculer l'empreinte du mot de passe choisi :

   ```bash
   npm run empreinte-mdp -- "mon mot de passe"
   ```

3. Console Firebase → Firestore → créer le document **`config/admin`** (ID
   `admin`, collection `config`) avec un champ texte **`empreinte`** contenant
   l'empreinte renvoyée ci-dessus ;
4. déployer les règles : `npx firebase deploy --only firestore:rules` ;
5. sur `/login`, saisir le mot de passe dans l'encart « Espace administrateur »
   → « Connexion par mot de passe » : l'accès à `/admin/import`,
   `/admin/prompt` et `/admin/dispos` s'ouvre.

Fonctionnement : le mot de passe n'est **jamais** transmis ni stocké en clair.
L'application calcule son empreinte SHA-256 (`sha256Hex`) et tente d'écrire la
fiche `admins/{uid}` de la session anonyme ouverte ; `firestore.rules` compare
cette empreinte à celle de `config/admin` et **refuse** l'écriture si elle ne
correspond pas (« Mot de passe incorrect… »). Le secret ne se trouve donc ni dans
le bundle JavaScript, ni dans le fichier `firestore.rules`.

> ⚠️ Il s'agit d'un **secret partagé** : quiconque connaît le mot de passe
> devient administrateur. Pour un accès réellement nominatif, préférez la
> connexion Google (ci-dessus) ou des _custom claims_ Firebase.

### Dépannage — « Mot de passe incorrect… »

Le message est affiché quand `firestore.rules` **refuse** l'écriture de la
fiche `admins/{uid}` (erreur Firestore `permission-denied`). Le code
d'erreur est désormais affiché entre parenthèses à la fin du message, et
l'erreur brute est journalisée dans la console du navigateur.

Causes possibles, dans l'ordre :

1. **règles non déployées** (ou version antérieure) : déployer
   `npx firebase deploy --only firestore:rules` — c'est la cause la plus
   fréquente après une modification du fichier de règles ;
2. **`config/admin` absent** : la comparaison côté serveur porte sur une
   valeur nulle → refus. Créer le document `config/admin` (collection
   `config`, ID `admin`) avec le champ texte `empreinte` ;
3. **empreinte différente** : le champ `empreinte` de `config/admin` ne
   correspond pas au mot de passe saisi. Le recalculer avec
   `npm run empreinte-mdp -- "mon mot de passe"` (le script applique le même
   `trim()` que l'application) ;
4. **mot de passe erroné**.

> ℹ️ Depuis la révision des règles, une **seconde** connexion par mot de
> passe sur le même navigateur est possible : la session Firebase anonyme
> étant persistée, la fiche `admins/{uid}` existe déjà et l'écriture est un
> `update` (auparavant refusé par les règles, d'où un échec trompeur même
> avec le bon mot de passe).

## Date limite de réponse (`config/app`)

La date limite affichée dans le compte à rebours du header est stockée **en
base**, dans le document Firestore **`config/app`** (champ `deadline`, chaîne
`YYYY-MM-DD`). Elle est modifiable par l'administrateur depuis le module
d'import (`/admin/import` → « Date limite de réponse ») et s'applique
immédiatement à tous les postes clients, sans redéploiement.

La valeur de `src/environments/settings.ts` (`settings.deadline`) n'est plus
qu'un **repli** : elle sert de valeur initiale tant que `config/app` n'existe
pas ou que sa lecture est refusée.

### Dépannage — « Missing or insufficient permissions. » à l'enregistrement

L'erreur vient des **règles de sécurité** (`permission-denied`) : l'écriture
dans `config/app` est refusée.

1. **Règles non déployées** (cause la plus probable) : le bloc
   `match /config/app { allow read: if true; allow write: if admin(); }` doit
   exister dans les règles **déployées** sur le projet. Déployer avec
   `npx firebase deploy --only firestore:rules` (ou coller le contenu de
   `firestore.rules` dans Console Firebase → Firestore → Règles) ;
2. **Session administrateur non reconnue** : `admin()` exige
   `request.auth != null` **et** l'existence du document
   `admins/{request.auth.uid}`. Avec la session Google, vérifier que le
   document de la console porte le bon `uid` ; avec la session par mot de
   passe, la fiche `admins/{uid}` est créée par l'application ;
3. **projet Firebase non configuré** dans `src/environments/firebase.config.ts`.

## Liste des professeurs (API Oasis)

La page `/login` propose les enseignants dans une **liste déroulante**, alimentée
par l'API REST Oasis :

- route : `GET /api/v1/profs` (opération `Ldap\ProfCtrl::selectProfs`) ;
- documentation : <https://test.ensad.oasispro.fr/testapi/v1/doc#/Professeurs/Oasis%5CEnsad%5COverride%5CApi%5CREST%5CData%5CController%5CLdap%5CProfCtrl%3A%3AselectProfs> ;
- appelée via le proxy `https://proxyensad.af10.fr`, défini au build dans
  `angular.json` (`define.proxy`) ; le couple d'authentification est injecté
  par le proxy, **rien** ne transite par le navigateur ;
- la réponse (`{ "elements": [...] }`) est normalisée par
  `normaliserProfs()` (`src/app/data/prof.service.ts`) : doublons supprimés
  (l'API renvoie chaque enseignant plusieurs fois), sortants (`present` ≠
  `ACT`) écartés, tri par nom complet.

Le nom affiché (`« Prénom NOM »`) est conservé dans le cookie
`mesdispos_nom` et sert à dériver l'identifiant Firestore anonyme. Si l'API est
indisponible, un message « Liste des professeurs indisponible. Réessayer » est
affiché et l'option **« Autre nom (saisie libre) »** permet de continuer sans
passer par l'annuaire.

### Identité du professeur dans la collection `users`

À la connexion, l'identité du professeur est écrite dans le document
`users/{uid}` :

```jsonc
// users/anon_1a2b3c4d5e6f
{
  "login": "judith.abensour", // identifiant LDAP Oasis
  "nom": "ABENSOUR",
  "prenom": "Judith",
  "updatedAt": 1764790800000,
}
```

- `uid` = `anon_<sha256(nom)[:12]>` pour une session « nom seul », l'uid
  Firebase pour l'administrateur ;
- en saisie libre (« Autre nom »), le `login` et le `nom` restent vides : seul
  le `prénom` saisi est connu ;
- les mêmes champs (`login`, `nom`, `prenom`) sont **dénormalisés** dans
  chaque document `users/{uid}/dispos/{creneauId}` : la lecture des
  disponibilités dans la console Firebase identifie donc le professeur sans
  jointure ;
- à l'ouverture d'une session existante, le profil est relu depuis
  `users/{uid}` (`ProfilService.charger()`) — le cookie ne porte que le nom ;
- l'écriture du profil est _best effort_ : un échec n'empêche jamais la
  déclaration de disponibilités.

Les règles Firestore (`firestore.rules`) accordent l'**écriture** de
`users/{uid}` uniquement au titulaire de la partition (session Firebase
correspondante ou `uid` anonyme bien formé). La **lecture** du profil
(`login`, `nom`, `prenom`) est en revanche ouverte : l'outil de planification
(`AutoPlanning`) a besoin de l'inventaire complet des professeurs pour
construire le planning, et ces champs ne contiennent aucune donnée de
disponibilité. Les disponibilités elles-mêmes (`users/{uid}/dispos`) restent
inaccessibles aux tiers.

> L'année interrogée est paramétrée dans `CoursServices.getProfs()` (`year=2026`).
> Un enseignant recruté après cette année ne figure pas dans la liste : il
> utilise alors la saisie libre.

### Capacité d'encadrement (`max_soutenance`)

Le nombre maximal de soutenances qu'un professeur peut suivre est stocké dans
son document de profil :

```jsonc
// users/anon_1a2b3c4d5e6f
{
  "max_soutenance": 3, // nombre entier ≥ 0 ; absent = capacité non renseignée
}
```

- la saisie se fait dans le module **« Disponibilités des professeurs »**
  (`/admin/dispos`), colonne **« Max soutenances »** : un champ numérique par
  ligne, enregistré à la sortie du champ. Une valeur vide efface la capacité ;
  une valeur négative ou non entière est refusée ;
- l'écriture est **optimiste** (la ligne change immédiatement) et **restaurée**
  en cas d'échec, avec un message d'erreur ;
- le champ est **réservé à l'administrateur** dans `firestore.rules` : un
  professeur ne peut pas gonfler lui-même sa capacité. ⚠️ cette restriction
  suppose un **redéploiement des règles**
  (`firebase deploy --only firestore:rules`) ;
- le champ n'est **ni saisi ni affiché** par les professeurs sur `/dispos` ;
- à l'**import de `profs.xlsx`**, la capacité est **pré-remplie d'après la
  colonne « nombre de mémoire max »** du classeur (lorsqu'elle contient un
  nombre **strictement positif** : `3`, `5`…). Une valeur `0` ou une valeur
  libre (`0 sauf soutenance direction`) signifie « capacité non renseignée » :
  rien n'est alors pré-rempli. Pour les classeurs **sans** cette colonne
  (format ancien), le repli historique s'applique : **3 soutenances si
  `MI-T`** (mi-temps), **5 sinon** (`TP` ou statut absent) ; la comparaison
  ignore la casse, les espaces et les tirets bas.
  Une capacité déjà enregistrée en base n'est jamais écrasée par l'import : la
  valeur importée reste une **valeur par défaut**, modifiable ensuite dans
  `/admin/dispos`. La colonne « Max soutenances » de la prévisualisation
  d'import affiche la valeur qui sera écrite (`—` si aucune).

### Format du fichier `profs.xlsx` (feuille « Enseignants »)

Le classeur est lu **par en-tête** (casse, accents et ponctuation ignorés) :
les colonnes sont reconnues quel que soit leur ordre. La ligne d'en-têtes
est **recherchée** : le classeur peut commencer par une ligne de gabarit
(`[[ CODE ]]`, `[[ LNAME ]]`, …) avant les en-têtes.

| En-tête reconnu                                  | Rôle                                              | Obligatoire |
|--------------------------------------------------|---------------------------------------------------|-------------|
| « Identifiant Oasis » (ou « Login »)             | identifiant LDAP du professeur                    | oui         |
| « Nom usuel »                                    | nom d'usage                                       | oui         |
| « Prénom usuel »                                 | prénom d'usage                                    | oui         |
| « secteur 1 » (ou « Secteur »)                   | secteur de rattachement principal                 | non         |
| « Secteur 2 »                                    | second secteur                                    | non         |
| « Administration / Statut »                      | statut (`Actif`, `Inactif`…) : `Inactif` ⇒ ligne écartée | non   |
| « Administration / Type d'enseignant »           | type (`Titulaire`, `Contractuel`, `Vacataire`)    | non         |
| « nombre de mémoire max »                        | capacité d'encadrement par défaut                | non         |
| « Email »                                        | adresse professionnelle                          | non         |

Le fichier fourni (`public/profs.xlsx`) ne comporte **pas** de colonne
« Email » : le champ reste simplement vide sur les fiches importées.

> ⚠️ **CORS — action requise de l'humain.** Le proxy `proxyensad.af10.fr`
> n'autorise aujourd'hui que les origines `https://planning.ensad.fr` et
> `http://localhost:4200`. Il faut **ajouter l'origine de déploiement de
> MesDispos** (`https://mesdispos-db623.web.app`, `https://mesdispos-db623.firebaseapp.com`,
> et le domaine personnalisé éventuel) à la liste d'origines autorisées du
> proxy, sinon le navigateur bloque la requête et la liste des professeurs
> reste vide (l'écran affiche « Liste des professeurs indisponible. Réessayer »,
> et la saisie libre reste possible).

## Rappel des 4 créneaux (fenêtre d'avertissement)

Un professeur doit retenir **au moins 4 créneaux** pour valider ses
disponibilités. Tant que ce seuil n'est pas atteint, toute tentative de
quitter la page `/dispos` est refusée par le garde `dispoMinCreneauxGuard`,
qui ouvre une **fenêtre d'avertissement centrée à l'écran** :

- elle affiche le message (« Sélectionnez au moins 4 créneaux pour quitter
  cette page. ») et le compteur `N / 4` créneaux retenus ;
- elle propose **deux choix** :
  - **« Revenir sur la page »** — la navigation demandée est annulée, le
    professeur continue à saisir ses disponibilités ;
  - **« Quitter »** — la navigation demandée est autorisée (retour à
    `/login`, déconnexion, autre route), même si le seuil n'est pas atteint ;
- le garde est **asynchrone** : il attend le choix de l'utilisateur avant de
  laisser passer (ou d'annuler) la navigation ;
- si le professeur atteint le seuil pendant que la fenêtre est ouverte, elle
  se referme aussitôt et la navigation en attente est autorisée ;
- la fenêtre du navigateur peut toujours être fermée (aucun blocage
  `beforeunload`) : seule la navigation interne est encadrée.

La fenêtre est rendue par `DisposPageComponent` (`.rappel-voile` /
`.rappel-popup` en `position: fixed`, centrage flex) ; son état et la promesse
du choix sont portés par `RappelService`
(`src/app/core/rappel.service.ts`).

## Format du fichier Excel

Un unique fichier **`.xlsx`** (le `.xls` est refusé avec un message explicite),
première feuille, première ligne = en-têtes **insensibles à la casse et aux
accents** (`Date`, `Heure de début`, `HEURE_DEBUT`… sont tous acceptés).

| Colonne (en-tête)          | Obligatoire | Cellule Excel | Chaîne acceptée              | Exemple       |
| -------------------------- | ----------- | ------------- | ---------------------------- | ------------- |
| `date`                     | oui         | date Excel    | `AAAA-MM-JJ`, `JJ/MM/AAAA`   | `12/01/2026`  |
| `heure_debut` (ou `debut`) | oui         | heure Excel   | `HH:mm`, `HH:mm:ss`, `HHhmm` | `08:45`       |
| `heure_fin` (ou `fin`)     | oui         | heure Excel   | `HH:mm`, `HH:mm:ss`, `HHhmm` | `09:30`       |
| `libelle`                  | non         | texte         | —                            | `Audition A1` |

Contraintes de validation (ligne à ligne) :

- `heure_fin` doit être **strictement postérieure** à `heure_debut` ;
- pas de doublon dans le fichier (même date + début + fin) ;
- pas de doublon déjà présent en base (`creneaux/{id}`, `id = date_HHMM_HHMM`) ;
- les lignes invalides n'empêchent **pas** l'import : elles sont listées avec
  leur n° de ligne et un message français, dans un encart dépliable.

Exemple de feuille :

| Date       | Heure de début | Heure fin | Libellé     |
| ---------- | -------------- | --------- | ----------- |
| 12/01/2026 | 08:45          | 09:30     | Audition A1 |
| 12/01/2026 | 14:00          | 15:00     |             |

Après « Importer N créneaux », chaque créneau est écrit en `setDoc` sur
`creneaux/{date}_{HHMM}_{HHMM}` par lots de 500 opérations. Les créneaux
disparaissant de `creneaux` laissent leurs disponibilités orphelines, qui restent
affichées dans « Mes disponibilités » (les champs y sont dénormalisés).

## Attribution automatique de créneaux (espace administrateur)

La page `/admin/import` comporte une zone **« Attribuer des créneaux à des
professeurs »** : l'administrateur saisit une **liste de `login` Oasis** et un
**nombre de créneaux**, et le système crée pour chaque professeur les
disponibilités correspondantes — **exactement comme si le professeur les avait
lui-même cochées** (mêmes documents `users/{uid}/dispos/{creneauId}`, mêmes
champs dénormalisés `login` / `nom` / `prenom`).

Déroulement :

1. saisie des logins (un par ligne) et du nombre de créneaux par professeur ;
2. **prévisualisation** : chaque login est résolu dans la liste Oasis, les
   créneaux déjà retenus par le professeur sont exclus, et le tableau indique
   les créneaux qui seront attribués ; les logins inconnus sont listés à part ;
3. **confirmation** explicite, puis écriture (batch de 500 opérations) ;
4. le document de profil `users/{uid}` est écrit pour chaque professeur
   attribué.

Les créneaux attribués sont pris **dans l'ordre chronologique**, parmi ceux
qui ne sont pas déjà retenus par le professeur.

> ⚠️ **Limite assumée.** L'identifiant Firestore d'un professeur est dérivé de
> son **nom affiché** (`anon_<sha256(nom)[:12]>`). L'attribution recalcule le
> même `uid` à partir de la fiche Oasis du `login` — donc elle vise le
> professeur **tel qu'il s'identifie dans la liste Oasis**. Un professeur qui a
> utilisé la saisie libre (« Autre nom ») a un `uid` dérivé du prénom saisi :
> il ne peut pas être ciblé par `login`.

Les règles Firestore (`firestore.rules`) accordent à l'administrateur
inscrit dans `admins/{uid}` l'écriture dans **toute** partition
`users/{uid}/dispos` — c'est la contrepartie nécessaire de cette fonction.

## Génération de disponibilités fictives (espace administrateur)

La page `/admin/import` comporte une zone **« Générer des disponibilités
fictives »** : un bouton crée, pour **tous les professeurs de la liste**
(`public/profs.xlsx`, repli sur l'API Oasis), **4 ou 5 disponibilités** tirées au
hasard — le nombre variant d'un professeur à l'autre.

- les créneaux sont tirés **parmi ceux que le professeur n'a pas encore
  retenus** : une disponibilité réellement déclarée n'est jamais écrasée par une
  donnée de démonstration ;
- les documents écrits portent un champ **`fictif: true`** : ils sont
  identifiables dans la console Firebase et dans `/admin/dispos`, et peuvent être
  supprimés en bloc avec l'action **« Supprimer les disponibilités des
  professeurs »** ;
- l'`uid` des partitions est recalculé comme dans l'attribution
  (`anon_<sha256(nomComplet)[:12]>`) : un professeur qui se connecte plus tard
  retrouve ses créneaux fictifs dans « Mes disponibilités » ;
- une **confirmation** est demandée avant l'écriture (le traitement porte sur
  ~390 professeurs).

## Prompt IA (espace administrateur)

Le menu **« Admin »** du header (visible uniquement pour un administrateur
inscrit dans `admins/{uid}`) ouvre la page `/admin/prompt`.

Cette page assemble un **prompt prêt à coller dans une IA** :

1. le gabarit `public/template.md` est lu (et ses champs entre accolades
   remplacés) ;
2. `{{csv_liste_memoire}}` ← la liste des mémoires de `public/memoires.xlsx` ;
3. `{{csv_liste_dispo}}` ← la liste des professeurs **avec leurs
   disponibilités** (documents `users/{uid}/dispos` lus en _collection group_) ;
4. `{{csv_liste_salle}}` ← la liste des salles de `public/salles.xlsx`.

Le bouton **« Copier dans le presse-papiers »** place le prompt assemblé dans
le presse-papiers ; un aperçu du texte est affiché sous les compteurs.

Tout se passe **dans le navigateur** : aucun fichier ni aucune donnée n'est
envoyé à un serveur. La lecture des disponibilités de tous les professeurs est
réservée à l'administrateur (`firestore.rules`).

Format du CSV des disponibilités (une ligne par professeur) :

```csv
login,nom,prenom,nb_creneaux,disponibilites
judith.abensour,ABENSOUR,Judith,2,2026-01-12 08:45-09:30; 2026-01-13 10:00-11:00
```

## Export Excel du planning (espace administrateur)

Sur la page `/admin/dispos`, le bouton **« Exporter le planning (Excel) »**
produit un classeur `planning-disponibilites.xlsx` (feuille « Planning ») :

- une **ligne par professeur** (colonne « Professeur ») ;
- une **colonne par créneau proposé** (étiquette `JJ/MM HH:mm–HH:mm`) ;
- une cellule vaut **`X`** lorsque le professeur a retenu le créneau, et reste
  vide sinon.

Les créneaux sont ceux de la collection `creneaux` ; les créneaux **orphelins**
(déclarés par un professeur mais supprimés de la collection) sont ajoutés en
fin de matrice, pour qu'aucune disponibilité ne soit perdue. Le classeur est
généré **dans le navigateur** (`write-excel-file`) : aucune donnée n'est
envoyée à un serveur.

## Sauvegarde complète de la base (espace administrateur)

Sur la page `/admin/import`, le bouton **« Télécharger la sauvegarde (.zip) »**
produit une archive `mesdispos-sauvegarde-AAAA-MM-JJ_HHMM.zip` contenant
l'intégralité des données lisibles de la base :

| Fichier du ZIP  | Contenu                                                         |
| --------------- | --------------------------------------------------------------- |
| `lisez-moi.txt` | description du contenu et de la date de sauvegarde              |
| `meta.json`     | horodatage, version de l'application, volumétrie                |
| `creneaux.json` | tous les créneaux proposés (`creneaux/{id}`)                    |
| `creneaux.csv`  | idem, au format CSV (séparateur `;`, ouvrable dans Excel)       |
| `profils.json`  | tous les profils de professeurs (`users/{uid}`)                 |
| `dispos.json`   | toutes les disponibilités déclarées (`users/{uid}/dispos/{id}`) |
| `dispos.csv`    | idem, au format CSV                                             |

L'archive est assemblée **dans le navigateur** (`fflate`) puis téléchargée
directement : aucune donnée n'est envoyée à un serveur. La collection
`admins` n'est **pas** exportée (elle porte les accès administrateurs,
lisibles par leur seul titulaire).

## Effacer tous les professeurs (espace administrateur)

La zone **« Effacer tous les professeurs »** de `/admin/import` supprime
définitivement **tous les professeurs** de la base :

- leurs **profils** (`users/{uid}` : identité, préférences) ;
- toutes leurs **disponibilités** (`users/{uid}/dispos/{id}`).

Les **créneaux proposés** (`creneaux`) ne sont pas modifiés. L'action est
encadrée par une confirmation explicite (« Cette action est irréversible ») et
réservée à l'administrateur (`firestore.rules` : l'écriture dans `users` et la
suppression en _collection group_ des disponibilités exigent le document
`admins/{uid}`). La partition de l'administrateur courant est préservée.

> Les disponibilités sont des **sous-collections** : la suppression du document
> `users/{uid}` ne les efface pas — elles sont donc supprimées d'abord.

## Thème clair / sombre

L'application propose deux thèmes construits sur la **palette ENSAD** (celle du site ensad.fr : rouge `#FE3E0D`, vert `#1C6333`, bleu `#2A84FF`, anthracite `#151515`, gris `#86868B` / `#C3C3C5` / `#E7EAE8` / `#F5F5F7`) :

- **Clair** — surfaces blanches/gris clair, texte anthracite ;
- **Sombre** — surfaces anthracite, texte clair.

Le sélecteur (icône soleil / lune, en haut à droite du header et de la page de connexion) propose trois choix : **Clair**, **Sombre** et **Automatique** (suivi du réglage du système d'exploitation). Le choix est mémorisé dans `localStorage` (`mesdispos_theme`) — préférence d'affichage, exempte de déclaration de cookie.

Le rendu est piloté par la propriété CSS `color-scheme` de l'élément racine : les tokens Material `--mat-sys-*` sont générés par `mat.theme()` en `theme-type: color-scheme` (valeurs `light-dark(clair, sombre)`), ce qui évite de dupliquer les tokens pour les deux thèmes.

## Commandes

```bash
npm ci                             # installation propre
npm start                           # ng serve → http://localhost:4200
npm run build                       # build de développement
npx ng build --configuration=production   # build de production (obligatoire avant commit)

npm test                            # unitaires — Vitest via `ng test` (humain)
npm run test:watch                  # idem en surveillance
npm run test:e2e:install            # installe les navigateurs Playwright (une fois)
npm run test:e2e                    # end-to-end Playwright (humain)

npm run format                      # Prettier (printWidth 100, singleQuote)
npm run format:check                # vérification de formatage (CI)
```

> **Contrat de vérification** : l'agent qui a produit ce dépôt **écrit** les
> tests mais ne les **exécute** jamais ; il exécute en revanche
> `ng build --configuration=production` avant chaque commit. Lancer `npm test` et
> `npm run test:e2e` relève de l'humain ou de la CI.

## Déploiement

L'hébergement de production est **Cloudflare Pages** (projet `mesdispo`) ; les
règles et index Firestore restent déployés par le CLI Firebase.

```bash
# règles et index Firestore
npx firebase login
npx firebase use --add                       # ou renseigner .firebaserc
npx firebase deploy --only firestore:rules,firestore:indexes

# application (Cloudflare Pages)
npm run deploy
```

`npm run deploy` enchaîne : incrément de version → build de production →
conservation des bundles précédents → contrôle d'intégrité → `wrangler pages
deploy`.

### Garde-fous « erreur MIME » (bundles absents)

Cloudflare Pages sert **`index.html` en `200 text/html` pour toute ressource
absente** (repli SPA). Un `index.html` encore en circulation (onglet ouvert,
cache navigateur) qui référence `styles-<hash>.css` d'une version précédente
reçoit alors du HTML à la place du CSS : le navigateur refuse la feuille de
style (« Refused to apply style … MIME type 'text/html' ») et la page
s'affiche sans styles.

Trois garde-fous sont en place :

| Garde-fou                | Fichier                    | Effet                                                                                                                            |
| ------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Cache HTTP               | `public/_headers`          | `index.html` en `no-store` ; bundles en `immutable` (1 an)                                                                       |
| Conservation des bundles | `scripts/merge-assets.mjs` | les bundles des déploiements précédents (`/.deploy-assets`) sont republiés : un ancien `index.html` retrouve toujours ses assets |
| Contrôle d'intégrité     | `scripts/verif-dist.mjs`   | le déploiement est **annulé** si `index.html` référence une ressource absente du dossier publié                                  |

Commandes utiles :

```bash
npm run verif:dist     # contrôle d'intégrité seul
npm run seed:assets    # précharge le cache local avec les bundles en ligne
```

> Après un déploiement, un onglet resté ouvert peut encore afficher l'ancienne
> version : un rechargement forcé (Ctrl+F5) suffit. Si le problème persiste,
> purger le cache Cloudflare (Dashboard → Caching → Purge Everything).

CI (`.github/workflows/ci.yml`) : `npm ci` → `npm run format:check` →
`ng build --configuration=production` → upload de `dist/`. Les tests y sont
volontairement commentés (`# TODO humain : npm test`).

## Émulateurs locaux

```bash
npx firebase emulators:start            # auth:9099, firestore:8080, hosting:5000, ui:4000
```

Pour brancher l'application sur l'émulateur, voir `core/firebase.ts` : il suffit
d'ajouter `connectFirestoreEmulator(db, '127.0.0.1', 8080)` avant le premier
écouteur lorsque `firebaseConfigure()` est vrai.

## Structure du dépôt

```
src/app/
├── core/         firebase.ts (SDK modulaire chargé à la demande), auth.service.ts,
│                 cookie.service.ts, auth.guard.ts, admin.guard.ts, notif.service.ts,
│                 firestore.backend.ts (contrat + implémentation Firestore),
│                 xlsx.backend.ts (contrat + implémentation read-excel-file)
├── data/         models.ts, creneau.service.ts, dispo.service.ts, excel-import.service.ts,
│                 prof.service.ts (annuaire Oasis), profil.service.ts (profil users/{uid})
├── features/     login/, dispos/, admin/
├── layout/       header.component.*, date-group.pipe.ts
└── shared/       date.util.ts (purs, testés), sha256.util.ts
```

Points d'attention :

- **aucun `Date`/`Timestamp` stocké** : les créneaux sont des chaînes
  `'YYYY-MM-DD'` et `'HH:mm'`, ce qui supprime tout piège de fuseau ;
- **aucun `localStorage`/`sessionStorage`** (le seul cookie est
  `mesdispos_nom`, strictement nécessaire) ;
- **le SDK Firebase n'est jamais chargé pour le mode A** : `core/firebase.ts`
  l'importe dynamiquement, ce qui maintient le bundle initial sous le budget ;
- **les accès Firestore passent par `FIRESTORE_BACKEND`** : un contrat
  injectable (`core/firestore.backend.ts`) permet aux tests unitaires de
  fournir un faux backend — le builder `@angular/build:unit-test` désactive
  `vi.mock` pour les imports relatifs.

## Données personnelles (RGPD)

Données collectées : **nom (ou pseudonyme)**, **login / nom / prénom de
l'enseignant** (issus de l'annuaire Oasis, quand la liste est utilisée) et les
créneaux choisis. Rien d'autre : ni e-mail, ni photo, ni analytics, ni
tracking, ni cookie tiers, ni bandeau de consentement (le cookie
`mesdispos_nom` est strictement nécessaire à la fourniture du service demandé,
exempté). La session d'administration utilise Firebase Auth **Google** (e-mail
et nom du compte admin, jamais ceux des professeurs, qui n'ont pas de session
Firebase).

Le cookie `mesdispos_nom` contient le nom saisi, en clair, avec
`SameSite=Lax`, `Secure` en HTTPS, `Path=/` et `Max-Age` 1 an. Il est effacé
immédiatement par « Se déconnecter » (header) ou « Utiliser un autre nom »
(login). L'identité du professeur (`login`, `nom`, `prénom`) est **recopiée
dans Firestore** : le document `users/{uid}` (profil) et les documents
`users/{uid}/dispos/{creneauId}` (champs dénormalisés). Le cookie ne sert
qu'à retrouver la partition et à réafficher le nom.

**Données : nom, login/prénom de l'enseignant et disponibilités, supprimables
sur demande.**
Suppression : effacer le cookie côté navigateur, et supprimer les documents
`users/{uid}` et `users/{uid}/dispos/{creneauId}` concernés dans la console
Firebase.

## Preuves d'acceptation

Relevé des 19 critères du §9 d'`AGENTS.md`. Les commandes sont reproductibles
depuis la racine du dépôt.

| AC    | Objet                                               | Statut | Preuve                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----- | --------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-1  | `npm ci` sort 0                                     | ✅     | `npm ci` → `6 vulnerabilities (1 low, 5 high)` … `NPM_CI_EXIT=0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| AC-2  | Build production sans erreur                        | ✅     | `ng build --configuration=production` → `Application bundle generation complete.`, exit `0`, initial **437,01 kB** (< budget 500 kB)                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| AC-3  | `npx tsc --noEmit` sort 0                           | ⏸️     | **Non exécuté par l'agent** (contrat §3/§13). Le build de production type-check déjà toute l'application (`tsconfig.app.json`) ; à confirmer par l'humain.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| AC-4  | 3 routes + guards                                   | ✅     | `grep -n "path:" src/app/app.routes.ts` → `20: path: 'login'`, `24: path: 'dispos'` (guard `authGuard`), `31: path: 'admin/import'` (guard `adminGuard`), `35/36` redirections ; `ROUTES = { login: '/login', dispos: '/dispos', admin: '/admin/import' }`                                                                                                                                                                                                                                                                                                                                                   |
| AC-5  | Aucun `NgModule`, aucun `constructor(private …)`    | ✅     | `grep -rn "NgModule\|declarations" src/` → vide ; `grep -rn "constructor(private\|constructor(public" src/` → vide                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| AC-6  | Pas de `Date`/`Timestamp` dans `Creneau`/`Dispo`    | ✅     | `grep -n "Date\|Timestamp" src/app/data/models.ts` → 8 lignes, **toutes** des commentaires ou le nom du champ `date` (`date: string`) : les interfaces ne déclarent que des chaînes (`'YYYY-MM-DD'`, `'HH:mm'`) et `updatedAt: number`                                                                                                                                                                                                                                                                                                                                                                       |
| AC-7  | Un clic = une écriture, pas de bouton de sauvegarde | ✅     | `grep -rn "Enregistrer\|mat-dialog.*confirm" src/app/features/dispos/` → **vide** ; écriture immédiate : `grep -n "setDispo\|deleteDispo" src/app/data/dispo.service.ts` → `184: setDispo`, `186: deleteDispo` (contrat injectable) ; implémentation SDK : `grep -n "setDoc\|deleteDoc" src/app/core/firestore.backend.ts` → `121: setDoc`, `126: deleteDoc`                                                                                                                                                                                                                                                 |
| AC-8  | Rollback + snackbar « Réessayer »                   | ✅     | `grep -c "catch\|rollback\|Réessayer" src/app/data/dispo.service.ts` → **7** (≥ 3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| AC-9  | 3 breakpoints documentés dans les templates         | ✅     | `grep -rc "Mobile:\|Desktop:" src/app/features/` → 11 occurrences dans 6 fichiers (≥ 4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| AC-10 | `firestore.rules` conforme et déployable            | 🟡     | Fichier livré et vérifié structurellement (accords équilibrés, `rules_version = '2'`, fonctions `connecte`/`admin`/`uidAnonymeValide`, catch-all `allow read, write: if false`, branche anonyme `uid.matches('^anon_[0-9a-f]{12}$')`). Le **CLI Firebase n'est pas installé** ici (`which firebase` → absent) : `firebase deploy --only firestore:rules --dry-run` reste à lancer par l'humain. Voir l'ADR « Vérification des règles sans Firebase CLI ».                                                                                                                                                    |
| AC-11 | Fichiers de tests de §10 présents                   | ✅     | `find src e2e -name "*.spec.ts"` → 8 fichiers ; `grep -c "it("` → 27 (date.util), 10 (cookie.service), 9 (dispo.service), 15 (excel-import), 7 (auth.guard), 11 (dispos-page), 3 (app.component), + 4 `test(` (e2e)                                                                                                                                                                                                                                                                                                                                                                                          |
| AC-12 | `.xlsx` accepté, autres formats refusés             | ✅     | `excel-import.service.ts:10` `EXTENSION_ACCEPTEE = '.xlsx'`, `:13` `'Format non pris en charge : utilisez un fichier Excel .xlsx'` ; vérifié sur un fichier réel : un `.xls` déclenche ce message                                                                                                                                                                                                                                                                                                                                                                                                            |
| AC-13 | ADR par décision non triviale                       | ✅     | `grep -c "^## " docs/decisions.md` → **26** entrées (≥ 3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| AC-14 | README : config, format Excel, déploiement          | ✅     | Sections « Configuration Firebase », « Format du fichier Excel », « Déploiement » (voir la table des matières)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| AC-15 | Tests **non** exécutés, build **exécuté**           | ✅     | Commandes réellement lancées : `npm ci`, `npx ng build --configuration=production` (11 fois, exit 0), `npm i -D @playwright/test @types/node`, `npx prettier --write`, `esbuild` (parsing des specs et sondes), `python3` (génération d'un `.xlsx` de test), Chrome headless + CDP (vérification responsive). **Jamais** lancés : `npm test`, `npx playwright test`, `npx tsc --noEmit`                                                                                                                                                                                                                      |
| AC-16 | Mode « Nom seul » (cookie fonctionnel)              | ✅     | (a) carte centrée avec champ « Prénom » outlined + « Continuer » `48×327 px` **désactivé** quand le champ est vide ; (b) `Network.getAllCookies` → `{"name":"mesdispos_nom","value":"Pauline","httpOnly":false,"sameSite":"Lax","path":"/","expires":…+1 an}` ; (c) `location.reload()` sur `/dispos` → reste sur `/dispos`, en-tête « Pauline » ; (d) « Se déconnecter » → `document.cookie` vide et retour `/login`. `grep -c "mesdispos_nom\|setNom\|lireNom\|effacer" src/app/core/cookie.service.ts` → 6 (≥ 5)                                                                                          |
| AC-17 | Material 3, dernière spec                           | ✅     | `grep -c "mat.theme\|--mat-sys-" src/styles.scss` → **52** (≥ 10) : palette `primary`/`secondary`/`tertiary` + `on-*`, surfaces `surface` → `surface-container-highest`, `outline*`, `error*`, `level0..level5`, type-scale `display` → `label`, `corner*`, durées de motion, `prefers-color-scheme` (thème clair/sombre), densité `-1` compacte ; build exit 0, aucun avertissement de budget. Captures d'écran : à joindre par l'humain (cf. « Ce qui reste à faire »)                                                                                                                                     |
| AC-18 | Non-régression du mode « nom seul »                 | ✅     | `grep -n "connecterParNom\|connecterGoogle\|signOut\|uidEcriture" src/app/core/auth.service.ts` → sessions disjointes : « nom seul » = `users/anon_…/dispos` (`utilisateurAnonyme()` → `uid = 'anon_' + sha256(nom).slice(0,12)`), administrateur = `users/{uidFirebase}/dispos` ; les règles n'accordant l'accès qu'à la partition correspondante (`firestore.rules`, `match /users/{uid}/dispos`)                                                                                                                                                                                                          |
| AC-19 | Rendu smartphone validé                             | ✅     | Mesures relevées dans Chrome 151 sur le build de production : à **375 px**, `document.documentElement.scrollWidth = 375` (aucun débordement), sections empilées en une colonne, header compact (nom masqué, avatar « P »), bouton déconnexion `48×48`, bouton « Continuer » `48 px`, input `font-size: 16 px` (pas de zoom iOS), focus automatique sur le champ « Prénom » ; à **768 px** une colonne `padding 24px` ; à **1280 px** deux colonnes `486px + 486px`, `padding 48px`, largeur max `1100px`. **Playwright n'est pas exécuté** (contrat §3/§13) : `npm run test:e2e` reste à lancer par l'humain |

## Ce qui reste à faire

1. **Remplir `src/environments/firebase.config.ts`** (`REPLACE_ME_*`).
2. **Renseigner `.firebaserc`** (`cp .firebaserc.example .firebaserc`, puis
   `npx firebase use --add`).
3. **Activer « Google »** dans Authentication → Sign-in method.
4. **Créer le premier document `admins/{uid}`** depuis la console (l'`uid` du
   compte Google s'affiche sur la page `/login?retour=/admin/import`).
5. **Installer le CLI Firebase** (`npm i -g firebase-tools`) puis
   `npx firebase deploy --only firestore:rules,firestore:indexes,hosting`, et
   vérifier les règles en lecture/écriture réelle.
6. **Exécuter les tests** : `npm test`, puis `npm run test:e2e:install &&
npm run test:e2e`. Ils sont écrits, jamais exécutés par l'agent ; une erreur
   de typage ou un mock incomplet ne peut apparaître qu'ici.
7. **Joindre les captures d'écran** demandées par AC-17 (1280 px) et AC-19
   (375 px, `/login` et `/dispos`), et vérifier le parcours avec de vrais
   créneaux en base (les listes ne sont lisibles qu'avec un projet Firebase
   configuré).
8. **Point de sécurité à trancher** : l'`uid` anonyme étant le SHA-256 tronqué
   du prénom, il est recalculable par quiconque connaît le pseudonyme (voir
   l'ADR « Règles Firestore : adaptation au mode A sans session »). Si la
   confidentialité des disponibilités anonymes devient sensible, remplacer le
   hash par un identifiant aléatoire stocké dans le même cookie.
9. **`ng lint`** n'est pas câblé (ni ESLint ni builder `lint` dans Angular 22) :
   la CI contrôle le formatage Prettier et le build. `ng add @angular-eslint/schematics`
   permettrait de le rétablir.
