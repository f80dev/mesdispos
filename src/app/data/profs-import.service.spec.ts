import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ProfsImportService,
  maxSoutenanceDepuisLigne,
  maxSoutenanceDepuisStatut,
} from './profs-import.service';
import { utilisateurAnonyme } from '../core/auth.service';
import { FIRESTORE_BACKEND, type FirestoreBackend } from '../core/firestore.backend';
import { XLSX_BACKEND, type XLSXBackend } from '../core/xlsx.backend';

/** Double XLSX : renvoie le tableau de lignes piloté par `etat.rangees`. */
function creerFauxXLSX(etat: { rangees: unknown[][] }): XLSXBackend {
  return { lire: vi.fn(async () => etat.rangees) };
}

/**
 * Double Firestore : expose `listerProfils` (configurable) et enregistre les
 * écritures via `upsertProfils`.
 */
function creerFauxBackend(etat: { loginsEnBase: string[] }): FirestoreBackend {
  return {
    configure: true,
    listerProfils: vi.fn(async () =>
      etat.loginsEnBase.map((login) => ({ uid: `anon_${login}`, data: { login } })),
    ),
    upsertProfils: vi.fn(async (items) => items.length),
  } as unknown as FirestoreBackend;
}

function fichierFictif(nom = 'profs.xlsx'): File {
  return new File(['contenu'], nom, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

const ENTETES = [
  'Identité / Identifiant Oasis',
  'Identité / Nom usuel',
  'Identité / Prénom usuel',
  'Secteur',
];

describe('ProfsImportService.lire', () => {
  let service: ProfsImportService;
  const etatRangees: { rangees: unknown[][] } = { rangees: [] };
  const etatBase: { loginsEnBase: string[] } = { loginsEnBase: [] };

  beforeEach(() => {
    etatRangees.rangees = [];
    etatBase.loginsEnBase = [];
    TestBed.configureTestingModule({
      providers: [
        ProfsImportService,
        { provide: XLSX_BACKEND, useValue: creerFauxXLSX(etatRangees) },
        { provide: FIRESTORE_BACKEND, useValue: creerFauxBackend(etatBase) },
      ],
    });
    service = TestBed.inject(ProfsImportService);
  });

  it("refuse un fichier qui n'est pas .xlsx", async () => {
    await expect(service.lire(fichierFictif('profs.csv'))).rejects.toThrow(
      'Format non pris en charge : utilisez un fichier Excel .xlsx',
    );
  });

  it('lit un fichier valide et renvoie les professeurs', async () => {
    etatRangees.rangees = [ENTETES, ['judith.abensour', 'ABENSOUR', 'Judith', 'Design']];

    const resultat = await service.lire(fichierFictif());

    expect(resultat.valides).toEqual([
      {
        ligne: 2,
        login: 'judith.abensour',
        nom: 'ABENSOUR',
        prenom: 'Judith',
        secteur: 'Design',
      },
    ]);
    expect(resultat.invalides).toEqual([]);
  });

  it('détecte les doublons à l’intérieur du fichier', async () => {
    etatRangees.rangees = [
      ENTETES,
      ['a.b', 'BEL', 'Ana', 'Design'],
      ['a.b', 'BEL', 'Ana', 'Design'],
    ];

    const resultat = await service.lire(fichierFictif());

    expect(resultat.valides).toHaveLength(1);
    expect(resultat.invalides[0]?.erreur).toBe('Doublon dans le fichier.');
  });

  it('détecte les professeurs déjà présents en base', async () => {
    etatBase.loginsEnBase = ['a.b'];
    etatRangees.rangees = [ENTETES, ['a.b', 'BEL', 'Ana', 'Design']];

    const resultat = await service.lire(fichierFictif());

    expect(resultat.valides).toEqual([]);
    expect(resultat.invalides[0]?.erreur).toBe('Professeur déjà présent en base.');
  });

  it('reporte les lignes invalides (login manquant) sans bloquer les autres', async () => {
    etatRangees.rangees = [ENTETES, ['a.b', 'BEL', 'Ana', 'Design'], ['', 'DUR', 'Paul', 'Design']];

    const resultat = await service.lire(fichierFictif());

    expect(resultat.valides).toHaveLength(1);
    expect(resultat.invalides[0]?.erreur).toBe('Identifiant Oasis manquant.');
  });
});

describe('ProfsImportService.importer', () => {
  let service: ProfsImportService;
  let backend: FirestoreBackend;

  beforeEach(() => {
    backend = creerFauxBackend({ loginsEnBase: [] });
    TestBed.configureTestingModule({
      providers: [
        ProfsImportService,
        { provide: XLSX_BACKEND, useValue: creerFauxXLSX({ rangees: [] }) },
        { provide: FIRESTORE_BACKEND, useValue: backend },
      ],
    });
    service = TestBed.inject(ProfsImportService);
  });

  it('écrit une partition users/{uid} par professeur (uid dérivé du nom)', async () => {
    const { importes } = await service.importer([
      { ligne: 2, login: 'a.b', nom: 'BEL', prenom: 'Ana' },
    ]);

    expect(importes).toBe(1);
    expect(backend.upsertProfils).toHaveBeenCalledTimes(1);
    const items = (backend.upsertProfils as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Array<{
      uid: string;
      data: Record<string, unknown>;
    }>;
    expect(items).toHaveLength(1);
    expect(items[0]?.uid).toMatch(/^anon_[0-9a-f]{12}$/);
    expect(items[0]?.data).toMatchObject({ login: 'a.b', nom: 'BEL', prenom: 'Ana' });
  });

  it('ignore les lignes marquées invalides', async () => {
    const { importes } = await service.importer([
      { ligne: 2, login: 'a.b', nom: 'BEL', prenom: 'Ana' },
      { ligne: 3, login: '', nom: 'DUR', prenom: 'Paul', erreur: 'Identifiant Oasis manquant.' },
    ]);

    expect(importes).toBe(1);
    const items = (backend.upsertProfils as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Array<{
      uid: string;
    }>;
    expect(items).toHaveLength(1);
  });

  it('pré-remplit la capacité d’encadrement d’après le statut (MI-T → 3, sinon 5)', async () => {
    await service.importer([
      { ligne: 2, login: 'a.b', nom: 'BEL', prenom: 'Ana', statut: 'MI-T' },
      { ligne: 3, login: 'c.d', nom: 'DUR', prenom: 'Paul', statut: 'TP' },
      { ligne: 4, login: 'e.f', nom: 'NOE', prenom: 'Sara' },
    ]);

    const items = (backend.upsertProfils as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Array<{
      data: Record<string, unknown>;
    }>;
    expect(items[0]?.data['max_soutenance']).toBe(3);
    expect(items[1]?.data['max_soutenance']).toBe(5);
    expect(items[2]?.data['max_soutenance']).toBe(5);
  });

  it('n’écrase pas une capacité d’encadrement déjà enregistrée en base', async () => {
    const lignes = [{ ligne: 2, login: 'a.b', nom: 'BEL', prenom: 'Ana', statut: 'MI-T' }];
    const uid = utilisateurAnonyme('Ana BEL').uid;
    const backendCapacite = creerFauxBackend({ loginsEnBase: [] });
    (backendCapacite.listerProfils as ReturnType<typeof vi.fn>).mockResolvedValue([
      { uid, data: { login: 'a.b', max_soutenance: 7 } },
    ]);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        ProfsImportService,
        { provide: XLSX_BACKEND, useValue: creerFauxXLSX({ rangees: [] }) },
        { provide: FIRESTORE_BACKEND, useValue: backendCapacite },
      ],
    });
    const serviceCapacite = TestBed.inject(ProfsImportService);

    await serviceCapacite.importer(lignes);

    const items = (backendCapacite.upsertProfils as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0] as Array<{ data: Record<string, unknown> }>;
    expect(items[0]?.data['max_soutenance']).toBeUndefined();
  });
});

describe('maxSoutenanceDepuisStatut', () => {
  it('retourne 3 pour un statut à mi-temps', () => {
    expect(maxSoutenanceDepuisStatut('MI-T')).toBe(3);
    expect(maxSoutenanceDepuisStatut('mi-t')).toBe(3);
    expect(maxSoutenanceDepuisStatut(' mi_t ')).toBe(3);
    expect(maxSoutenanceDepuisStatut('MIT')).toBe(3);
  });

  it('retourne 5 pour tout autre statut (ou aucun statut)', () => {
    expect(maxSoutenanceDepuisStatut('TP')).toBe(5);
    expect(maxSoutenanceDepuisStatut('')).toBe(5);
    expect(maxSoutenanceDepuisStatut(undefined)).toBe(5);
    expect(maxSoutenanceDepuisStatut(null)).toBe(5);
  });
});

describe('maxSoutenanceDepuisLigne (colonne « nombre de mémoire max »)', () => {
  it('utilise la capacité du fichier quand elle est positive', () => {
    expect(maxSoutenanceDepuisLigne({ maxMemoires: 3 })).toBe(3);
    expect(maxSoutenanceDepuisLigne({ maxMemoires: 5, statut: 'Actif' })).toBe(5);
  });

  it('laisse la capacité non renseignée pour une valeur nulle ou libre', () => {
    expect(maxSoutenanceDepuisLigne({ maxMemoires: null })).toBeUndefined();
    expect(maxSoutenanceDepuisLigne({ maxMemoires: 0 })).toBeUndefined();
  });

  it('replie sur le statut quand la colonne est absente (format ancien)', () => {
    expect(maxSoutenanceDepuisLigne({ statut: 'MI-T' })).toBe(3);
    expect(maxSoutenanceDepuisLigne({ statut: 'TP' })).toBe(5);
    expect(maxSoutenanceDepuisLigne({})).toBe(5);
  });
});
