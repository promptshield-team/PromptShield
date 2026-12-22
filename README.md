# PromptShield

Pronounced **PROMPT-sheeld** (/ˈprɒmpt ʃiːld/).

PromptShield is a desktop AI assistant that searches your local files and answers your questions in two modes. In **strict mode** a local model answers and nothing leaves your computer. In **sanitized mode** a cloud model answers harder questions, but only after a privacy gateway has detected and masked sensitive data such as API keys, passwords, emails and client names. Every outgoing prompt is recorded in an audit log.

CS491/492 Senior Design Project, Department of Computer Engineering, Bilkent University.

**Project website:** [https://promptshield-team.github.io/PromptShield/]

## Team

| Name | Student ID |
|---|---|
| Leyla Abbasova | 22301172 |
| Zaeem Masood Sheikh | 22201178 |
| Farrukh Mammadov | 22301186 |
| Shahin Ibrahimli | 22301574 |

**Supervisor:** Cevdet Aykanat
**Innovation expert:** Alper Sarikan
**Course instructors:** Mert Bıçakcı, Hüseyin Acacak

## Reports

- [Meeting minutes 1: idea proposal (8 October 2026)](reports/TBD_MeetingMinutesReport_01_08102026_v1.pdf)

## Run the app

Needs an Apple silicon Mac and Node 22.12 or newer (`nvm use` reads `.nvmrc`).

```sh
npm install
sh scripts/get-models.sh   # optional, about 1.2 GB: search and detection models
npm start                  # build and open the app
```

| Command | What it does |
|---|---|
| `npm run dev` | App with live reload |
| `npm test` | Unit tests |
| `npm run lint`, `npm run typecheck`, `npm run format` | Code checks and formatting |
| `npm run build` | Production build |
| `npm run eval` | Evaluation on the synthetic benchmark |

Without the models, the app uses simple stand-ins and labels them. For the real privacy preview,
install [Ollama](https://ollama.com), start it with `OLLAMA_NO_CLOUD=1 ollama serve`, and run
`ollama pull gemma4:e2b` (8 GB of memory) or `ollama pull gemma4:e4b` (16 GB).
