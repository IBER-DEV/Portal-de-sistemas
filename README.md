# Portal de Sistemas — Tecnoglass

Herramienta interna de captura rápida de requerimientos: frontend en React + Vite
y backend en Django REST Framework.

## Correr localmente

**Prerrequisitos:** Node.js, Python 3.

### Backend (Django)

```bash
cd backend
python -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python manage.py migrate
python manage.py runserver
```

El backend queda en `http://localhost:8000`.

### Frontend (Vite)

```bash
npm install
npm run dev
```

El frontend queda en `http://localhost:3000` y hace proxy de `/api` y `/media`
hacia el backend Django (ver [vite.config.ts](vite.config.ts)).
