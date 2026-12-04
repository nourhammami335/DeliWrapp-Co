import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable } from 'rxjs';

export interface Evidence {
  round: number;
  type: 'ia' | 'humain';
  text: string;
}

export interface Verdict {
  label: 'IA' | 'Humain' | 'Indéterminé';
  isAi: boolean;
  suspicion: number; // 0-100
  confidence: number; // 0-100
  summary: string;
  punchline: string;
  evidence: Evidence[];
  quit: boolean;
  usedAiButton: boolean;
}

export interface StartResponse {
  sessionId: string;
  maxTurns: number;
  turn: number;
  intro: string;
  question: string;
  llmConfigured: boolean;
}

export interface AnswerResponse {
  turn: number;
  maxTurns: number;
  reply: string;
  suspicion: number;
  llmOnline: boolean;
  done: boolean;
  verdict?: Verdict;
}

export interface AnswerPayload {
  sessionId: string;
  answer: string;
  elapsedMs: number; // temps entre l'affichage de la question et l'envoi
  pasted: boolean; // copier-coller détecté
  viaAiButton: boolean; // réponse générée via « laisser une IA répondre »
}

const API_KEY_STORAGE = 'detectiveApiKey';

@Injectable({ providedIn: 'root' })
export class DetectiveService {
  private readonly http = inject(HttpClient);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  // En local (ng serve sur :4200) le back tourne sur :3000 ; en production, le back sert aussi le front (même origine).
  private readonly base =
    this.isBrowser && location.port === '4200' ? 'http://localhost:3000/api/detective' : '/api/detective';

  getApiKey(): string {
    return this.isBrowser ? (localStorage.getItem(API_KEY_STORAGE) ?? '') : '';
  }

  setApiKey(key: string): void {
    if (!this.isBrowser) return;
    const trimmed = key.trim();
    trimmed ? localStorage.setItem(API_KEY_STORAGE, trimmed) : localStorage.removeItem(API_KEY_STORAGE);
  }

  private headers(): HttpHeaders {
    const key = this.getApiKey();
    return key ? new HttpHeaders({ 'x-grok-api-key': key }) : new HttpHeaders();
  }

  start(): Observable<StartResponse> {
    return this.http.post<StartResponse>(`${this.base}/start`, {}, { headers: this.headers() });
  }

  answer(payload: AnswerPayload): Observable<AnswerResponse> {
    return this.http.post<AnswerResponse>(`${this.base}/answer`, payload, { headers: this.headers() });
  }

  /** Le visiteur quitte l'interrogatoire : verdict immédiat. */
  quit(sessionId: string): Observable<{ done: boolean; verdict: Verdict }> {
    return this.http.post<{ done: boolean; verdict: Verdict }>(`${this.base}/quit`, { sessionId }, { headers: this.headers() });
  }

  /** Une IA répond à la place du visiteur pour tenter de tromper le détective. */
  aiAnswer(sessionId: string): Observable<{ answer: string }> {
    return this.http.post<{ answer: string }>(`${this.base}/ai-answer`, { sessionId }, { headers: this.headers() });
  }
}
