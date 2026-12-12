# BenchStock

Self-hosted electronics parts inventory and project planner with BOM matching and inventory reservations.

## Overview

BenchStock is a workshop inventory tool built for electronics makers and small labs. It solves the critical limitation of inventory spreadsheets: **reservations**. Multiple projects can require the same parts, but they cannot both claim the last remaining stock.

### Key Features
- **Physical Bin Storage**: Track parts by location code (e.g. `CAB-A/DRAWER-03`) with on-hand and reserved balances.
- **BOM Import**: Two-step CSV import (preview then commit) with automatic SKU and unambiguous MPN matching.
- **Project Reservations**: Allocate stock to project BOM lines; prevent double-allocation with row-level locks and transactional safety.
- **Receive / Transfer / Correct / Consume**: Complete inventory lifecycle with an immutable, append-only audit trail (`stock_events`).
- **Shortage Forecasting**: Group multi-line demand to accurately calculate project-level shortages without double-counting available stock.

## Stack
- **Frontend**: React 19, Vite, TypeScript, React Router, TanStack Query
- **Backend**: Node.js, Fastify, TypeScript, Zod
- **Database**: PostgreSQL with Drizzle ORM
- **Containerization**: Docker Compose with persistent database volumes

## Quick Start (Docker Compose)

1. Copy environment configuration:
   ```bash
   cp .env.example .env
   ```

2. Start the application:
   ```bash
   docker compose up --build
   ```

3. Open your browser:
   - **Application**: [http://localhost:3000](http://localhost:3000)
   - **Owner Login**: `owner@workshop.local` / `benchstock_secure_owner_password`

## Development

```bash
npm install
npm run dev
```
