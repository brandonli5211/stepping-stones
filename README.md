# Stepping Stones

Post-call coaching for contact-centre agents: after each call, Stepping Stones shows which required steps the agent completed, which they got wrong, the exact line in the call that proves it, and a score.

**TOo BAD** - UofT FTL × Genesys

## The problem

A call can be polite and still break the process. In the demo transfer, the caller asked to move $114 from checking to savings. The agent logged the opposite direction and read that back. A customer-satisfaction score would not catch it.

Contact centres only review about **1–2% of calls by hand** (ICMI, via [Foundever](https://foundever.com/blog/more-coverage-better-coaching-the-case-for-full-interaction-qa/)), so most mistakes are found too late. Customer ratings show how a call felt, not whether the agent followed the process, and the agent who never hears about the mistake will repeat it.

**Problem statement:** contact-centre agents need specific, timely feedback on whether they followed the required steps of a call, on every call, not only the few a person has time to review.

---

## System architecture

The app runs locally. Nothing in this repo is deployed to a shared host.

### Components

| Component | Technology | Where it runs |
| --- | --- | --- |
| Web app | React 18, TypeScript, Vite 5, Tailwind CSS 4, shadcn/ui | `frontend` container, http://localhost:5173 |
| API | Python 3.12, FastAPI, Uvicorn | `backend` container, http://localhost:8000 |
| Database | PostgreSQL 18, SQLAlchemy 2 (async, psycopg 3), Alembic | `db` container, localhost:5432 |
| Evaluator | `uv run analyze`, a separate command | On demand, against the same database |
| Evaluator model | OpenAI Decisions API | OpenAI, only when that command runs |

Opening a screen does not call a model. `POST /calls/{id}` is an unsaved preview that can talk to a local Ollama server. The screens do not use it, and it does not write a score.

### Data flow

```mermaid
flowchart LR
    B[Browser] -->|HTTP| W[Web app]
    W -->|GET /calls, /calls/id, /progress, /procedures| API[FastAPI]
    API -->|async SQLAlchemy| DB[(PostgreSQL 18)]
    L[load_calls and apply-demo-results] -->|insert calls and labelled steps| DB
    E[analyze CLI] -->|read call and procedure, write step results| DB
    E -->|POST /v1/decisions| O[OpenAI]
```

- `load_calls` reads HarperValleyBank JSON into PostgreSQL. Procedures (steps, points, checks) come from `docs/procedures/schema3/`. There are eight call types.
- `apply-demo-results` writes the hand-labelled step results for the 48 demo calls. The score is computed from those steps.
- `uv run analyze` asks OpenAI Decisions one question at a time. The rules in `domain/ordered_evaluation.py` turn each answer into a status (completed, wrong, missed, under review) and the score, then write that call in one transaction.
- The web app reads what was saved. It does not decide a status or a score, and it has no database connection.

## Setup and run

### Prerequisites

| Tool | Needed for | Required |
| --- | --- | --- |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine + Compose v2) | Running the stack | Yes |
| [uv](https://docs.astral.sh/uv/) 0.11.32 | Backend commands on the host | Only outside Docker |
| Node.js 20+ and npm | Frontend commands on the host | Only outside Docker |
| OpenAI API key | `uv run analyze` | Only to evaluate calls with the model |

### 1. Start the stack

```bash
git clone https://github.com/brandonli5211/stepping-stones.git
cd stepping-stones
docker compose up --build
```

The backend container applies the Alembic migrations (`uv run migrate`) and then starts the API (`uv run serve`). The frontend container runs `npm install` and then the Vite dev server.

| Service | Address |
| --- | --- |
| Web app | http://localhost:5173 |
| API (OpenAPI docs) | http://localhost:8000/docs |
| Health check | http://localhost:8000/api/health |
| PostgreSQL | `localhost:5432` |

```bash
docker compose up -d --build     # run in the background
docker compose logs -f backend   # follow API logs
docker compose down              # stop (data stays in the pg18 volume)
```

If port 8000 or 5432 is taken, copy `.env.example` to `.env` and set `BACKEND_PORT` or `POSTGRES_PORT`. See [docs/SETUP.md](docs/SETUP.md).

### 2. Load the demo data

A fresh database has no calls. From the repository root, while the stack is running:

```bash
docker compose run --rm -v ./sample:/sample backend uv run python -m app.load_calls /sample/demo_48 --demo-results
docker compose run --rm -v ./sample:/sample backend uv run apply-demo-results /sample/demo_48/results.csv --rules-dir /docs/procedures/schema3
```

The first command loads the 48 calls. The second replaces their steps with the labelled sheet and writes each call's date from that sheet (18 August to 9 October 2026). Calls already stored are skipped. Neither command calls the model.

Those sheet dates fall outside an eight-week window that ends on today's calendar. Start the API with the demo clock so My calls and Progress see them:

```bash
DEMO_TODAY=2026-10-09T23:59:59+00:00 docker compose up --build
```

Do not rely on `--spread-days` after `apply-demo-results`: the sheet dates are written back onto every call.

### 3. What to show

Open http://localhost:5173. The screens show the labelled results.

1. **My calls.** This week's completion, and a stone for each step on each call.
2. **The transfer.** Open the 7 October transfer, demo id HVB-DEMO-06. The caller asked for $114 from checking to savings. The agent logged and read back savings to checking. The labelled result is 45. The wrong step quotes the agent at about 0:33: "okay and that was from your savings to your checking account".
3. **Procedures.** The required steps for that task type.
4. **Progress.** Completion over the last eight weeks, and the steps missed most often.

### 4. Evaluate with the model (optional)

The demo above does not need an API key. To rescore one stored call, put `OPENAI_API_KEY` in the shell and pass the id from that call's URL. `--force` replaces the labelled result. One live run of HVB-DEMO-06 scored 55, not 45.

```bash
docker compose run --rm -e OPENAI_API_KEY backend uv run analyze --call-id ID --force
```

`analyze` takes one of `--call-id ID`, `--call-type TYPE`, or `--all`. `OPENAI_BASE_URL` overrides the API address. The JSON in `backend/tests/fixtures/openai_decisions/` is test data and is never loaded into PostgreSQL.

### Configuration

| Variable | Used by | Default | Effect |
| --- | --- | --- | --- |
| `BACKEND_PORT`, `POSTGRES_PORT` | Compose | `8000`, `5432` | Host ports |
| `DATABASE_URL` | Backend | Set by Compose | PostgreSQL connection |
| `DEMO_TODAY` | Backend | unset (system clock) | Fixed "today" for the demo. Use `2026-10-09T23:59:59+00:00` with the labelled sheet |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | `uv run analyze` | unset, `https://api.openai.com` | Evaluator model access. Screens never read the key |
| `OLLAMA_HOST`, `OLLAMA_MODEL` | `POST /calls/{id}` only | `http://host.docker.internal:11434`, `deepseek-r1:8b` | Unsaved preview. Not used by the screens |
| `VITE_API_URL` | Frontend | `http://localhost:8000` | API address |
| `VITE_SAMPLE_DATA` | Frontend | `false` | `true` serves example responses from `src/gateway.ts` and does not use the database |
| `VITE_AGENT_NAME`, `VITE_AGENT_ROLE` | Frontend | unset ("Agent") | Name and role in the menu |

### Running parts on the host (optional)

Backend, from `backend/`:

```bash
uv sync                  # install from uv.lock (uv sync --frozen fails if the lock is stale)
uv run migrate           # apply all Alembic migrations; safe to re-run
uv run serve             # API on http://localhost:8000
uv run test              # pytest
```

Set `DATABASE_URL` first, for example `postgresql+psycopg://stepping:stepping@localhost:5432/stepping_stones` with `docker compose up -d db`. On Windows, `uv run migrate` and `uv run serve` fail outside Docker: psycopg's async mode does not support Windows' default event loop. Use the Compose commands above instead.

Frontend, from `frontend/`:

```bash
npm install
npm run dev              # http://localhost:5173
npm test                 # Vitest
npm run lint             # tsc --noEmit
```

## Code architecture

The repository is split by deployable part (`backend/`, `frontend/`). Inside each part, code is organised by Clean Architecture layer. Dependencies point inward.

### Repository layout

```
backend/                 FastAPI service, Python 3.12, managed with uv
  app/
    domain/ application/ adapters/ infrastructure/   layers, see below
    main.py              FastAPI app; registers the routers
    models.py            SQLAlchemy table mappings (used by adapters/persistence)
    call_parse.py        parses one HarperValleyBank call
    load_calls.py        CLI: loads transcripts and metadata into PostgreSQL
  alembic/versions/      schema migrations (001_… to 004_…)
  tests/                 pytest suite, one test_<module>.py per module
  pyproject.toml, uv.lock
frontend/                React + TypeScript app, managed with npm
  src/
    callDetail/          call review screen (layered)
    progress/            progress screen (layered)
    procedures/          procedures screen (layered)
    CallsPage.tsx        My calls screen (not layered; loads through its api helper)
    App.tsx              shell: menu, routing between screens
    domain.ts            shared display types (statuses, screens, menu)
    application.ts       resolveShellView use case, ApiGateway port, ApiError
    gateway.ts           ApiGateway adapter (HTTP or sample data)
    components/          shared UI pieces; components/ui/ holds shadcn/ui primitives
docs/procedures/schema3/ one JSON procedure per call type, plus _common.json
sample/                  HarperValleyBank subsets: calls_sample_56/, demo_48/ (+ results.csv)
specs/                   Spec Kit features: spec.md, plan.md, tasks.md per feature
.specify/                Spec Kit configuration and the project constitution
docker-compose.yml       db, backend and frontend services
LICENSE, NOTICE          MIT for this repo's code; CC BY 4.0 for sample/
```

`models.py`, `call_parse.py`, and `load_calls.py` sit under `app/` instead of in a layer folder. `CallsPage.tsx` is the screen that does not use the folder pattern below.

### Clean Architecture (backend)

Inner layers do not import FastAPI, SQLAlchemy, Alembic, HTTP clients, or UI code.

```mermaid
flowchart RL
    I[infrastructure/<br/>composition, CLI commands, settings, clock] --> AD
    AD[adapters/<br/>http · persistence · llm · files · command] --> APP
    APP[application/<br/>use cases + ports.py] --> D[domain/<br/>entities and rules]
```

| Layer | Path | Contents |
| --- | --- | --- |
| Domain | `backend/app/domain/` | Entities and pure rules: `call_list`, `call_detail`, `progress`, `procedure_list`, `ordered_evaluation`, `call_analysis`, `demo_results`, `app_meta` |
| Application | `backend/app/application/` | One module per use case (`list_calls`, `get_call_detail`, `get_progress`, `list_procedures`, `evaluate_ordered_call`, `analyze_call`, `apply_demo_results`, `check_health`) and `ports.py` |
| Adapters | `backend/app/adapters/` | `http/` (FastAPI routers), `persistence/` (SQLAlchemy implementations of the ports), `llm/` (OpenAI Decisions, and the unused Ollama preview), `files/`, `command/` |
| Infrastructure | `backend/app/infrastructure/` and `main.py` | Composition root, environment settings, clock (`DEMO_TODAY`), `serve` / `migrate` / `test` / `analyze` commands |

A request such as `GET /calls` passes through: router (`adapters/http/calls.py`) → use case (`application/list_calls.py`) → port (`CallListReader`) → SQLAlchemy reader (`adapters/persistence/`) → PostgreSQL.

Use cases depend on those ports, not on a framework. That is dependency inversion. The routers, the database readers, and the model clients are adapters: each implements a port. Replacing the model means a new adapter for `StepDecisionModel`. The scoring rules stay where they are.

### Frontend screen structure

`callDetail/`, `progress/`, and `procedures/` each use the same files:

| File | Layer | Role |
| --- | --- | --- |
| `entities.ts` | Domain | Types the screen displays |
| `inputData.ts`, `inputBoundary.ts` | Application | What a controller may request |
| `interactor.ts` | Application | The use case |
| `outputData.ts`, `outputBoundary.ts` | Application | What the use case hands to a presenter |
| `dataAccess.ts` | Application | Port for loading data |
| `api.ts` | Adapter | Implements `dataAccess` over HTTP and maps the API's JSON |
| `controller.ts`, `presenter.ts`, `viewModel.ts` | Adapter | Turn user input into requests and results into display values |
| `compose.ts` | Composition | Wires the pieces together |
| `<Screen>Page.tsx`, `parts.tsx` | UI | React components; render the view model only |

Each of those folders has a layering test so inner files do not import outer ones. My calls is the exception: `CallsPage.tsx` calls its `api` helper and formats the list itself. It still only displays the score the API returned.

### Naming conventions

| Item | Convention | Example |
| --- | --- | --- |
| Python modules and tests | `snake_case`; tests as `tests/test_<module>.py` | `application/list_calls.py`, `tests/test_list_calls.py` |
| TypeScript modules | `camelCase` | `viewModel.ts`, `gateway.ts` |
| React components | `PascalCase` | `CallDetailPage.tsx` |
| Frontend tests | Next to the file they test, `<file>.test.ts(x)` | `interactor.test.ts` |
| Alembic migrations | `NNN_description.py` | `002_create_call_tables.py` |
| Procedures | One file per call type, `snake_case` | `transfer_money.json` |
| Spec Kit features | `specs/NNN-short-name/` | `specs/009-step-panel/` |
| Git branches | `type/issue-number-short-name`; types `feat`, `fix`, `docs`, `chore` | `docs/41-readme` |

## User guide

**Persona: a contact-centre agent, after a shift.** They want to know which required step went wrong and what to do on the next call.

1. **My calls.** This week's completion rate, and every recent call with a stone per step (completed, missed, wrong, under review). Filter by call type or **Has missed steps**, then open a call.
2. **Call review.** The score and its band (On track 85–100, Getting there 60–84, Focus here under 60), each required step with the points it cost, and the transcript turn that proves it. Select a step for the coaching line under **This step**.
3. **Progress.** Completion for each of the last 8 weeks, by call type, and the steps skipped most often.
4. **Procedures.** The required steps for a call type, to read before the next call.

## Team

| Name | Built | GitHub |
| --- | --- | --- |
| Brandon Li | Backend foundation (uv, Alembic, PostgreSQL 18), Clean Architecture setup, Spec Kit constitution, call detail step panel | [@brandonli5211](https://github.com/brandonli5211) |
| Diego Figarella | OpenAI evaluator and template scoring, Procedures page, My calls UI | [@DiegoFigarella](https://github.com/DiegoFigarella) |
| Ozan Timur | Dataset and demo data, call list, progress API and screen, licensing | [@ozantimur](https://github.com/ozantimur) |
| Anton Olenin | Call detail API and page (`GET /calls/{id}`, transcript, score panel, flags) | [@thlasagna](https://github.com/thlasagna) |
| Tugra Canbaz | App shell, navigation, shared UI components, and this README | [@TroubleVaser](https://github.com/TroubleVaser) |

## Links

- Team repo: https://github.com/brandonli5211/stepping-stones
- Figma: [Stepping Stones — UI Mockup](https://www.figma.com/design/tgQYPY631Tg5njDsoBYGNJ/Stepping-Stones-%E2%80%94-UI-Mockup?node-id=12-99)
- Dataset: https://github.com/cricketclub/gridspace-stanford-harper-valley
- License: [LICENSE](LICENSE) (MIT for this repo's code), [NOTICE](NOTICE)

## Dataset

The calls are role-play, not real customers. HarperValleyBank has eight task types. The files under `sample/` are a subset, released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This repo's own code is MIT. See [NOTICE](NOTICE).

> Mike Wu, Jonathan Nafziger, Anthony Scodary, and Andrew Maas. 2020. *HarperValleyBank: A Domain-Specific Spoken Dialog Corpus.* arXiv:2010.13929. https://arxiv.org/abs/2010.13929
