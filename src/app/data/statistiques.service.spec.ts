import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';

import { FIRESTORE_BACKEND, type FirestoreBackend, type Snapshot } from '../core/firestore.backend';
import { StatistiquesService, listeProfesseurs } from './statistiques.service';

/** Faux backend : inventaire `users` simulé. */
function fauxBackend(profils: Record<string, Record<string, unknown>>): FirestoreBackend {
  return {
    configure: true,
    ecouterCreneaux: () => () => undefined,
    ecouterDispos: () => () => undefined,
    setDispo: async () => undefined,
    deleteDispo: async () => undefined,
    lireIdsDispos: async () => [],
    upsertDispos: async () => 0,
    setProfil: async () => undefined,
    lireProfil: async () => null,
    listerIdsCreneaux: async () => [],
    upsertCreneaux: async () => 0,
    supprimerTousCreneaux: async () => 0,
    supprimerToutesDispos: async () => 0,
    estAdmin: async () => false,
    creerAdmin: async () => undefined,
    listerProfils: async () => Object.entries(profils).map(([uid, data]) => ({ uid, data })),
    upsertProfils: async () => 0,
    lireToutesDispos: async () => [],
    ecouterProfils: (suivant: (s: Snapshot) => void) => {
      suivant({
        docs: Object.entries(profils).map(([id, data]) => ({
          id,
          data: () => data,
        })),
      });
      return () => undefined;
    },
  };
}

describe('StatistiquesService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [] });
  });

  function service(profils: Record<string, Record<string, unknown>>): StatistiquesService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: FIRESTORE_BACKEND, useValue: fauxBackend(profils) }],
    });
    return TestBed.inject(StatistiquesService);
  }

  it('compte les professeurs connus et ceux ayant répondu', () => {
    const stats = service({
      anon_a: { login: 'a.b', nbDispos: 3 },
      anon_c: { login: 'c.d' },
      anon_e: { login: 'e.f', nbDispos: 0 },
    });
    stats.ecouter();

    expect(stats.total()).toBe(3);
    expect(stats.repondants()).toBe(1);
  });

  it('ignore les partitions sans login et sans disponibilité (saisie libre)', () => {
    const stats = service({
      anon_a: { login: 'a.b', nbDispos: 1 },
      anon_x: { prenom: 'Pauline' },
    });
    stats.ecouter();

    expect(stats.total()).toBe(1);
    expect(stats.repondants()).toBe(1);
  });

  it('ignore un compteur invalide', () => {
    const stats = service({
      anon_a: { login: 'a.b', nbDispos: 'beaucoup' },
    });
    stats.ecouter();

    expect(stats.repondants()).toBe(0);
  });

  it('liste les professeurs avec leur nombre de créneaux', () => {
    const stats = service({
      anon_b: { login: 'b.c', nom: 'BERNARD', prenom: 'Basile', nbDispos: 4 },
      anon_a: { login: 'a.b', nom: 'ABENSOUR', prenom: 'Judith', nbDispos: 2 },
    });
    stats.ecouter();

    expect(stats.professeurs()).toEqual([
      { uid: 'anon_a', nomComplet: 'Judith ABENSOUR', login: 'a.b', nbDispos: 2 },
      { uid: 'anon_b', nomComplet: 'Basile BERNARD', login: 'b.c', nbDispos: 4 },
    ]);
  });

  it('ignore les partitions sans login et sans disponibilité', () => {
    expect(
      listeProfesseurs([{ uid: 'anon_x', data: { prenom: 'Pauline' } }]),
    ).toEqual([]);
  });

  it("signale l'erreur de lecture", () => {
    const backend = fauxBackend({});
    vi.spyOn(backend, 'ecouterProfils').mockImplementation((_s, erreur) => {
      erreur('permission-denied');
      return () => undefined;
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: FIRESTORE_BACKEND, useValue: backend }],
    });
    const stats = TestBed.inject(StatistiquesService);
    stats.ecouter();

    expect(stats.erreur()).toBe('permission-denied');
    expect(stats.chargement()).toBe(false);
  });
});
