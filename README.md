# DeliWrapp-Co – Inspecteur Turing (défi « Une IA vous interroge »)

Un chatbot détective interroge le visiteur (5 à 8 réponses) pour savoir s'il est humain ou IA, puis rend un verdict argumenté.

## Lancer (front + back en une commande)

```bash
cd back_end
cp .env.example .env      # optionnel : ajouter GROK_API_KEY (xai-...) ou une clé Groq (gsk_...)
npm install
npm start
```

Ouvrir http://localhost:3000 (le back sert le front `front_end/index.html`).
Sans clé API, le détective fonctionne en mode hors-ligne (questions et répliques intégrées).
Une clé peut aussi être saisie dans la page via le bouton « 🔑 Clé API ».

## Tests

```bash
cd back_end && npm test
```
