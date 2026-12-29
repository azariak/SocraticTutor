# Socratic Tutor

TODO:
- Login (subscription, free tier, database, betterauth?)
- Add modalities (voice mode, voice input/output)
- Rewrite all AI generated text
- HTML in flashcards?
- Testing regiment
- Test import formatting instructions
- Lessons + Lesson store
- Configure prompt in API settings
- better default promts that are custome for modify with ai
- when nothing is do in decks, option to review anyway
- Better error handling
- Browser extension for creating decks from sites
- Create flashcards via chat by text

A browser-only app where an LLM teaches a topic by asking
questions. Uses the [socratic-tutor](https://github.com/janestreet/agent_skills/tree/master/socratic-tutor)
skill (© Jane Street Group, LLC, MIT, see `skill/LICENSE.md`) and spaced repetition from the [FSRS](https://github.com/open-spaced-repetition/ts-fsrs) algorithm (ts-fsrs, © 2026 Open Spaced Repetition, MIT, see `ts-fsrs/ts-fsrs-LICENSE.txt`).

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

### Custom domain (fluent.azariak.com)

azariak.com's DNS is on Vercel, and a Worker can only take a custom domain whose DNS is on Cloudflare.
So a Vercel project named `socratictutor` (code in `proxy/`) answers the subdomain and forwards requests
to the Worker: the app's files through a plain rewrite (`vercel.json`, runs no code, and the Worker's
ETags keep updates visible at once), and `/api/llm` through `middleware.js`, which signs the visitor's IP with a private key held only in Vercel
(env `PROXY_SIGNING_KEY`, a P-256 JWK); the Worker checks it against the public key in `worker.js` and
rate-limits by that IP. The Vercel project is not linked to Git, so after changing `proxy/`, redeploy it
(for example `vercel --prod` from `proxy/`). To change the key pair, update both places together.

## Features

- **Socratic tutoring:** the LLM teaches by asking questions, not lecturing.
- **Skill map:** the tutor tracks progress per subskill (levels 0 to 5); the completion percentage is read from its latest map.
- **Show map:** in a chat, opens the latest skill map with its percentage: in the top-right margin on desktop, as a dropdown on phones. Its refresh button asks the tutor for an updated map ("show progress").
- **Past topics:** saved chats you can reopen; the latest few show, with "Show all". Long lists scroll in their own box on wide screens.
- **Skill map icon:** each past topic shows its percentage beneath a map icon. Hovering it (desktop) or tapping it (phones) previews the map in a popup; on desktop a click opens the topic.
- **Search:** the magnifier on Home filters past topics and decks by name.
- **Delete topics and decks:** trash icon on each Home row, with a confirm popover; deleting a topic keeps its decks.
- **Undo deletions:** after deleting a topic, deck or message, a small notice in the bottom-left offers Undo for 10 seconds (× closes it early).
- **Pin:** the pin icon keeps a topic or deck at the top of Home, in the order pinned; the rest stay newest first.
- **Chat layout:** the input stays at the bottom, replies are followed smoothly while you are at the end, and long messages from you collapse with an arrow to expand them.
- **Flashcards from chats:** the LLM turns a conversation into a deck of cards.
- **Decks:** create from scratch, rename, add cards, delete cards. Cards are numbered and edited in place.
- **Deck settings:** each deck has its own FSRS settings (Deck settings button on its page). Changing the flashcard defaults in Settings affects only new decks; existing decks keep theirs.
- **Rich card text:** card sides show rendered Markdown and LaTeX until clicked. While editing, a "Rich text" checkbox in the box's corner switches between the raw text and a preview.
- **Modify with AI:** describe changes to a deck (e.g. "make card 3 simpler"; the AI sees the same card numbers), then review the proposed changes. Each has a checkbox, all ticked by default, with an "All changes" toggle; only ticked changes are applied. Edited and untouched cards keep their review history. The Ask AI button shows when it is waiting.
- **Study with FSRS:** shows due cards, rates Again/Hard/Good/Easy, previews each next interval. Space shows the answer; 1 to 4 rates it.
- **Review reminders:** on a deck page, the Reminders button sets a daily, weekly, monthly or custom browser notification ("Time to review: [deck]", with how many cards are due). Clicking it opens the deck's study page. The bell on a deck's Home row shows that it has a reminder. The first saved reminder asks for notification permission. Notifications appear only while Fluent is open in a tab, and a due reminder is skipped if the deck has nothing due.
- **Message votes:** thumbs up or down on the tutor's latest reply, which can be removed by clicking again.
- **Math:** LaTeX in chats, the card editor and study cards: `$...$`, `$$...$$`, `\(...\)`, `\[...\]` (KaTeX).
- **Drawing input:** the Draw button (home and chat) opens a resizable whiteboard (Excalidraw) with the pen selected; "Add to chat" places the drawing above the box, so you can add text, then send. The board keeps its drawing in this browser, and clicking outside it closes it.
- **Whiteboard theme:** the board opens in the site's light or dark mode until you switch it in the board's own menu, which it then remembers. Drawings added to chat match the board's mode.
- **Streaming replies:** the tutor's answer appears as it is generated, for all three providers.
- **Examples:** when there are no chats or decks, an example chat and its linked flashcard deck (binomial coefficients) are added. Chats with a linked deck show "Go to flashcards" instead of "Create flashcards". Delete them like any other item.
- **Providers:** Anthropic, Google Gemini, or any OpenAI-compatible API, with a connection test.
- **Light and dark themes:** follow the OS, with a manual toggle.
- **Privacy:** keys and chats stay in this browser's local storage; with your own key, messages go straight to your provider.
- **Analytics:** Google Tag Manager receives product events (chats started, messages sent, decks made, cards reviewed and more), never what you write. See [docs/ANALYTICS.md](docs/ANALYTICS.md).
- **Hosted model:** on Cloudflare, the site can provide a model with its owner's key; your own key is the fallback.
- **Feedback:** copy the feedback email from the About panel.
- **Open source and privacy:** the About panel links the GitHub repository and the [privacy policy](privacy.html), both shown on its bottom line.
- **404 page:** unknown addresses show a page that matches the app, with a link back to Home.
- **Export:** download a spreadsheet of conversations, decks, and info from Settings.
- **Import:** add chats and decks from a spreadsheet laid out like the export, in Settings. Nothing is deleted or changed; exact matches of what you already have are skipped. Cards keep their exported review state.
- **Delete messages:** a faint trash icon beside each of your messages removes it and the tutor's reply.
- **Guided tour and checklist:** the "?" beside Settings starts a tour of the Home page, built on driver.js (MIT). It also starts on your first visit. A "Get started" checklist in the bottom-right ticks off each step as you do it: connect a model, teach a topic, make a deck, review a card, and tune a deck's settings.
