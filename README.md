# Stepping Stones

Post-call coaching for contact-centre agents: after each call, Stepping Stones shows which required steps the agent completed, which they got wrong, the exact line in the call that proves it, and a score.

**TOo BAD** - UofT FTL × Genesys

## The problem

A call can be polite, quick, and rated 10 out of 10, and still go wrong. In one HarperValleyBank call, the caller asked to pay **$122**; the agent logged **$422** and never read it back. 

Contact centres only review about **1–2% of calls by hand** (ICMI, via [Foundever](https://foundever.com/blog/more-coverage-better-coaching-the-case-for-full-interaction-qa/)), so most mistakes are found too late. Customer ratings show how a call felt, not whether the agent followed the process, and the agent who never hears about the mistake will repeat the mistake.

**Problem statement:** contact-centre agents need specific, timely, trustworthy feedback on whether they followed required steps of a call, not just the few a person has time to review but on every call.

---

## System architecture

### Components

| Component | Technology | Runs in | Address |
| --- | --- | --- | --- |
| Web app | React 18, TypeScript, Vite 5, Tailwind CSS 4, shadcn/ui | `frontend` container (Vite dev server) | http://localhost:5173 |
| API | Python 3.12, FastAPI, Uvicorn | `backend` container | http://localhost:8000 (OpenAPI at `/docs`) |
| Database | PostgreSQL 18, SQLAlchemy 2 (async, psycopg 3), Alembic | `db` container | `localhost:5432` |
| Evaluator | Python CLI (`uv run analyze`) | Run on demand, not part of the API process | n/a |
| External model (evaluator) | OpenAI Decisions API (`POST /v1/decisions`) | OpenAI | Requires API key |
| External model (`POST /calls/{id}`) | Ollama | Host machine | `OLLAMA_HOST`, default `http://host.docker.internal:11434` |

All services are started by `docker-compose.yml`. The backend container runs `uv run migrate` (Alembic) and then `uv run serve`. The stack runs locally.

### Data flow

```mermaid
flowchart LR
    B[Browser] -->|HTTP| W[Web app]
    W -->|GET /calls, /calls/id, /progress, /procedures| API[FastAPI]
    API -->|async SQLAlchemy| DB[(PostgreSQL 18)]
    L[load_calls<br/>apply-demo-results] -->|insert calls, steps| DB
    E[analyze CLI] -->|read call + procedure,<br/>write step results| DB
    E -->|POST /v1/decisions| O[OpenAI]
    API -->|POST /calls/id| OL[Ollama]
```

- Transcripts and metadata are loaded into PostgreSQL by `load_calls` from HarperValleyBank JSON files. Procedures (steps, points, checks) are read from `docs/procedures/schema3/`.
- `uv run analyze` evaluates stored calls one step at a time. The model returns a choice and a confidence for each question. The domain rules in `domain/ordered_evaluation.py` derive each step's status (completed, wrong, missed, under review) and the score. Each call's results are written in one transaction.
- The web app reads saved results. It does not compute statuses or scores and has no database access.

### Clean Architecture (backend)

Dependencies point inward. Inner layers do not import FastAPI, SQLAlchemy, Alembic, HTTP clients or UI code.

```mermaid
flowchart RL
    I[infrastructure/<br/>composition, CLI commands, settings, clock] --> AD
    AD[adapters/<br/>http · persistence · llm · files · command] --> APP
    APP[application/<br/>use cases + ports.py] --> D[domain/<br/>entities and rules]
```

| Layer | Path | Contents |
| --- | --- | --- |
| Domain | `backend/app/domain/` | Entities and pure rules: `call_list`, `call_detail`, `progress`, `procedure_list`, `ordered_evaluation`, `call_analysis`, `demo_results`, `app_meta` |
| Application | `backend/app/application/` | One module per use case (`list_calls`, `get_call_detail`, `get_progress`, `list_procedures`, `evaluate_ordered_call`, `analyze_call`, `apply_demo_results`, `check_health`) and `ports.py` (protocols such as `CallListReader`, `OrderedCallStore`, `StepDecisionModel`, `Clock`) |
| Adapters | `backend/app/adapters/` | `http/` (FastAPI routers), `persistence/` (SQLAlchemy implementations of the ports), `llm/` (OpenAI Decisions, Ollama), `files/` (procedure and results files), `command/` (CLI presenters) |
| Infrastructure | `backend/app/infrastructure/` and `main.py` | Composition root, environment settings, clock (`DEMO_TODAY`), `serve` / `migrate` / `test` / `analyze` commands |

A request such as `GET /calls` passes through: router (`adapters/http/calls.py`) → use case (`application/list_calls.py`) → port (`CallListReader`) → SQLAlchemy reader (`adapters/persistence/`) → PostgreSQL.

The frontend follows the same split per screen (`callDetail/`, `progress/`, `procedures/`): `entities` → `interactor` (use case) → `dataAccess` / `api` (adapter) → `presenter` and `viewModel` → React page.

### Package management

- Python dependencies: uv, locked in `backend/uv.lock`.
- JavaScript dependencies: npm, locked in `frontend/package-lock.json`.

## Setup and run

### Prerequisites

| Tool | Needed for | Install |
| --- | --- | --- |
| [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine + Compose v2) | Running the full stack | Required |
| [uv](https://docs.astral.sh/uv/) 0.11.32 | Backend install, migrate, and tests on the host | Optional if you only use Compose |
| Node.js 20+ / npm | Frontend install outside Compose | Optional if you only use Compose |

### Run the stack (recommended)

```bash
git clone https://github.com/brandonli5211/stepping-stones.git
cd stepping-stones
docker compose up --build
```

The first build takes a few minutes. Compose brings up PostgreSQL 18, starts the API with `uv run serve`, and starts the React app with npm.

| Service | URL |
| --- | --- |
| App | http://localhost:5173 |
| API docs | http://localhost:8000/docs |
| Postgres | `localhost:5432` |

Open the app. You should see **Stepping Stones** and **Backend health: ok (database: connected)**.

Handy Compose commands:

```bash
docker compose up -d --build     # background
docker compose logs -f backend   # follow API logs
docker compose down              # stop
```

If port 8000 or 5432 is already taken, copy `.env.example` to `.env` and set `BACKEND_PORT` or `POSTGRES_PORT`. Details are in [docs/SETUP.md](docs/SETUP.md).

### Backend on the host (optional)

Use this when you want to install, migrate, or test the API without going through the frontend container. From `backend/`:

```bash
uv sync                  # install from backend/uv.lock
uv run migrate           # apply starting schema (creates app_meta)
uv run serve             # API on http://localhost:8000
uv run test              # backend tests
uv run analyze --call-id 123  # score one completed call with OpenAI Decisions
```

`uv sync` installs the locked set in `backend/uv.lock`. `uv sync --frozen` exits non-zero when that lock is missing or no longer matches `backend/pyproject.toml`.

Point `DATABASE_URL` at PostgreSQL 18 before `uv run migrate`. The first migrate creates `app_meta`; a second run exits 0 and does not change the schema. Migrate does not drop data and does not start the API.

`uv run analyze` is an explicit post-call command: it never runs while the UI
loads a page. It needs `OPENAI_API_KEY`, then accepts exactly one selector:
`--call-id ID`, `--call-type TYPE`, or `--all`. It writes step results and call
totals atomically per call. The checked-in JSON under
`backend/tests/fixtures/openai_decisions/` is test/debug data only; it is never
loaded into PostgreSQL.

A quick path that starts only the database in Docker, then migrates from the host:

```bash
docker compose up -d db
cd backend
export DATABASE_URL=postgresql+psycopg://stepping:stepping@localhost:5432/stepping_stones
uv sync
uv run migrate
uv run serve
```

### Frontend on the host (optional)

```bash
cd frontend
npm install
npm run dev
```

Set `VITE_API_URL` to the API base URL if it is not `http://localhost:8000`. The frontend stays on npm; there is no uv command for `frontend/`.

Other frontend settings (in `.env` for Compose, or in your shell):

| Setting | What it does |
| --- | --- |
| `VITE_SAMPLE_DATA=true` | Screens that load through `src/gateway.ts` get example answers instead of calling the API. Use it to build a screen before its endpoint exists. |
| `VITE_AGENT_NAME`, `VITE_AGENT_ROLE` | Name and role at the bottom of the left menu. The name shows "Agent" when unset. |

Frontend checks: `npm test` runs the unit tests and `npm run lint` type-checks the code.

## Code architecture

The repository is split by deployable part (backend, frontend), and each part is organised by Clean Architecture layers.

### Repository layout

```
backend/                 FastAPI service, Python 3.12, managed with uv
  app/
    domain/              entities and pure rules
    application/         use cases + ports.py
    adapters/            http/ · persistence/ · llm/ · files/ · command/
    infrastructure/      composition, settings, clock, CLI commands
    main.py              FastAPI app; registers the routers
    models.py            SQLAlchemy table mappings (used by adapters/persistence)
    call_parse.py        parses one HarperValleyBank call
    load_calls.py        CLI: loads transcripts and metadata into PostgreSQL
  alembic/versions/      schema migrations (001_… to 004_…)
  tests/                 pytest suite, one test_<module>.py per module
  pyproject.toml, uv.lock
frontend/                React + TypeScript app, managed with npm
  src/
    callDetail/          call detail screen (layered, see below)
    progress/            progress screen (layered)
    procedures/          procedures screen (layered)
    CallsPage.tsx        My calls screen
    App.tsx              shell: menu, routing between screens
    domain.ts            shared types and constants (statuses, screens, menu)
    application.ts       resolveShellView use case, ApiGateway port, ApiError
    gateway.ts           ApiGateway adapter (HTTP or sample data)
    components/          shared UI pieces; components/ui/ holds shadcn/ui primitives
docs/procedures/schema3/ one JSON procedure per call type, plus _common.json
sample/                  HarperValleyBank subsets: calls_sample_56/, demo_48/ (+ results.csv)
specs/                   Spec Kit features: spec.md, plan.md, tasks.md per feature
.specify/                Spec Kit configuration and the project constitution
docker-compose.yml       db, backend and frontend services
```

`models.py`, `call_parse.py` and `load_calls.py` are outdated from the layered layout and sit directly under `app/`.

### Frontend screen structure

Each screen folder (`callDetail/`, `progress/`, `procedures/`) uses the same files:

| File | Layer | Role |
| --- | --- | --- |
| `entities.ts` | Domain | Types and rules for the screen |
| `inputData.ts`, `inputBoundary.ts` | Application | What a controller may request |
| `interactor.ts` | Application | The use case |
| `outputData.ts`, `outputBoundary.ts` | Application | What the use case hands to a presenter |
| `dataAccess.ts` | Application | Port for loading data |
| `api.ts` | Adapter | Implements `dataAccess` over HTTP and maps the API's JSON |
| `controller.ts`, `presenter.ts`, `viewModel.ts` | Adapter | Turn user input into requests and results into display values |
| `compose.ts` | Composition | Wires the pieces together |
| `<Screen>Page.tsx`, `parts.tsx` | UI | React components; render the view model only |

`callDetail/layering.test.ts` checks that inner files do not import outer ones.

### Naming conventions

| Item | Convention | Example |
| --- | --- | --- |
| Python modules and tests | `snake_case`; tests as `tests/test_<module>.py` | `application/list_calls.py`, `tests/test_list_calls.py` |
| TypeScript modules | `camelCase` | `viewModel.ts`, `gateway.ts` |
| React components | `PascalCase` | `CallDetailPage.tsx` |
| Frontend tests | Next to the file they test, `<file>.test.ts(x)` | `interactor.test.ts` |
| Alembic migrations | `NNN_description.py` | `002_create_call_tables.py` |
| Procedures | One file per call type, `snake_case` | `transfer_money.json` |
| Spec Kit features | `specs/NNN-short-name/` | `specs/002-app-shell/` |
| Git branches | `type/issue-number-short-name`; types `feat`, `fix`, `docs`, `chore` | `docs/67-redo-readme` |

### Tests

- Backend: `uv run test` (pytest, `backend/tests/`).
- Frontend: `npm test` (Vitest + Testing Library) and `npm run lint` (`tsc --noEmit`).

## How to fill in your section

Four sections below are blank on purpose. Each one has a suggested owner. Claim yours, edit only that section, and open a pull request.

1. On GitHub, open `README.md`, click the pencil, and choose **Create a new branch**.
2. Name the branch `docs/readme-<section>` (for example `docs/readme-features`).
3. Replace the suggestion under your section with a few short sentences. Put your name on the owner line.
4. Open a pull request titled `README: <section>` and ask one teammate to review it.

---

## What it is

**Suggested owner:** Anton 

Stepping Stones is a post-call coaching tool for contact-centre agents. Feedback today usually comes late, is vague, and is based on only a small sample of calls, so agents rarely learn exactly what to change. A polite call, even one the customer rates 10/10, can still skip required steps, so customer scores alone don’t show whether an agent followed the process. Stepping Stones checks each call’s transcript against a template for its task type and shows which required steps the agent completed, which they missed, and an overall score. It helps new hires learn the process, current agents see their progress over time, and coaches focus on specific gaps. It runs after the transcript exists and before the agent’s next shift, not live during the call.

## Features

**Owner:** Diego

**First version**

- **Templates:** an ordered list of required steps for 1–3 HarperValleyBank task types, starting with Transfer money and Replace card.
- **Post-call review:** for one call, which required steps the agent completed, which they missed, a flag for each missed step, and a score.
- **Procedures:** the steps each task type expects, so agents can check them before their next call.
- **Progress:** an agent's step-completion rate week over week, and the steps they skip most.
- **Calls:** loaded from the HarperValleyBank transcripts.

**Later**

- A peer example for a missed step, taken from another call where the step was done.
- Weighted steps, so missing a key step costs more than missing a courtesy step.
- Branching calls, where the required steps depend on what the caller asks for.
- Better detection of whether a step was done.

**Worked score.** The score is the number of required steps completed divided by the number of required steps. In the replace-card example, the agent greets the caller, collects the card type and closes the call, but never says the new card was ordered. That is 3 of 4 steps, so the score is 75%, in the Getting there band (60–84).

## Dataset

**Owner:** Ozan

The calls come from [HarperValleyBank](https://github.com/cricketclub/gridspace-stanford-harper-valley). It has 1,446 phone calls (about 23 hours) to a made-up bank. **The calls are role-play:** each caller is given a task, such as moving money or replacing a card, and acts it out with an agent. They are not real customers. There are eight task types: check balance, transfer money, replace card, order checks, pay bill, reset password, schedule appointment, and get branch hours.

**What HarperValleyBank gives us,** in two JSON files per call:

- `transcript/<id>.json`: every turn, with who spoke (agent or caller), the human-corrected text and the speech-recognition text, and when each turn starts.
- `metadata/<id>.json`: the agent's name and id, the call times, the task the caller was given (`tasks`, what the caller asked for), and what the agent logged in the bank's form (`agent.responses`).

It does not say which required steps the agent did, missed, or got wrong, and it has no scores.

**What we add:**

- A template for each task type ([docs/procedures/schema3](docs/procedures/schema3)): the required steps, their points, and how each one is checked.
- Hand-labelled step results for 48 demo calls in [sample/demo_48/results.csv](sample/demo_48/results.csv), next to the matching HarperValleyBank files. Each row gives one call's type, a demo date and time, and the steps that were missed or done wrong. Every other step counts as completed. These are made-up results so the screens have data in Sprint 1. The model analyser replaces them later. The app works out scores and percentages from these step results. None are typed in.
- Demo dates: the dataset's calls are from 2020, so the demo calls get dates in the eight weeks before the demo.

Load the demo data with `uv run python -m app.load_calls ../sample/demo_48 --demo-results`, then `uv run apply-demo-results ../sample/demo_48/results.csv` (see [Backend on the host](#backend-on-the-host-optional)).

**Citation and license.** HarperValleyBank is released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The transcript and metadata files under `sample/` are a subset of it.

> Mike Wu, Jonathan Nafziger, Anthony Scodary, and Andrew Maas. 2020. *HarperValleyBank: A Domain-Specific Spoken Dialog Corpus.* arXiv:2010.13929. https://arxiv.org/abs/2010.13929

## How we work

**Owner:** Ozan

- **Branches:** `type/issue-number-short-name`, for example `feat/22-app-shell` or `docs/readme-dataset`. Types: `feat`, `fix`, `docs`, `chore`.
- **Pull requests:** one issue per PR. Put `Closes #<issue number>` in the description so the issue closes when the PR merges. For a page, add a screenshot next to its Figma frame.
- **Reviews:** at least one teammate approves every PR before it merges. Nobody merges their own PR without a review.
- **Board:** a ticket moves Backlog → Ready → In progress → In review → Done. Move it to In progress when you start, In review when the PR is open, and Done when it merges.
- **Questions:** ask in the team group chat. If it's about a specific ticket, comment on the issue so the answer stays with the work.

---

## Contributors

Add your focus on the same pull request as your section.

| Name | Focus | GitHub |
| --- | --- | --- |
| Brandon | TBA| [@brandonli5211](https://github.com/brandonli5211) |
| Diego | Frontend: Procedures | [@DiegoFigarella](https://github.com/DiegoFigarella) |
| Ozan | TBA | [@ozantimur](https://github.com/ozantimur) |
| Anton | TBA | [@thlasagna](https://github.com/thlasagna) |
| Tugra | TBA | [@TroubleVaser](https://github.com/TroubleVaser) |

## Links

- Team repo: https://github.com/brandonli5211/stepping-stones
- Figma: [Stepping Stones — UI Mockup](https://www.figma.com/design/tgQYPY631Tg5njDsoBYGNJ/Stepping-Stones-%E2%80%94-UI-Mockup?node-id=12-99)
- Dataset: https://github.com/cricketclub/gridspace-stanford-harper-valley
