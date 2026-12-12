import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { RappelService } from './rappel.service';

describe('RappelService', () => {
  let service: RappelService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(RappelService);
  });

  it('affiche la fenêtre avec le message demandé', async () => {
    const promesse = service.demander('Sélectionnez au moins 4 créneaux.');
    expect(service.visible()).toBe(true);
    expect(service.message()).toBe('Sélectionnez au moins 4 créneaux.');
    service.repondre('revenir');
    await promesse;
  });

  it("résout « quitter » quand l'utilisateur choisit de quitter", async () => {
    const promesse = service.demander('Rappel');
    service.repondre('quitter');
    await expect(promesse).resolves.toBe('quitter');
    expect(service.visible()).toBe(false);
  });

  it("résout « revenir » quand l'utilisateur choisit de rester", async () => {
    const promesse = service.demander('Rappel');
    service.repondre('revenir');
    await expect(promesse).resolves.toBe('revenir');
    expect(service.visible()).toBe(false);
  });

  it("masquer referme la fenêtre et équivaut à « revenir »", async () => {
    const promesse = service.demander('Rappel');
    service.masquer();
    await expect(promesse).resolves.toBe('revenir');
    expect(service.visible()).toBe(false);
  });
});
