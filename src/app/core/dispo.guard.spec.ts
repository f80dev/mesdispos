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
import { NotifService } from './notif.service';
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
  let notif: { info: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    dispo = new FauxDispoService();
    notif = { info: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: CreneauService, useValue: new FauxCreneauService() },
        { provide: DispoService, useValue: dispo },
        { provide: NotifService, useValue: notif },
      ],
    });
  });

  function executer(): boolean {
    const resultat = TestBed.runInInjectionContext(() =>
      dispoMinCreneauxGuard({} as never, {} as never, {} as never, {} as never),
    );
    return resultat === true;
  }

  it('autorise la sortie quand le seuil est atteint', () => {
    dispo.nombreRetenus.set(NB_CRENEAUX_MIN);
    expect(executer()).toBe(true);
    expect(notif.info).not.toHaveBeenCalled();
  });

  it('bloque la sortie et informe quand le seuil est atteint', () => {
    dispo.nombreRetenus.set(NB_CRENEAUX_MIN - 1);
    expect(executer()).toBe(false);
    expect(notif.info).toHaveBeenCalledWith(MESSAGE_CRENEAUX_INSUFFISANTS);
  });

  it("n'exige pas le seuil si l'administration a proposé moins de 4 créneaux", () => {
    TestBed.overrideProvider(CreneauService, { useValue: { creneaux: signal(creneaux(2)) } });
    dispo.nombreRetenus.set(0);
    expect(executer()).toBe(true);
  });
});
