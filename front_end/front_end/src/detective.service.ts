import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface Signals {
  responseTimeMs: number; // temps entre l'affichage de la question et l'envoi
  pasted: boolean;        // true si un copier-coller a été détecté
}

export interface Verdict {
  verdict: 'human' | 'ai' | 'uncertain';
  confidence: number;
  arguments: string[];
  doubts: string[];
  conclusion: string;
}

export interface DetectiveReply {
  done: boolean;
  turn: number;
  maxTurns: number;
  message?: string;   // présent si done === false
  verdict?: Verdict;  // présent si done === true
}

@Injectable({ providedIn: 'root' })
export class DetectiveService {
  private base = 'http://localhost:3000/api/detective';
  history: ChatTurn[] = [];

  constructor(private http: HttpClient) {}

  /** Démarre une partie : récupère le message d'ouverture du détective. */
  start(): Observable<{ message: string; turn: number; maxTurns: number }> {
    return this.http
      .post<{ message: string; turn: number; maxTurns: number }>(`${this.base}/start`, {})
      .pipe(tap((r) => (this.history = [{ role: 'assistant', content: r.message }])));
  }

  /** Envoie la réponse du visiteur ; renvoie la prochaine question ou le verdict. */
  reply(message: string, signals: Signals): Observable<DetectiveReply> {
    return this.http
      .post<DetectiveReply>(`${this.base}/reply`, {
        message,
        conversationHistory: this.history,
        signals,
      })
      .pipe(
        tap((r) => {
          this.history.push({ role: 'user', content: message });
          if (!r.done && r.message) {
            this.history.push({ role: 'assistant', content: r.message });
          }
        })
      );
  }

  /** Le visiteur quitte l'interrogatoire : verdict immédiat sur ce qui existe déjà. */
  quit(): Observable<DetectiveReply> {
    return this.http.post<DetectiveReply>(`${this.base}/reply`, {
      quit: true,
      conversationHistory: this.history,
    });
  }
}