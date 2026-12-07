import { describe, expect, it } from 'vitest';

import {
  detecterLigneEntetes,
  lireCapacite,
  lireLignesProfs,
  normaliserProfs,
  normaliserProfsExcel,
  profsDepuisProfils,
} from './prof.service';
import type { ProfOasis } from '../core/cours.services';

function prof(partiel: Partial<ProfOasis> & { login: string }): ProfOasis {
  return {
    nip: '1',
    type_utilisateur: 'P',
    nom_usuel: '',
    prenom_usuel: '',
    ...partiel,
  };
}

describe('normaliserProfs (liste des professeurs Oasis)', () => {
  it('renvoie une liste vide si la réponse est absente', () => {
    expect(normaliserProfs(null)).toEqual([]);
    expect(normaliserProfs(undefined)).toEqual([]);
    expect(normaliserProfs([])).toEqual([]);
  });

  it('compose le nom complet « Prénom NOM »', () => {
    const resultat = normaliserProfs([
      prof({ login: 'judith.abensour', prenom_usuel: 'Judith', nom_usuel: 'ABENSOUR' }),
    ]);
    expect(resultat).toHaveLength(1);
    expect(resultat[0]?.nomComplet).toBe('Judith ABENSOUR');
    expect(resultat[0]?.prenom).toBe('Judith');
    expect(resultat[0]?.nom).toBe('ABENSOUR');
  });

  it('déduplique les entrées répétées par l’API (même login)', () => {
    const resultat = normaliserProfs([
      prof({ login: 'a.b', prenom_usuel: 'Ana', nom_usuel: 'BEL' }),
      prof({ login: 'a.b', prenom_usuel: 'Ana', nom_usuel: 'BEL' }),
    ]);
    expect(resultat).toHaveLength(1);
  });

  it('écarte les enseignants sortants (present ≠ ACT)', () => {
    const resultat = normaliserProfs([
      prof({ login: 'a.b', prenom_usuel: 'Ana', nom_usuel: 'BEL', present: 'ACT' }),
      prof({ login: 'c.d', prenom_usuel: 'Carl', nom_usuel: 'DUR', present: 'INA' }),
    ]);
    expect(resultat.map((p) => p.login)).toEqual(['a.b']);
  });

  it('ignore les entrées sans login ni nom affichable', () => {
    const resultat = normaliserProfs([
      prof({ login: '', prenom_usuel: 'Sans', nom_usuel: 'Login' }),
      prof({ login: 'x.y', prenom_usuel: '', nom_usuel: '' }),
    ]);
    expect(resultat).toEqual([]);
  });

  it('trie par nom complet, insensible à la casse et aux accents', () => {
    const resultat = normaliserProfs([
      prof({ login: 'z.z', prenom_usuel: 'Zoé', nom_usuel: 'ZULU' }),
      prof({ login: 'a.a', prenom_usuel: 'Ana', nom_usuel: 'Alvarez' }),
      prof({ login: 'e.e', prenom_usuel: 'Éloi', nom_usuel: 'École' }),
    ]);
    expect(resultat.map((p) => p.nomComplet)).toEqual(['Ana Alvarez', 'Éloi École', 'Zoé ZULU']);
  });

  it('conserve le libellé du service quand il est présent', () => {
    const resultat = normaliserProfs([
      prof({
        login: 'a.b',
        prenom_usuel: 'Ana',
        nom_usuel: 'BEL',
        service_libelle: 'Direction des études',
      }),
    ]);
    expect(resultat[0]?.service).toBe('Direction des études');
  });

  it('reporte les champs du schéma API (nip, secteur, subjects, mail)', () => {
    const resultat = normaliserProfs([
      prof({
        login: 'a.b',
        nip: '11177',
        prenom_usuel: 'Ana',
        nom_usuel: 'BEL',
        civilite: 'F',
        mail_pro: 'ana.bel@ensad.fr',
        secteur: '3',
        statut_etab: 'V',
        service_libelle: 'Direction des études',
        subjects: [{ code: 'DESSIN', year: '2026', description: '<p>Dessin</p>' }],
      }),
    ]);
    expect(resultat[0]?.nip).toBe('11177');
    expect(resultat[0]?.civilite).toBe('F');
    expect(resultat[0]?.mailPro).toBe('ana.bel@ensad.fr');
    expect(resultat[0]?.secteur).toBe('3');
    expect(resultat[0]?.statutEtab).toBe('V');
    expect(resultat[0]?.subjects).toEqual(['DESSIN']);
  });

  it('tolère un schéma partiel (champs absents ou vides)', () => {
    const resultat = normaliserProfs([
      prof({
        login: 'a.b',
        prenom_usuel: 'Ana',
        nom_usuel: 'BEL',
        mail_pro: '',
        service_libelle: '',
      }),
    ]);
    expect(resultat[0]?.mailPro).toBeUndefined();
    expect(resultat[0]?.service).toBeUndefined();
    expect(resultat[0]?.subjects).toEqual([]);
  });

  it('accepte `subjects` sous forme de chaînes comme d’objets', () => {
    const resultat = normaliserProfs([
      prof({ login: 'a.b', prenom_usuel: 'Ana', nom_usuel: 'BEL', subjects: ['Art'] }),
      prof({
        login: 'c.d',
        prenom_usuel: 'Carl',
        nom_usuel: 'DUR',
        subjects: [{ code: 'SCULPTURE' }, { description: 'sans code' }],
      }),
    ]);
    expect(resultat[0]?.subjects).toEqual(['Art']);
    expect(resultat[1]?.subjects).toEqual(['SCULPTURE']);
  });

  it('ignore une entrée malformée sans faire échouer la liste', () => {
    const resultat = normaliserProfs([
      prof({ login: 'a.b', prenom_usuel: 'Ana', nom_usuel: 'BEL' }),
      null as unknown as ProfOasis,
      { login: 'c.d' } as ProfOasis,
    ]);
    expect(resultat.map((p) => p.login)).toEqual(['a.b']);
  });
});

describe('normaliserProfsExcel (repli sur public/profs.xlsx)', () => {
  const entetes = [
    'Identité / Identifiant Oasis',
    'Identité / Nom usuel',
    'Identité / Prénom usuel',
    'Secteur',
    'Secteur au hasard',
  ];

  it('renvoie une liste vide si le classeur est vide', () => {
    expect(normaliserProfsExcel([])).toEqual([]);
  });

  it('lit les colonnes par leur en-tête et compose le nom complet', () => {
    const resultat = normaliserProfsExcel([
      entetes,
      ['judith.abensour', 'ABENSOUR', 'Judith', "Cinéma d'Animation", 'Photo / Vidéo'],
    ]);
    expect(resultat).toHaveLength(1);
    expect(resultat[0]?.login).toBe('judith.abensour');
    expect(resultat[0]?.nomComplet).toBe('Judith ABENSOUR');
    expect(resultat[0]?.secteur).toBe("Cinéma d'Animation");
  });

  it('reconnaît les colonnes même dans un ordre différent', () => {
    const resultat = normaliserProfsExcel([
      ['Identité / Prénom usuel', 'Identité / Nom usuel', 'Identité / Identifiant Oasis'],
      ['Ana', 'BEL', 'a.b'],
    ]);
    expect(resultat[0]?.login).toBe('a.b');
    expect(resultat[0]?.nomComplet).toBe('Ana BEL');
  });

  it('retombe sur l’ordre des colonnes si les en-têtes sont inconnus', () => {
    const resultat = normaliserProfsExcel([
      ['colonne 1', 'colonne 2', 'colonne 3'],
      ['a.b', 'BEL', 'Ana'],
    ]);
    expect(resultat[0]?.login).toBe('a.b');
    expect(resultat[0]?.nomComplet).toBe('Ana BEL');
  });

  it('ignore les lignes vides et déduplique par login', () => {
    const resultat = normaliserProfsExcel([
      entetes,
      ['a.b', 'BEL', 'Ana', 'Design', 'Design'],
      ['', '', '', '', ''],
      ['a.b', 'BEL', 'Ana', 'Design', 'Design'],
    ]);
    expect(resultat).toHaveLength(1);
  });

  it('lit les colonnes « Statut » et « Email »', () => {
    const resultat = normaliserProfsExcel([
      ['Identité / Identifiant Oasis', 'Identité / Nom usuel', 'Identité / Prénom usuel', 'Secteur', 'Statut', 'Email'],
      ['a.b', 'BEL', 'Ana', 'Design', 'MI-T', 'a.b@ensad.fr'],
    ]);
    expect(resultat[0]?.statut).toBe('MI-T');
    expect(resultat[0]?.mailPro).toBe('a.b@ensad.fr');
  });

  it('lit le format récent (ligne de gabarit, « secteur 1 », « nombre de mémoire max »)', () => {
    const resultat = normaliserProfsExcel([
      ['[[ CODE ]]', '[[ LNAME ]]', '[[ FNAME ]]'],
      [
        'Identité / Identifiant Oasis',
        'Identité / Nom usuel',
        'Identité / Prénom usuel',
        "Administration / Type d'enseignant",
        'Administration / Statut',
        'Année',
        'secteur 1',
        'Secteur 2',
        'nombre de mémoire max',
      ],
      ['judith.abensour', 'ABENSOUR', 'Judith', 'Titulaire', 'Actif', 2026, 'Photo Vidéo', null, 5],
    ]);
    expect(resultat).toHaveLength(1);
    expect(resultat[0]?.login).toBe('judith.abensour');
    expect(resultat[0]?.secteur).toBe('Photo Vidéo');
    expect(resultat[0]?.statut).toBe('Actif');
    expect(resultat[0]?.typeEnseignant).toBe('Titulaire');
    expect(resultat[0]?.maxMemoires).toBe(5);
  });

  it('écarte les enseignants « Inactif »', () => {
    const resultat = normaliserProfsExcel([
      [
        'Identité / Identifiant Oasis',
        'Identité / Nom usuel',
        'Identité / Prénom usuel',
        'Administration / Statut',
      ],
      ['a.b', 'BEL', 'Ana', 'Inactif'],
    ]);
    expect(resultat).toHaveLength(0);
  });
});

describe('detecterLigneEntetes (ligne d’en-têtes du classeur profs.xlsx)', () => {
  it('retourne 0 quand la première ligne est déjà l’en-tête', () => {
    expect(
      detecterLigneEntetes([
        ['Identité / Identifiant Oasis', 'Identité / Nom usuel', 'Identité / Prénom usuel'],
      ]),
    ).toBe(0);
  });

  it('saute la ligne de gabarit `[[ CODE ]]`', () => {
    expect(
      detecterLigneEntetes([
        ['[[ CODE ]]', '[[ LNAME ]]', '[[ FNAME ]]'],
        ['Identité / Identifiant Oasis', 'Identité / Nom usuel', 'Identité / Prénom usuel'],
      ]),
    ).toBe(1);
  });

  it('retombe sur la première ligne si aucun en-tête n’est reconnu', () => {
    expect(
      detecterLigneEntetes([
        ['colonne 1', 'colonne 2'],
        ['a', 'b'],
      ]),
    ).toBe(0);
  });
});

describe('lireCapacite (colonne « nombre de mémoire max »)', () => {
  it('lit un nombre', () => {
    expect(lireCapacite(5)).toBe(5);
    expect(lireCapacite('3')).toBe(3);
  });

  it('renvoie null pour une valeur libre ou absente', () => {
    expect(lireCapacite('0 sauf soutenance direction')).toBeNull();
    expect(lireCapacite(null)).toBeNull();
    expect(lireCapacite(undefined)).toBeNull();
  });
});

describe('lireLignesProfs (import de la liste des professeurs)', () => {
  const entetes = [
    'Identité / Identifiant Oasis',
    'Identité / Nom usuel',
    'Identité / Prénom usuel',
    'Secteur',
  ];

  it('renvoie une liste vide si le classeur est vide', () => {
    expect(lireLignesProfs([])).toEqual([]);
  });

  it('lit les colonnes par leur en-tête', () => {
    const resultat = lireLignesProfs([
      entetes,
      ['judith.abensour', 'ABENSOUR', 'Judith', "Cinéma d'Animation"],
    ]);
    expect(resultat).toEqual([
      {
        ligne: 2,
        login: 'judith.abensour',
        nom: 'ABENSOUR',
        prenom: 'Judith',
        secteur: "Cinéma d'Animation",
      },
    ]);
  });

  it('signale un login manquant sans bloquer la lecture', () => {
    const resultat = lireLignesProfs([entetes, ['', 'BEL', 'Ana', 'Design']]);
    expect(resultat[0]?.erreur).toBe('Identifiant Oasis manquant.');
  });

  it('lit les colonnes « Statut » et « Email »', () => {
    const resultat = lireLignesProfs([
      [...entetes, 'Statut', 'Email'],
      ['a.b', 'BEL', 'Ana', 'Design', 'TP', 'a.b@ensad.fr'],
    ]);
    expect(resultat[0]?.statut).toBe('TP');
    expect(resultat[0]?.email).toBe('a.b@ensad.fr');
  });

  it('signale une ligne sans nom ni prénom', () => {
    const resultat = lireLignesProfs([entetes, ['a.b', '', '', 'Design']]);
    expect(resultat[0]?.erreur).toBe('Nom ou prénom manquant.');
  });

  it('ignore les lignes vides', () => {
    const resultat = lireLignesProfs([
      entetes,
      ['a.b', 'BEL', 'Ana', 'Design'],
      ['', '', '', ''],
    ]);
    expect(resultat).toHaveLength(1);
  });
});

describe('profsDepuisProfils (liste des logins depuis users/*)', () => {
  it('renvoie une liste vide si l’inventaire est vide', () => {
    expect(profsDepuisProfils([])).toEqual([]);
  });

  it('ne retient que les fiches portant un login', () => {
    const resultat = profsDepuisProfils([
      { uid: 'anon_a', data: { login: 'judith.abensour', nom: 'ABENSOUR', prenom: 'Judith' } },
      { uid: 'anon_b', data: { prenom: 'Pauline' } },
    ]);
    expect(resultat.map((p) => p.login)).toEqual(['judith.abensour']);
  });

  it('compose le nom complet et trie par nom', () => {
    const resultat = profsDepuisProfils([
      { uid: 'anon_z', data: { login: 'z.z', nom: 'ZULU', prenom: 'Zoé' } },
      { uid: 'anon_a', data: { login: 'a.a', nom: 'ALVAREZ', prenom: 'Ana' } },
    ]);
    expect(resultat.map((p) => p.nomComplet)).toEqual(['Ana ALVAREZ', 'Zoé ZULU']);
  });

  it('déduplique par login', () => {
    const resultat = profsDepuisProfils([
      { uid: 'anon_1', data: { login: 'a.a', nom: 'ALVAREZ', prenom: 'Ana' } },
      { uid: 'anon_2', data: { login: 'a.a', nom: 'ALVAREZ', prenom: 'Ana' } },
    ]);
    expect(resultat).toHaveLength(1);
  });
});
