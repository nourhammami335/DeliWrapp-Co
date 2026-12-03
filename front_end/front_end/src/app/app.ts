import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import {
  Component,
  ElementRef,
  OnInit,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';

export interface MessageSegment {
  type: 'text' | 'code';
  content: string;
  language?: string;
}

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  segments: MessageSegment[];
  model?: string;
  isError?: boolean;
  isWelcome?: boolean;
}

export interface GrokModelOption {
  id: string;
  label: string;
}

interface HealthResponse {
  status: string;
  configured: boolean;
  defaultModel?: string;
  message?: string;
}

interface ModelsResponse {
  models: GrokModelOption[];
  source: string;
}

interface ChatResponse {
  message: string;
  role: 'assistant';
  model?: string;
}

const WELCOME_TEXT =
  'Bonjour ! Je suis votre assistant propulsé par l’API Grok (xAI). Posez-moi une question, demandez-moi du code ou une explication.';

const DEFAULT_SYSTEM_PROMPT =
  'Tu es Grok, un assistant IA utile, clair et précis développé par xAI. Réponds dans la langue de l’utilisateur.';

const DEFAULT_MODELS: GrokModelOption[] = [
  { id: 'grok-beta', label: 'Grok Beta' },
  { id: 'grok-2', label: 'Grok 2' },
  { id: 'grok-vision-beta', label: 'Grok Vision Beta' },
];

export function parseMessageSegments(text: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', content: text.slice(lastIndex, match.index) });
    }
    segments.push({
      type: 'code',
      language: match[1] || 'code',
      content: match[2].replace(/\n$/, ''),
    });
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', content: text.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', content: text }];
}

@Component({
  selector: 'app-root',
  imports: [FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly apiBaseUrl = 'http://localhost:3000/api';
  private nextId = 1;

  protected readonly messagesContainer = viewChild<ElementRef<HTMLElement>>('messagesContainer');
  protected readonly messageInput = viewChild<ElementRef<HTMLTextAreaElement>>('messageInput');

  protected readonly message = signal('');
  protected readonly messages = signal<ChatMessage[]>([]);
  protected readonly isLoading = signal(false);
  protected readonly showSettings = signal(false);
  protected readonly copiedMessageId = signal<number | null>(null);

  protected readonly models = signal<GrokModelOption[]>(DEFAULT_MODELS);
  protected readonly selectedModel = signal('grok-beta');
  protected readonly systemPrompt = signal(DEFAULT_SYSTEM_PROMPT);
  protected readonly temperature = signal(0.7);
  protected readonly customApiKey = signal('');

  protected readonly backendStatus = signal<'checking' | 'ready' | 'needs-key' | 'offline'>('checking');
  protected readonly lastFailedPrompt = signal<string | null>(null);

  protected readonly starterPrompts = [
    'Explique-moi le fonctionnement d’une API REST simplement.',
    'Écris une fonction TypeScript pour trier un tableau d’objets.',
    'Donne-moi 3 idées originales pour un projet de hackathon.',
  ];

  protected readonly hasOnlyWelcome = computed(() => {
    const list = this.messages();
    return list.length === 1 && !!list[0].isWelcome;
  });

  protected readonly isConfigured = computed(
    () => this.backendStatus() === 'ready' || this.customApiKey().trim().length > 0
  );

  constructor() {
    this.resetWelcome();

    effect(() => {
      this.messages();
      this.isLoading();
      if (isPlatformBrowser(this.platformId)) {
        queueMicrotask(() => this.scrollToBottom());
      }
    });
  }

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      this.checkBackendHealth();
      this.loadModels();
    }
  }

  protected checkBackendHealth(): void {
    this.backendStatus.set('checking');
    this.http.get<HealthResponse>(`${this.apiBaseUrl}/health`).subscribe({
      next: (health) => {
        if (health.defaultModel) {
          this.selectedModel.set(health.defaultModel);
        }
        this.backendStatus.set(health.configured ? 'ready' : 'needs-key');
      },
      error: () => {
        this.backendStatus.set('offline');
      },
    });
  }

  protected loadModels(): void {
    const headers = this.buildAuthHeaders();
    this.http.get<ModelsResponse>(`${this.apiBaseUrl}/models`, { headers }).subscribe({
      next: (res) => {
        if (Array.isArray(res.models) && res.models.length > 0) {
          this.models.set(res.models);
          if (!res.models.some((m) => m.id === this.selectedModel())) {
            this.selectedModel.set(res.models[0].id);
          }
        }
      },
      error: () => {
        // Keep default fallback model list
      },
    });
  }

  protected useStarterPrompt(prompt: string): void {
    this.message.set(prompt);
    this.sendMessage();
  }

  protected sendMessage(overrideText?: string): void {
    const text = (overrideText ?? this.message()).trim();
    if (!text || this.isLoading()) {
      return;
    }

    // Build history BEFORE adding the current user message, excluding welcome & error entries
    const conversationHistory = this.messages()
      .filter((msg) => !msg.isError && !msg.isWelcome)
      .map((msg) => ({
        role: msg.role,
        content: msg.text,
      }));

    if (!overrideText) {
      this.messages.update((msgs) => [
        ...msgs,
        {
          id: this.nextId++,
          role: 'user',
          text,
          segments: parseMessageSegments(text),
        },
      ]);
      this.message.set('');
      this.resetTextareaHeight();
    }

    this.lastFailedPrompt.set(null);
    this.isLoading.set(true);

    const headers = this.buildAuthHeaders();

    this.http
      .post<ChatResponse>(
        `${this.apiBaseUrl}/chat`,
        {
          message: text,
          conversationHistory,
          model: this.selectedModel(),
          systemPrompt: this.systemPrompt(),
          temperature: this.temperature(),
        },
        { headers }
      )
      .subscribe({
        next: (response) => {
          const reply = response.message || 'Réponse vide reçue.';
          this.messages.update((msgs) => [
            ...msgs,
            {
              id: this.nextId++,
              role: 'assistant',
              text: reply,
              segments: parseMessageSegments(reply),
              model: response.model || this.selectedModel(),
            },
          ]);
          this.isLoading.set(false);
        },
        error: (error: HttpErrorResponse) => {
          const errorText = this.extractErrorMessage(error);
          this.lastFailedPrompt.set(text);
          this.messages.update((msgs) => [
            ...msgs,
            {
              id: this.nextId++,
              role: 'assistant',
              text: errorText,
              segments: parseMessageSegments(errorText),
              isError: true,
            },
          ]);
          this.isLoading.set(false);
        },
      });
  }

  protected retryLastMessage(): void {
    const failedPrompt = this.lastFailedPrompt();
    if (!failedPrompt || this.isLoading()) {
      return;
    }
    this.messages.update((msgs) => msgs.filter((m) => !m.isError));
    this.sendMessage(failedPrompt);
  }

  protected handleEnter(event: Event): void {
    const keyboardEvent = event as KeyboardEvent;
    if (keyboardEvent.key === 'Enter' && !keyboardEvent.shiftKey) {
      keyboardEvent.preventDefault();
      this.sendMessage();
    }
  }

  protected onMessageInput(value: string): void {
    this.message.set(value);
    const textarea = this.messageInput()?.nativeElement;
    if (textarea) {
      textarea.style.height = 'auto';
      textarea.style.height = `${Math.min(textarea.scrollHeight, 150)}px`;
    }
  }

  protected clearChat(): void {
    this.lastFailedPrompt.set(null);
    this.resetWelcome();
  }

  protected toggleSettings(): void {
    this.showSettings.update((open) => !open);
  }

  protected applyApiKey(): void {
    this.loadModels();
    this.showSettings.set(false);
  }

  protected async copyMessage(msg: ChatMessage): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || !navigator?.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(msg.text);
      this.copiedMessageId.set(msg.id);
      setTimeout(() => {
        if (this.copiedMessageId() === msg.id) {
          this.copiedMessageId.set(null);
        }
      }, 2000);
    } catch {
      // Ignore clipboard permission denials
    }
  }

  private resetWelcome(): void {
    this.messages.set([
      {
        id: this.nextId++,
        role: 'assistant',
        text: WELCOME_TEXT,
        segments: parseMessageSegments(WELCOME_TEXT),
        isWelcome: true,
      },
    ]);
  }

  private buildAuthHeaders(): HttpHeaders {
    let headers = new HttpHeaders();
    const key = this.customApiKey().trim();
    if (key) {
      headers = headers.set('x-grok-api-key', key);
    }
    return headers;
  }

  private extractErrorMessage(error: HttpErrorResponse): string {
    if (error.status === 0) {
      return 'Impossible de joindre le serveur backend (http://localhost:3000). Vérifiez que back_end est démarré.';
    }
    const serverError = error.error?.error;
    const serverDetails = error.error?.details;
    if (typeof serverError === 'string' && typeof serverDetails === 'string') {
      return `${serverError} (${serverDetails})`;
    }
    if (typeof serverError === 'string') {
      return serverError;
    }
    return 'Désolé, une erreur s’est produite lors de l’appel à Grok. Veuillez réessayer.';
  }

  private scrollToBottom(): void {
    const container = this.messagesContainer()?.nativeElement;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }

  private resetTextareaHeight(): void {
    const textarea = this.messageInput()?.nativeElement;
    if (textarea) {
      textarea.style.height = 'auto';
    }
  }
}
