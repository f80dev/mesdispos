import { describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';

import { DispoProfService, filtrerProfsDispo, regrouperDisposParProf } from './dispo-prof.service';
import {
  FIRESTORE_BACKEND,
  type DispoAdmin,
  type FirestoreBackend,
  type ProfilAdmin,
} from '../core/firestore.backend';

function dispo(uid: string, id: string, data: Record<string, unknown>): DispoAdmin {
  return { uid, id, data };
}

function profil(uid: string, data: Record<string, unknown>): ProfilAdmin {
  return { uid, data };
}

describe('regrouperDisposParProf (disponibilités par professeur)', () => {
  it('regroupe les disponibilités par partition et trie par nom complet', () => {
    const resultat = regrouperDisposParProf(
      [
        profil('uid-b', { login: 'zoe.b', nom: 'BART', prenom: 'Zoé' }),
        profil('uid-a', { login: 'ana.a', nom: 'ALLA', prenom: 'Ana' }),
      ],
      [
        dispo('uid-b', '2026-01-12_0845_0930', {
          date: '2026-01-12',
          heureDebut: '08:45',
          heureFin: '09:30',
        }),
        dispo('uid-a', '2026-01-12_0900_1000', {
          date: '2026-01-12',
          heureDebut: '09:00',
          heureFin: '10:00',
        }),
        dispo('uid-a', '2026-01-11_0900_1000', {
          date: '2026-01-11',
          heureDebut: '09:00',
          heureFin: '10:00',
        }),
      ],
    );

    expect(resultat.map((prof) => prof.nomComplet)).toEqual(['Ana ALLA', 'Zoé BART']);
    expect(resultat[0]?.login).toBe('ana.a');
    expect(resultat[0]?.dispos).toHaveLength(2);
    // Tri date puis heure : la disponibilité du 11 janvier passe en premier.
    expect(resultat[0]?.dispos[0]?.date).toBe('2026-01-11');
    expect(resultat[1]?.dispos[0]?.heureDebut).toBe('08:45');
  });

  it('inclut les professeurs connectés n’ayant renseigné aucun créneau', () => {
    const resultat = regrouperDisposParProf(
      [
        profil('uid-a', { login: 'ana.alla', nom: 'ALLA', prenom: 'Ana' }),
        profil('uid-b', { login: 'zoe.bart', nom: 'BART', prenom: 'Zoé' }),
      ],
      [
        dispo('uid-a', '2026-01-12_0845_0930', {
          date: '2026-01-12',
          heureDebut: '08:45',
          heureFin: '09:30',
        }),
      ],
    );

    expect(resultat.map((prof) => prof.nomComplet)).toEqual(['Ana ALLA', 'Zoé BART']);
    expect(resultat[0]?.dispos).toHaveLength(1);
    expect(resultat[1]?.dispos).toHaveLength(0);
  });

  it('ignore les disponibilités mal formées', () => {
    const resultat = regrouperDisposParProf(
      [],
      [dispo('uid-a', 'creneau-invalide', { date: 'pas une date', heureDebut: '09:00' })],
    );
    expect(resultat).toEqual([]);
  });

  it('retombe sur les champs dénormalisés de la disponibilité si le profil est absent', () => {
    const resultat = regrouperDisposParProf(
      [],
      [
        dispo('uid-a', '2026-01-12_0845_0930', {
          date: '2026-01-12',
          heureDebut: '08:45',
          heureFin: '09:30',
          nom: 'DUPONT',
          prenom: 'Paul',
          login: 'paul.dupont',
        }),
      ],
    );
    expect(resultat).toHaveLength(1);
    expect(resultat[0]?.nomComplet).toBe('Paul DUPONT');
    expect(resultat[0]?.login).toBe('paul.dupont');
  });

  it('reporte la capacité « soutenance en anglais » lue dans users/{uid}', () => {
    const resultat = regrouperDisposParProf(
      [
        profil('uid-a', {
          login: 'ana.alla',
          nom: 'ALLA',
          prenom: 'Ana',
          soutenanceAnglais: true,
        }),
        profil('uid-b', { login: 'zoe.bart', nom: 'BART', prenom: 'Zoé' }),
      ],
      [
        dispo('uid-a', '2026-01-12_0845_0930', {
          date: '2026-01-12',
          heureDebut: '08:45',
          heureFin: '09:30',
        }),
        dispo('uid-b', '2026-01-12_0900_1000', {
          date: '2026-01-12',
          heureDebut: '09:00',
          heureFin: '10:00',
        }),
      ],
    );

    expect(resultat[0]?.soutenanceAnglais).toBe(true);
    expect(resultat[1]?.soutenanceAnglais).toBeUndefined();
  });

  it('reporte la capacité « max_soutenance » lue dans users/{uid}', () => {
    const resultat = regrouperDisposParProf(
      [
        profil('uid-a', {
          login: 'ana.alla',
          nom: 'ALLA',
          prenom: 'Ana',
          max_soutenance: 4,
        }),
        profil('uid-b', { login: 'zoe.bart', nom: 'BART', prenom: 'Zoé' }),
      ],
      [],
    );

    expect(resultat[0]?.maxSoutenance).toBe(4);
    expect(resultat[1]?.maxSoutenance).toBeUndefined();
  });

  it('ignore une capacité « max_soutenance » non numérique', () => {
    const resultat = regrouperDisposParProf(
      [profil('uid-a', { login: 'ana.alla', nom: 'ALLA', prenom: 'Ana', max_soutenance: '4' })],
      [],
    );

    expect(resultat[0]?.maxSoutenance).toBeUndefined();
  });
});

describe('filtrerProfsDispo (recherche dans la liste)', () => {
  const profs = regrouperDisposParProf(
    [
      profil('uid-a', { login: 'ana.alla', nom: 'ALLA', prenom: 'Ana' }),
      profil('uid-b', { login: 'zoe.bart', nom: 'BART', prenom: 'Zoé' }),
    ],
    [
      dispo('uid-a', '2026-01-12_0845_0930', {
        date: '2026-01-12',
        heureDebut: '08:45',
        heureFin: '09:30',
      }),
      dispo('uid-b', '2026-01-12_0900_1000', {
        date: '2026-01-12',
        heureDebut: '09:00',
        heureFin: '10:00',
      }),
    ],
  );

  it('renvoie tout le monde sans recherche', () => {
    expect(filtrerProfsDispo(profs, '')).toHaveLength(2);
    expect(filtrerProfsDispo(profs, null)).toHaveLength(2);
  });

  it('filtre sur le nom, le prénom ou le login, sans tenir compte des accents', () => {
    expect(filtrerProfsDispo(profs, 'zoe').map((p) => p.uid)).toEqual(['uid-b']);
    expect(filtrerProfsDispo(profs, 'ALLA').map((p) => p.uid)).toEqual(['uid-a']);
    expect(filtrerProfsDispo(profs, 'zoe.bart').map((p) => p.uid)).toEqual(['uid-b']);
  });

  it('exige tous les mots saisis', () => {
    expect(filtrerProfsDispo(profs, 'ana alla')).toHaveLength(1);
    expect(filtrerProfsDispo(profs, 'ana zoe')).toHaveLength(0);
  });
});

/** Faux backend : seule l'écriture du profil est utilisée ici. */
function backendFaux(setProfil: (uid: string, data: unknown) => Promise<void>): FirestoreBackend {
  return {
    configure: true,
    setProfil,
  } as unknown as FirestoreBackend;
}

describe('DispoProfService — capacité « max_soutenance »', () => {
  it('écrit la capacité dans users/{uid} (mise à jour optimiste)', async () => {
    const setProfil = vi.fn(async (_uid: string, _data: unknown) => undefined);
    TestBed.configureTestingModule({
      providers: [{ provide: FIRESTORE_BACKEND, useValue: backendFaux(setProfil) }],
    });
    const service = TestBed.inject(DispoProfService);
    service.profs.set(
      regrouperDisposParProf(
        [profil('uid-a', { login: 'ana.alla', nom: 'ALLA', prenom: 'Ana' })],
        [],
      ),
    );

    const ok = await service.definirMaxSoutenance('uid-a', 3);

    expect(ok).toBe(true);
    expect(setProfil).toHaveBeenCalledTimes(1);
    expect(setProfil.mock.calls[0]?.[0]).toBe('uid-a');
    expect(setProfil.mock.calls[0]?.[1]).toMatchObject({ max_soutenance: 3 });
    expect(service.profs()[0]?.maxSoutenance).toBe(3);
  });

  it('restaure la valeur précédente en cas d’échec de l’écriture', async () => {
    const setProfil = vi.fn(async (_uid: string, _data: unknown) => {
      throw new Error('permission-denied');
    });
    TestBed.configureTestingModule({
      providers: [{ provide: FIRESTORE_BACKEND, useValue: backendFaux(setProfil) }],
    });
    const service = TestBed.inject(DispoProfService);
    service.profs.set(
      regrouperDisposParProf(
        [profil('uid-a', { login: 'ana.alla', nom: 'ALLA', prenom: 'Ana', max_soutenance: 2 })],
        [],
      ),
    );

    const ok = await service.definirMaxSoutenance('uid-a', 5);

    expect(ok).toBe(false);
    expect(service.profs()[0]?.maxSoutenance).toBe(2);
  });
});
