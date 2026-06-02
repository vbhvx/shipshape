<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- senior-loop -->
# Shipshape
An AI application builder. Describe an app in plain English. Shipshape plans it, generates a multi-file Next.js codebase, validates and repairs it in a sandbox, and publishes an immutable, diffable version you can preview, modify by chat, roll back, or export.

## Stack
Next.js, React, Prisma, PostgreSQL (`pg`), Tailwind CSS, TypeScript, Zod, Vitest

## Run locally
```bash
npm install
cp -n .env.example .env.local   # then fill it in
npm run db:generate
npm run db:migrate
npm run dev
```

## Check your work
```bash
npm test
npm run typecheck
npm run lint
```
Check which database the tests use before running them, and never point them at data you want to keep.

## Layout
- `prisma/`
- `scripts/`
- `src/`: app, components, generated, hooks, lib, modules, server, types
- `tests/`: benchmark, helpers, integration, unit

## Rules
- Before writing code, explain your plan in plain English and wait for my OK.
- Make small changes: one slice a user can do end to end, readable in about two minutes.
- Never delete or rewrite files I did not mention.
- No new libraries, and no changes to stored data shapes, without asking.
- If the same bug survives two fixes, stop and tell me what you learned so I can restart clean.
- Money and quantities are stored as integer minor units (`amountCents`). Keep each column's type and never do this math in floating point.
- In your summary, point me to every changed line that touches money, deletes or reshapes data, controls access, or sends data outside the app.

## Done means
Tests and typecheck pass where the project has them, and I have opened the page and seen it work.
