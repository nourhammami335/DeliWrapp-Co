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

## Déploiement gratuit (Render)

1. Render > New > Web Service > dépôt `DeliWrapp-Co`, branche `main`, plan Free.
2. Build Command : `npm run build` — Start Command : `npm start`.
3. Variable d'environnement `GROK_API_KEY` (clé xAI `xai-...` ou Groq `gsk_...`).
4. Le back sert aussi le front Angular compilé : une seule URL.

Le plan gratuit s'endort après inactivité (premier chargement lent).
