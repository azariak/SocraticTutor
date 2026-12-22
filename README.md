# Socratic Tutor

TODO:
- Flashcard settings for indiviudal decks too, communicate this clearly
- Login (subscription, free tier, database)
- Test modify with AI, spaced reptition etc...
- Undo deck and past topic deletions
- Use Jev to verify stuff?
- Live deployment + free tier
- More flaschard settings
- Improve map, modify change and save states
- Reminders to study decks
- Append self-aware system prompt
- Add modalities (voice mode, voice input/output)
- Lessons + Lesson store
- Configure LLM in API settings
- Import in settings, better export
- MD and LateX and maybe HTML in flashcards
- Move conversation responses to top?
- Fix Latex rendering in flashcard editor
- Rewrite all AI generated text
- Only one line/cuttoff for long deck / topic names / learn how it assigns these and improve
- Mark GA4 key events (once they appear, up to 24h after first use): analytics.google.com > Admin > Data display > Events > Recent events > click the star next to `chat_start`, `deck_create` and `card_review`
- Privacy policy
- Scale to higher number of chats/flashcards
- Add how to use guide
- When using AI to modify a card deck, have chckmarks next to each edit they can uncheck, default to all checked also have one on top to select/deselect all. Also ensure in genral flashcards are numberred in deck page and the ai can see thatso they can be reffered to in the modyf ai text
- Option to delete chat messages
- Smaller text on mobile

A browser-only app where an LLM teaches a topic by asking
questions. Uses the [socratic-tutor](https://github.com/janestreet/agent_skills/tree/master/socratic-tutor)
skill (© Jane Street Group, LLC, MIT, see `skill/LICENSE.md`).

## Run

Open `index.html`, or run `python -m http.server 8000` and visit http://localhost:8000.

## Setup

In **Settings**, pick a provider, paste your key, and press **Test connection**.
Supported: Anthropic, Google Gemini, and OpenAI-compatible APIs (including Ollama at
`http://localhost:11434/v1`). Some OpenAI-compatible APIs block browser requests.

Your key and chats are stored only in this browser. On the hosted site (below), you can skip the key:
the site's own model is used, and your key only if that fails.

## Deploy on Cloudflare

The repo deploys as a Cloudflare Worker (`wrangler.jsonc`, `worker.js`): it serves the app and, at
`/api/llm`, calls a model with your key so visitors need none. In the Worker's **Settings > Variables
and Secrets**, add `LLM_PROVIDER` (`anthropic`, `google` or `openai`), `LLM_MODEL`, and `LLM_API_KEY`
as a **Secret** (optional: `LLM_BASE_URL`). Requests are limited to about 20 per visitor per minute;
set a spending limit with your provider too. Messages to the site's model pass through the Worker.

## Features

- **Socratic tutoring:** the LLM teaches by asking questions, not lecturing.
- **Skill map:** tracks progress per subskill, shown in each chat.
- **Past topics:** saved chats you can reopen; the latest few show, with "Show all".
- **Skill map icon:** opens a topic's map; its percentage shows beneath the icon.
- **Save and resume state:** copy a saved state to resume a topic in a new chat.
- **Delete topics and decks:** trash icon on each Home row, with a confirm popover; deleting a topic keeps its decks.
- **Pin:** the pin icon keeps a topic or deck at the top of Home, in the order pinned; the rest stay newest first.
- **Flashcards from chats:** the LLM turns a conversation into a deck of cards.
- **Decks:** create from scratch, rename, add cards, edit card text in place, delete cards.
- **Modify with AI:** describe changes to a deck, preview them, then apply. Edited and untouched cards keep their review history.
- **Study with FSRS:** shows due cards, rates Again/Hard/Good/Easy, previews each next interval. Space shows the answer; 1 to 4 rates it.
- **Math:** LaTeX in chats and study cards: `$...$`, `$$...$$`, `\(...\)`, `\[...\]` (KaTeX).
- **Drawing input:** the Draw button (home and chat) opens a resizable whiteboard (Excalidraw); "Add to chat" places the drawing above the box, so you can add text, then send. The board keeps its drawing in this browser, and clicking outside it closes it.
- **Streaming replies:** the tutor's answer appears as it is generated, for all three providers.
- **Examples:** when there are no chats or decks, an example chat and flashcard deck are added. Delete them like any other item.
- **Providers:** Anthropic, Google Gemini, or any OpenAI-compatible API, with a connection test.
- **Light and dark themes:** follow the OS, with a manual toggle.
- **Privacy:** keys and chats stay in this browser's local storage; with your own key, messages go straight to your provider.
- **Analytics:** Google Tag Manager receives product events (chats started, messages sent, decks made, cards reviewed and more), never what you write. See [docs/ANALYTICS.md](docs/ANALYTICS.md).
- **Hosted model:** on Cloudflare, the site can provide a model with its owner's key; your own key is the fallback.
- **Feedback:** copy the feedback email from the About panel.
- **Export:** download a spreadsheet of conversations, decks, and info from Settings.
