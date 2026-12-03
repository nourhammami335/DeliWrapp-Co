import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { App, parseMessageSegments } from './app';

describe('parseMessageSegments', () => {
  it('splits plain text and fenced code blocks', () => {
    const segments = parseMessageSegments('Voici un exemple:\n```ts\nconst x = 1;\n```\nFin.');
    expect(segments).toEqual([
      { type: 'text', content: 'Voici un exemple:\n' },
      { type: 'code', language: 'ts', content: 'const x = 1;' },
      { type: 'text', content: '\nFin.' },
    ]);
  });
});

describe('App', () => {
  let httpMock: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  function flushInitRequests(): void {
    const healthReq = httpMock.expectOne('http://localhost:3000/api/health');
    healthReq.flush({ status: 'ok', configured: true, defaultModel: 'grok-4.3' });

    const modelsReq = httpMock.expectOne('http://localhost:3000/api/models');
    modelsReq.flush({
      models: [{ id: 'grok-4.3', label: 'Grok 4.3' }],
      source: 'fallback',
    });
  }

  it('should create the app and render Chatbot Grok welcome view', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests();
    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Chatbot Grok');
    expect(compiled.textContent).toContain('Connecté · grok-4.3');
  });

  it('should send a message without duplicating it in history and render Grok reply', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests();
    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const textarea = compiled.querySelector('textarea') as HTMLTextAreaElement;
    const form = compiled.querySelector('form') as HTMLFormElement;

    textarea.value = 'Bonjour Grok';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();

    const chatReq = httpMock.expectOne('http://localhost:3000/api/chat');
    expect(chatReq.request.method).toBe('POST');
    expect(chatReq.request.body.message).toBe('Bonjour Grok');
    expect(chatReq.request.body.conversationHistory).toEqual([]);

    chatReq.flush({
      message: 'Salut ! Voici du code :\n```js\nconsole.log("ok");\n```',
      role: 'assistant',
      model: 'grok-4.3',
    });
    fixture.detectChanges();
    await fixture.whenStable();

    expect(compiled.textContent).toContain('Bonjour Grok');
    expect(compiled.querySelector('pre.code-block')?.textContent).toContain('console.log("ok");');
  });

  it('should show error state with retry and clear conversation', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    flushInitRequests();
    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const textarea = compiled.querySelector('textarea') as HTMLTextAreaElement;
    const form = compiled.querySelector('form') as HTMLFormElement;

    textarea.value = 'Test erreur';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
    await fixture.whenStable();

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();

    const chatReq = httpMock.expectOne('http://localhost:3000/api/chat');
    chatReq.flush(
      { error: 'Clé API Grok manquante.' },
      { status: 503, statusText: 'Service Unavailable' }
    );
    fixture.detectChanges();
    await fixture.whenStable();

    expect(compiled.textContent).toContain('Clé API Grok manquante.');
    expect(compiled.querySelector('.meta-action.retry')).not.toBeNull();

    const clearBtn = Array.from(compiled.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nouvelle conversation')
    ) as HTMLButtonElement;
    clearBtn.click();
    fixture.detectChanges();

    expect(compiled.textContent).not.toContain('Test erreur');
    expect(compiled.querySelectorAll('.starter-chip').length).toBe(3);
  });
});
