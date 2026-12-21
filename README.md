# Socratic Tutor

A browser-only app where an LLM, using your own API key, teaches a topic by asking
questions. Uses the [socratic-tutor](https://github.com/janestreet/agent_skills/tree/master/socratic-tutor)
skill (© Jane Street Group, LLC, MIT, see `skill/LICENSE.md`).

## Run

Open `index.html`, or run `python -m http.server 8000` and visit http://localhost:8000.

## Setup

In **Settings**, pick a provider, paste your key, and press **Test connection**.
Supported: Anthropic, Google Gemini, and OpenAI-compatible APIs (including Ollama at
`http://localhost:11434/v1`). Some OpenAI-compatible APIs block browser requests.

Your key and chats are stored only in this browser. There is no server.
