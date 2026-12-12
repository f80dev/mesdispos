import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MESSAGE_CRENEAUX_INSUFFISANTS,
  NB_CRENEAUX_MIN,
  dispoMinCreneauxGuard,
} from './dispo.guard';
import { CreneauService } from '../data/creneau.service';
import { DispoService } from '../data/dispo.service';
import { RappelService } from './rappel.service';
import { AuthService } from './auth.service';
import type { Creneau } from '../data/models';

function creneaux(n: number): Creneau[] {
  return Array.from({ length: n }, (_unused, index) => ({
    id: `2026-01-12_08${index}_09${index}`,
    date: '2026-01-12',
    heureDebut: '08:00',
    heureFin: '09:00',
  }));
}

class FauxCreneauService {
  readonly creneaux = signal<Creneau[]>(creneaux(6));
}

class FauxDispoService {
  readonly nombreRetenus = signal(0);
}

describe('dispoMinCreneauxGuard', () => {
  let dispo: FauxDispoService;
  let rappel: {
    demander: ReturnType<typeof vi.fn>;
    repondre: ReturnType<typeof vi.fn>;
  };
  let auth: { user: ReturnType<typeof vi.fn>; sessionAdmin: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    dispo = new FauxDispoService();
    rappel = {
      demander: vi.fn(async () => 'revenir' as const),
      repondre: vi.fn(),
    };
    auth = {
      user: vi.fn(() => ({ uid: 'anon_1', displayName: 'Pauline', session: 'nom' })),
      sessionAdmin: vi.fn(() => null),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: CreneauService, useValue: new FauxCreneauService() },
        { provide: DispoService, useValue: dispo },
        { provide: RappelService, useValue: rappel },
        { provide: AuthService, useValue: auth },
      ],
    });
  });

  async function executer(): Promise<boolean> {
    const resultat = await TestBed.runInInjectionContext(() =>
      dispoMinCreneauxGuard({} as never, {} as never, {} as never, {} as never),
    );
    return resultat === true;
  }

  it('autorise la sortie quand le seuil est atteint', async () => {
    dispo.nombreRetenus.set(NB_CRENEAUX_MIN);
    expect(await executer()).toBe(true);
    expect(rappel.demander).not.toHaveBeenCalled();
  });

  it('bloque la sortie et ouvre la fenêtre d’avertissement quand le seuil est atteint', async () => {
    dispo.nombreRetenus.set(NB_CRENEAUX_MIN - 1);
    expect(await executer()).toBe(false);
    expect(rappel.demander).toHaveBeenCalledWith(MESSAGE_CRENEAUX_INSUFFISANTS);
  });

  it("n'exige pas le seuil si l'administration a proposé moins de 4 créneaux", async () => {
    TestBed.overrideProvider(CreneauService, { useValue: { creneaux: signal(creneaux(2)) } });
    dispo.nombreRetenus.set(0);
    expect(await executer()).toBe(true);
  });

  it('autorise la sortie quand l’utilisateur choisit « quitter »', async () => {
    rappel.demander.mockResolvedValue('quitter' as never);
    dispo.nombreRetenus.set(0);
    expect(await executer()).toBe(true);
  });

  it('autorise la sortie quand la session est fermée', async () => {
    auth.user.mockReturnValue(null);
    dispo.nombreRetenus.set(0);
    expect(await executer()).toBe(true);
    expect(rappel.demander).not.toHaveBeenCalled();
  });
});
