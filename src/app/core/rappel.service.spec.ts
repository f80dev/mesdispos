import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DUREE_RAPPEL_MS, RappelService } from './rappel.service';

describe('RappelService', () => {
  let service: RappelService;
  let navigateByUrl: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    navigateByUrl = vi.fn(async () => true);
    TestBed.configureTestingModule({
      providers: [{ provide: Router, useValue: { navigateByUrl } }],
    });
    service = TestBed.inject(RappelService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('affiche la popup avec le message demandé', () => {
    service.demander('Sélectionnez au moins 4 créneaux.');
    expect(service.visible()).toBe(true);
    expect(service.message()).toBe('Sélectionnez au moins 4 créneaux.');
    expect(service.secondesRestantes()).toBe(Math.round(DUREE_RAPPEL_MS / 1000));
  });

  it('referme la popup et annule le retour automatique', async () => {
    service.demander('Rappel');
    service.masquer();
    expect(service.visible()).toBe(false);

    await vi.advanceTimersByTimeAsync(DUREE_RAPPEL_MS + 100);
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('retourne à la page de connexion après 4 secondes', async () => {
    service.demander('Rappel');
    expect(service.visible()).toBe(true);

    await vi.advanceTimersByTimeAsync(DUREE_RAPPEL_MS);

    expect(navigateByUrl).toHaveBeenCalledWith('/login');
    expect(service.visible()).toBe(false);
  });

  it('décompte les secondes restantes', async () => {
    service.demander('Rappel');
    await vi.advanceTimersByTimeAsync(1000);
    expect(service.secondesRestantes()).toBe(3);
  });
});
