# trustmove-

- `trustmove-1-mobile/trustmove` : application mobile (Expo / React Native)
- `trustmove-1-mobile/backend` : copie du backend livrée avec le mobile
- `trustmove-full-web-v1/backend` : backend (NestJS, Supabase)
- `trustmove-full-web-v1/frontend-web` : interface web et admin (React, Vite)

## Lancer en local

Copier `.env.example` vers `.env` dans `trustmove-full-web-v1/backend` et
`trustmove-full-web-v1/frontend-web`, puis renseigner les valeurs.
Les fichiers `.env` ne doivent jamais être envoyés sur GitHub.

```bash
cd trustmove-full-web-v1/backend && npm install && npm run start:dev    # port 3000
cd trustmove-full-web-v1/frontend-web && npm install && npm run dev     # port 5173
cd trustmove-1-mobile/trustmove && npm install && npx expo start
```
