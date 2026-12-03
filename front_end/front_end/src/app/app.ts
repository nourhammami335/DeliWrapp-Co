import { isPlatformBrowser } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DetectiveService, Verdict } from '../detective.service';

export interface ChatMessage {
  id: number;
  kind: 'bot' | 'me' | 'sys';
  text: string;
  time: string;
}

@Component({
  selector: 'app-root',
  imports: [FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly detective = inject(DetectiveService);
  private readonly platformId = inject(PLATFORM_ID);
  private nextId = 1;
  private shownAt = 0;
  private pasted = false;
  private viaAi = false;

  protected readonly messagesContainer = viewChild<ElementRef<HTMLElement>>('messagesContainer');

  protected readonly messages = signal<ChatMessage[]>([]);
  protected readonly answer = signal('');
  protected readonly sessionId = signal<string | null>(null);
  protected readonly turn = signal(0);
  protected readonly maxTurns = signal(0);
  protected readonly suspicion = signal(50);
  protected readonly started = signal(false);
  protected readonly busy = signal(false);
  protected readonly thinking = signal<string | null>(null);
  protected readonly verdict = signal<Verdict | null>(null);
  protected readonly menuOpen = signal(false);
  protected readonly today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

  protected readonly inGame = computed(() => this.started() && !this.verdict());
  protected readonly isAiLean = computed(() => this.suspicion() >= 50);

  constructor() {
    effect(() => {
      this.messages();
      this.thinking();
      this.verdict();
      if (isPlatformBrowser(this.platformId)) {
        queueMicrotask(() => {
          const el = this.messagesContainer()?.nativeElement;
          if (el) el.scrollTop = el.scrollHeight;
        });
      }
    });
  }

  private add(kind: ChatMessage['kind'], text: string): void {
    const time = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    this.messages.update((list) => [...list, { id: this.nextId++, kind, text, time }]);
  }

  private errorText(error: HttpErrorResponse): string {
    if (error.status === 0) {
      return 'Impossible de joindre le serveur (http://localhost:3000). Vérifiez que back_end est démarré (npm start).';
    }
    return typeof error.error?.error === 'string' ? error.error.error : 'Une erreur est survenue. Réessayez.';
  }

  private resetInput(): void {
    this.answer.set('');
    this.pasted = false;
    this.viaAi = false;
    this.shownAt = Date.now();
  }

  protected start(): void {
    this.messages.set([]);
    this.verdict.set(null);
    this.busy.set(true);
    this.detective.start().subscribe({
      next: (s) => {
        this.sessionId.set(s.sessionId);
        this.maxTurns.set(s.maxTurns);
        this.turn.set(0);
        this.suspicion.set(50);
        this.started.set(true);
        this.add('bot', s.intro);
        this.add('bot', s.question);
        if (!s.llmConfigured) {
          this.add('sys', 'Mode hors-ligne : aucune clé API configurée, le détective utilise ses heuristiques maison.');
        }
        this.resetInput();
        this.busy.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.add('sys', this.errorText(e));
        this.busy.set(false);
      },
    });
  }

  protected submit(): void {
    const text = this.answer().trim();
    const id = this.sessionId();
    if (!text || !id || this.busy()) return;
    const payload = {
      sessionId: id,
      answer: text,
      elapsedMs: Date.now() - this.shownAt,
      pasted: this.pasted,
      viaAiButton: this.viaAi,
    };
    this.add('me', text);
    this.answer.set('');
    this.busy.set(true);
    this.thinking.set('L’inspecteur griffonne dans son carnet…');
    this.detective.answer(payload).subscribe({
      next: (res) => {
        this.thinking.set(null);
        this.add('bot', res.reply);
        this.turn.set(res.turn);
        this.maxTurns.set(res.maxTurns);
        this.suspicion.set(res.suspicion);
        if (res.done && res.verdict) {
          this.finish(res.verdict);
          return;
        }
        this.resetInput();
        this.busy.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.thinking.set(null);
        this.answer.set(text);
        this.add('sys', this.errorText(e));
        this.busy.set(false);
      },
    });
  }

  protected aiAnswer(): void {
    const id = this.sessionId();
    if (!id || this.busy()) return;
    this.busy.set(true);
    this.thinking.set('Ton IA réfléchit…');
    this.detective.aiAnswer(id).subscribe({
      next: (r) => {
        this.answer.set(r.answer);
        this.viaAi = true;
        this.pasted = true;
        this.thinking.set(null);
        this.busy.set(false);
      },
      error: (e: HttpErrorResponse) => {
        this.thinking.set(null);
        this.add('sys', this.errorText(e));
        this.busy.set(false);
      },
    });
  }

  protected quit(): void {
    const id = this.sessionId();
    this.menuOpen.set(false);
    if (!id || this.busy()) return;
    if (isPlatformBrowser(this.platformId) && !confirm('Quitter l’interrogatoire ? Je rendrai mon verdict avec ce que j’ai.')) return;
    this.busy.set(true);
    this.detective.quit(id).subscribe({
      next: (r) => this.finish(r.verdict),
      error: (e: HttpErrorResponse) => {
        this.add('sys', this.errorText(e));
        this.busy.set(false);
      },
    });
  }

  private finish(v: Verdict): void {
    this.verdict.set(v);
    this.suspicion.set(v.suspicion);
    this.busy.set(false);
  }

  protected replay(): void {
    this.started.set(false);
    this.verdict.set(null);
    this.messages.set([]);
    this.sessionId.set(null);
    this.suspicion.set(50);
  }

  protected onKeydown(event: Event): void {
    const e = event as KeyboardEvent;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      this.submit();
    }
  }

  protected onInput(event: Event): void {
    const el = event.target as HTMLTextAreaElement;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }

  /** Nouvelle partie (bouton « actualiser » de l'en-tête). */
  protected restart(): void {
    this.menuOpen.set(false);
    this.replay();
    this.start();
  }

  protected toggleMenu(): void {
    this.menuOpen.update((o) => !o);
  }

  protected onPaste(): void {
    this.pasted = true;
  }
}
