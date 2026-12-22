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
- Fix and make deletions consistent throughout the site
- Append self-aware system prompt
- Add modalities (voice mode, voice input/output)
- Lessons + Lesson store
- Modify LLM in API settings
- Search
- Import in settings, better export
- MD and LateX and maybe HTML in flashcards
- Move conversation responses to top?
- Fix Latex rendering in flashcard editor
- Imrpove autoscroll

A browser-only app where an LLM teaches a topic by asking
questions. Uses the [socratic-tutor](https://github.com/janestreet/agent_skills/tree/master/socratic-tutor)
skill (© Jane Street Group, LLC, MIT, see `skill/LICENSE.md`).

## Run

Open `index.html`, or run `python -m http.server 8000` and visit http://localhost:8000.

## Setup

In **Settings**, pick a provider, paste your key, and press **Test connection**.
Supported: Anthropic, Google Gemini, and OpenAI-compatible APIs (including Ollama at
`http://localhost:11434/v1`). Some OpenAI-compatible APIs block browser requests.

Your key and chats are stored only in this browser. There is no server.

## Features

- **Socratic tutoring:** the LLM teaches by asking questions, not lecturing.
- **Skill map:** tracks progress per subskill, shown in each chat.
- **Past topics:** saved chats you can reopen; the latest few show, with "Show all".
- **Skill map icon:** opens a topic's map; its percentage shows beneath the icon.
- **Save and resume state:** copy a saved state to resume a topic in a new chat.
- **Delete topics:** trash icon with a confirm popover; decks made from a topic are kept.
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
- **Privacy:** no server; keys and chats stay in this browser's local storage.
- **Feedback:** copy the feedback email from the About panel.
- **Export:** download a spreadsheet of conversations, decks, and info from Settings.
