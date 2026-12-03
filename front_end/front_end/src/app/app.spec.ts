import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { App } from './app';

describe('App (Inspecteur Turing)', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('shows the detective title and a start button', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h1')?.textContent).toContain('Inspecteur Turing');
    expect(el.textContent).toContain("Commencer l'interrogatoire");
  });

  it('starts the interrogation and displays the first question', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Commencer')) as HTMLButtonElement).click();

    const req = httpMock.expectOne('http://localhost:3000/api/detective/start');
    req.flush({ sessionId: 's1', maxTurns: 6, turn: 0, intro: 'Bienvenue', question: 'Première question ?', llmConfigured: true });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el.textContent).toContain('Première question ?');
    expect(el.textContent).toContain('Réponse 0 / 6');
  });
});
