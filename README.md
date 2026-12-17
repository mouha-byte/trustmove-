# trustmove-

- `backend` : API (NestJS, Supabase)
- `front-admin` : interface web et admin (React, Vite)
- `front-mobile` : application mobile (Expo / React Native)

## Lancer en local

Copier `.env.example` vers `.env` dans `backend` et `front-admin`, puis
renseigner les valeurs. Les fichiers `.env` ne doivent jamais être envoyés sur GitHub.

```bash
cd backend && npm install && npm run start:dev      # port 3000
cd front-admin && npm install && npm run dev        # port 5173
cd front-mobile && npm install && npx expo start
```
