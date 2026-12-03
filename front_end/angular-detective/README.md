# Intégration Angular du détective

Composant **standalone** (Angular 14+), sans dépendance supplémentaire (utilise `fetch`).

1. Copier ces 3 fichiers dans `front_end/front_end/src/app/detective/`.
2. Dans `app.component.ts` : `imports: [DetectiveComponent]` (+ `import { DetectiveComponent } from './detective/detective.component';`)
   et dans `app.component.html` : remplacer le contenu par `<app-detective />`.
   (Ou l'ajouter comme route : `{ path: '', component: DetectiveComponent }`.)
3. Lancer le back (`cd back_end && npm start`, port 3000) puis le front (`ng serve`, port 4200).

L'URL du back se règle en haut de `detective.component.ts` (`API_BASE`).
