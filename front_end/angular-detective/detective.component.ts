import { ChangeDetectorRef, Component, ElementRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';

/** URL du back-end (npm start dans back_end). CORS est déjà activé côté serveur. */
const API_BASE = 'http://localhost:3000';

interface ChatMsg { text: string; cls: 'bot' | 'me' | 'sys' | 'typing'; }
interface Evidence { round: number; type: 'ia' | 'humain'; text: string; }
interface Verdict {
  label: string; suspicion: number; confidence: number; summary: string;
  punchline: string; evidence: Evidence[]; quit: boolean;
}

@Component({
  selector: 'app-detective',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './detective.component.html',
  styleUrls: ['./detective.component.css'],
})
export class DetectiveComponent {
  @ViewChild('chatBox') chatBox!: ElementRef<HTMLDivElement>;

  messages: ChatMsg[] = [];
  sessionId: string | null = null;
  turn = 0;
  maxTurns = 0;
  suspicion = 50;
  started = false;
  busy = false;
  verdict: Verdict | null = null;
  answer = '';

  private shownAt = 0;
  private pasted = false;
  private viaAi = false;

  constructor(private cdr: ChangeDetectorRef) {}

  private add(text: string, cls: ChatMsg['cls']): ChatMsg {
    const m: ChatMsg = { text, cls };
    this.messages.push(m);
    this.cdr.detectChanges();
    const el = this.chatBox?.nativeElement;
    if (el) el.scrollTop = el.scrollHeight;
    return m;
  }

  private remove(m: ChatMsg) {
    this.messages = this.messages.filter((x) => x !== m);
  }

  private async api<T = any>(path: string, body: unknown = {}): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const key = localStorage.getItem('detectiveApiKey');
    if (key) headers['x-grok-api-key'] = key;
    const r = await fetch(`${API_BASE}/api/detective/${path}`, {
      method: 'POST', headers, body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((data as any).error || `Erreur serveur (${r.status})`);
    return data as T;
  }

  get meterColor() { return this.suspicion >= 50 ? '#ff5d73' : '#4ade80'; }

  async start() {
    this.messages = []; this.verdict = null; this.busy = true;
    try {
      const s = await this.api('start');
      this.sessionId = s.sessionId; this.maxTurns = s.maxTurns; this.turn = 0; this.suspicion = 50;
      this.started = true;
      this.add(s.intro, 'bot');
      this.add(s.question, 'bot');
      if (!s.llmConfigured) this.add('Mode hors-ligne : aucune clé API configurée, le détective utilise ses heuristiques maison.', 'sys');
      this.resetInput();
    } catch (e: any) {
      this.add(e.message + ' (le back-end tourne-t-il sur ' + API_BASE + ' ?)', 'sys');
    }
    this.busy = false; this.cdr.detectChanges();
  }

  private resetInput() { this.answer = ''; this.pasted = false; this.viaAi = false; this.shownAt = Date.now(); }

  onInput(ev: Event) { this.answer = (ev.target as HTMLTextAreaElement).value; }
  onPaste() { this.pasted = true; }
  onKeydown(ev: KeyboardEvent) {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); this.submit(); }
  }

  async submit() {
    const text = this.answer.trim();
    if (!text || this.busy || !this.sessionId) return;
    const payload = {
      sessionId: this.sessionId, answer: text,
      elapsedMs: Date.now() - this.shownAt, pasted: this.pasted, viaAiButton: this.viaAi,
    };
    this.add(text, 'me');
    this.answer = '';
    this.busy = true;
    const typing = this.add('L’inspecteur griffonne dans son carnet…', 'typing');
    try {
      const res = await this.api('answer', payload);
      this.remove(typing);
      this.add(res.reply, 'bot');
      this.turn = res.turn; this.maxTurns = res.maxTurns; this.suspicion = res.suspicion;
      if (res.done) { this.finish(res.verdict); return; }
      this.resetInput();
    } catch (e: any) {
      this.remove(typing); this.answer = text; this.add(e.message, 'sys');
    }
    this.busy = false; this.cdr.detectChanges();
  }

  async aiAnswer() {
    if (!this.sessionId) return;
    this.busy = true;
    const typing = this.add('Ton IA réfléchit…', 'sys');
    try {
      const r = await this.api('ai-answer', { sessionId: this.sessionId });
      this.answer = r.answer; this.viaAi = true; this.pasted = true;
    } catch (e: any) { this.add(e.message, 'sys'); }
    this.remove(typing); this.busy = false; this.cdr.detectChanges();
  }

  async quit() {
    if (!this.sessionId || !confirm('Quitter l’interrogatoire ? Je rendrai mon verdict avec ce que j’ai.')) return;
    this.busy = true;
    try { this.finish((await this.api('quit', { sessionId: this.sessionId })).verdict); }
    catch (e: any) { this.add(e.message, 'sys'); this.busy = false; }
  }

  private finish(v: Verdict) {
    this.verdict = v; this.suspicion = v.suspicion; this.busy = false; this.cdr.detectChanges();
  }

  setKey() {
    const k = prompt('Clé API (Groq gsk_... ou xAI xai-...). Vide = clé du .env serveur ou mode hors-ligne.', localStorage.getItem('detectiveApiKey') || '');
    if (k === null) return;
    const v = k.trim();
    v ? localStorage.setItem('detectiveApiKey', v) : localStorage.removeItem('detectiveApiKey');
    this.add(v ? 'Clé API enregistrée dans ce navigateur.' : 'Clé API supprimée.', 'sys');
  }

  replay() { this.started = false; this.verdict = null; this.messages = []; this.sessionId = null; }
}
