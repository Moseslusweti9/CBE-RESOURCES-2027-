# CBE RESOURCE

A mobile-first Kenyan Competency-Based Education platform for teachers, schools and learners.

## Current foundation
- React + TypeScript + Vite application
- Responsive home page and navigation
- Grade 1–12 resource library interface
- Assessment repository interface
- Teacher-tool forms for schemes, lesson plans and assignments
- Career guidance pathways and WhatsApp contact action
- Sign-in UI placeholder and restricted System Owner route placeholder

## Run locally
```bash
npm install
npm run dev
```

## Build
```bash
npm run build
```

## Important production work still required
This initial source foundation is not a production-ready authenticated service. Before public launch, connect server-side authentication and role-based authorization, secure file storage, a database, verified payment handling, an AI provider, and owner-only administration. Do not store secrets in frontend code. No M-Pesa API integration is included in this version.

## Deployment
Use Cloudflare Pages with build command `npm run build` and output directory `dist`.
