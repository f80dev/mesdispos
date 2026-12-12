import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { computed, signal } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DisposPageComponent } from './dispos-page.component';
import { CreneauCalendarComponent } from './creneau-calendar.component';
import { CreneauService } from '../../data/creneau.service';
import { DispoService } from '../../data/dispo.service';
import { StatistiquesService } from '../../data/statistiques.service';
import { RappelService } from '../../core/rappel.service';
import { grouperParJour } from '../../shared/date.util';
import type { Creneau } from '../../data/models';

/* Doubles de test ---------------------------------------------------------- */

const CRENEAUX: Creneau[] = [
  { id: '2026-01-12_0845_0930', date: '2026-01-12', heureDebut: '08:45', heureFin: '09:30' },
  { id: '2026-01-12_1400_1500', date: '2026-01-12', heureDebut: '14:00', heureFin: '15:00' },
];

class FauxCreneauService {
  readonly creneaux = signal<Creneau[]>(CRENEAUX);
  readonly chargement = signal(false);
  readonly erreur = signal<string | null>(null);
  readonly ecouter = vi.fn(() => () => undefined);
  readonly arreter = vi.fn();
  readonly reecouter = vi.fn();
}

class FauxDispoService {
  /** Source de vérité du faux service : les `computed` en découlent. */
  readonly creneaux = signal<Creneau[]>(CRENEAUX);
  readonly retenusIds = signal<string[]>([]);
  readonly chargement = signal(false);
  readonly erreur = signal<string | null>(null);

  readonly basculer = vi.fn(async (_creneau: Creneau) => undefined);
  readonly ecouter = vi.fn(() => () => undefined);
  readonly arreter = vi.fn();
  readonly reecouter = vi.fn();
  readonly estEnCours = vi.fn((_creneauId: string) => false);

  readonly disponibles = computed(() => {
    const retenus = new Set(this.retenusIds());
    return this.creneaux().filter((creneau) => !retenus.has(creneau.id));
  });

  readonly retenus = computed(() =>
    this.retenusIds().map(
      (id) =>
        CRENEAUX.find((creneau) => creneau.id === id) ?? {
          id,
          date: '2026-01-12',
          heureDebut: '10:00',
          heureFin: '11:00',
        },
    ),
  );

  readonly nombreRetenus = computed(() => this.retenus().length);

  readonly idsSelectionnes = computed<ReadonlySet<string>>(() => new Set(this.retenusIds()));
}

class FauxStatistiquesService {
  readonly total = computed(() => 12);
  readonly repondants = computed(() => 5);
  readonly ecouter = vi.fn();
  readonly arreter = vi.fn();
}

/** Faux service de rappel : la fenêtre d'avertissement est pilotée par des signaux. */
class FauxRappelService {
  readonly visible = signal(false);
  readonly message = signal(
    "Vous devez saisir au moins 4 créneaux avant de quitter cette page.",
  );
  readonly repondre = vi.fn((_choix: 'revenir' | 'quitter') => {
    this.visible.set(false);
  });
  readonly masquer = vi.fn(() => {
    this.visible.set(false);
  });
}

describe('DisposPageComponent (F3 / F4)', () => {
  let fixture: ComponentFixture<DisposPageComponent>;
  let creneaux: FauxCreneauService;
  let dispo: FauxDispoService;
  let statistiques: FauxStatistiquesService;
  let rappel: FauxRappelService;

  function titreSection(id: string): string {
    const titre = fixture.nativeElement.querySelector(`#${id}`) as HTMLElement | null;
    return titre?.textContent?.trim() ?? '';
  }

  function textesH(): string[] {
    return [...fixture.nativeElement.querySelectorAll('h3')].map(
      (h) => (h as HTMLElement).textContent?.trim() ?? '',
    );
  }

  beforeEach(async () => {
    creneaux = new FauxCreneauService();
    dispo = new FauxDispoService();
    statistiques = new FauxStatistiquesService();
    rappel = new FauxRappelService();

    await TestBed.configureTestingModule({
      imports: [DisposPageComponent],
      providers: [
        { provide: CreneauService, useValue: creneaux },
        { provide: DispoService, useValue: dispo },
        { provide: StatistiquesService, useValue: statistiques },
        { provide: RappelService, useValue: rappel },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DisposPageComponent);
  });

  it("s'abonne aux deux services à la création et se désabonne à la destruction", () => {
    fixture.detectChanges();
    expect(creneaux.ecouter).toHaveBeenCalled();
    expect(dispo.ecouter).toHaveBeenCalled();

    fixture.destroy();
    expect(creneaux.arreter).toHaveBeenCalled();
    expect(dispo.arreter).toHaveBeenCalled();
  });

  it("rend les deux sections dans l'ordre du cahier", () => {
    fixture.detectChanges();

    expect(titreSection('titre-disponibles')).toContain('Créneaux disponibles');
    expect(titreSection('titre-retenus')).toContain('Calendrier des créneaux');
  });

  it('affiche la liste des créneaux disponibles au-dessus du calendrier', () => {
    fixture.detectChanges();

    const sections = [...fixture.nativeElement.querySelectorAll('section.section')];
    const indexDisponibles = sections.findIndex((s) => s.querySelector('#titre-disponibles'));
    const indexCalendrier = sections.findIndex((s) => s.querySelector('#titre-retenus'));

    expect(indexDisponibles).toBeGreaterThanOrEqual(0);
    expect(indexCalendrier).toBeGreaterThan(indexDisponibles);
    expect(fixture.nativeElement.querySelector('app-creneau-calendar')).toBeTruthy();
  });

  it('positionne tous les créneaux dans le calendrier (retenus ou non)', () => {
    fixture.detectChanges();

    const calendrier = fixture.debugElement.query(By.directive(CreneauCalendarComponent));
    expect(calendrier).toBeTruthy();
    const composant = calendrier.componentInstance as CreneauCalendarComponent;
    expect(composant.creneaux().length).toBe(CRENEAUX.length);
  });

  it('affiche le compteur N des disponibilités', () => {
    fixture.detectChanges();
    expect(titreSection('titre-retenus')).toContain('(0 / 2)');

    dispo.retenusIds.set([CRENEAUX[0]?.id ?? '']);
    fixture.detectChanges();
    expect(titreSection('titre-retenus')).toContain('(1 / 2)');
  });

  it('regroupe les créneaux par jour avec le libellé français', () => {
    fixture.detectChanges();
    expect(textesH()).toContain('lundi 12 janvier 2026');
  });

  it("affiche l'état de chargement", () => {
    creneaux.chargement.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('mat-progress-bar')).toBeTruthy();
  });

  it("affiche l'état vide de chaque section", () => {
    dispo.retenusIds.set([]);
    dispo.creneaux.set([]);
    fixture.detectChanges();

    const textes = fixture.nativeElement.textContent as string;
    expect(textes).toContain('Aucun créneau proposé pour le moment.');
  });

  it("affiche l'état d'erreur avec un bouton Réessayer qui réécoute", () => {
    creneaux.erreur.set('Impossible de lire les créneaux.');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Impossible de lire les créneaux.');
    const bouton = [...fixture.nativeElement.querySelectorAll('button')].find((b) =>
      (b as HTMLElement).textContent?.includes('Réessayer'),
    ) as HTMLButtonElement | undefined;

    expect(bouton).toBeTruthy();
    bouton?.click();
    expect(creneaux.reecouter).toHaveBeenCalled();
    expect(dispo.reecouter).toHaveBeenCalled();
  });

  it('un clic sur un créneau émet basculer (aucun bouton de sauvegarde)', () => {
    fixture.detectChanges();

    const cartes = fixture.nativeElement.querySelectorAll('app-creneau-card button');
    expect(cartes.length).toBe(CRENEAUX.length);
    (cartes[0] as HTMLButtonElement).click();

    expect(dispo.basculer).toHaveBeenCalledWith(CRENEAUX[0]);
  });

  it('porte aria-pressed sur chaque ligne', () => {
    fixture.detectChanges();
    const cartes = [...fixture.nativeElement.querySelectorAll('app-creneau-card button')];

    expect(cartes[0]?.getAttribute('aria-pressed')).toBe('false');
    expect(cartes[0]?.getAttribute('aria-label')).toMatch(/^Disponible /);
  });

  it("n'expose aucun bouton d'enregistrement ni de confirmation", () => {
    fixture.detectChanges();
    const libelles: string[] = [...fixture.nativeElement.querySelectorAll('button')].map((b) =>
      ((b as HTMLElement).textContent ?? '').trim(),
    );
    const toutTexte = libelles.join(' ').toLowerCase();
    expect(toutTexte).not.toMatch(/enregistr/);
    expect(fixture.nativeElement.querySelector('mat-dialog-container')).toBeNull();
  });

  it('regroupe les disponibilités de la même façon que le service', () => {
    // Garde-fou : la page ne fait que consommer les `computed` du service.
    expect(grouperParJour(dispo.disponibles())).toHaveLength(1);
  });

  it('affiche la fenêtre d’avertissement avec les deux choix', () => {
    fixture.detectChanges();
    // Aucune fenêtre tant que le guard n'a pas été déclenché.
    expect(fixture.nativeElement.querySelector('.rappel-popup')).toBeNull();

    rappel.visible.set(true);
    fixture.detectChanges();

    const popup = fixture.nativeElement.querySelector('.rappel-popup') as HTMLElement;
    expect(popup).toBeTruthy();
    expect(popup.getAttribute('role')).toBe('alertdialog');
    expect(popup.textContent).toContain('Créneaux insuffisants');

    const libelles = [...popup.querySelectorAll('button')].map((b) =>
      ((b as HTMLElement).textContent ?? '').trim(),
    );
    expect(libelles).toContain('Quitter');
    expect(libelles).toContain('Revenir sur la page');
  });

  it('« Revenir sur la page » annule la sortie', () => {
    fixture.detectChanges();
    rappel.visible.set(true);
    fixture.detectChanges();

    const bouton = [...fixture.nativeElement.querySelectorAll('.rappel-actions button')].find(
      (b) => ((b as HTMLElement).textContent ?? '').includes('Revenir sur la page'),
    ) as HTMLButtonElement;
    bouton.click();

    expect(rappel.repondre).toHaveBeenCalledWith('revenir');
  });

  it('« Quitter » autorise la sortie', () => {
    fixture.detectChanges();
    rappel.visible.set(true);
    fixture.detectChanges();

    const bouton = [...fixture.nativeElement.querySelectorAll('.rappel-actions button')].find(
      (b) => ((b as HTMLElement).textContent ?? '').trim() === 'Quitter',
    ) as HTMLButtonElement;
    bouton.click();

    expect(rappel.repondre).toHaveBeenCalledWith('quitter');
  });

  it('referme la fenêtre dès que le seuil de 4 créneaux est atteint', () => {
    fixture.detectChanges();
    rappel.visible.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.rappel-popup')).toBeTruthy();

    dispo.retenusIds.set(['c1', 'c2', 'c3', 'c4']);
    fixture.detectChanges();

    expect(rappel.repondre).toHaveBeenCalledWith('quitter');
    expect(fixture.nativeElement.querySelector('.rappel-popup')).toBeNull();
  });

  it('affiche le nombre de répondants et le nombre total de professeurs', () => {
    fixture.detectChanges();
    const textes = fixture.nativeElement.textContent as string;
    expect(textes).toContain('5');
    expect(textes).toContain('12');
    expect(textes).toContain('ont déclaré au moins une disponibilité');
  });
});
