# Analytics tracking plan

Socratic Tutor sends product events to Google Tag Manager (container `GTM-K3K9NRFF`, loaded in
`index.html`). `js/analytics.js` pushes each event to the `dataLayer`; GTM forwards it, normally to GA4.

## Rules

- **Never send what people write or who they are.** No chat text, topics, card text, deck names,
  API keys or URLs. Only counts, choices and outcomes.
- **Names:** `object_action` in snake_case (for example `deck_create`), at most 40 characters. Values
  are short lowercase labels.
- **Shape:** every push is `{ event: '<name>', event_params: { ... } }`. `event_params` is cleared
  before each event, so a value never carries over into the next one.
- **Consent:** Consent Mode defaults are set in `index.html`. Advertising storage is denied everywhere.
  Analytics storage is denied in the EEA, UK and Switzerland until a consent banner grants it, so those
  visits send cookieless pings only.

## Events

| Event | When | Parameters |
|---|---|---|
| `virtual_page_view` | Every page change (the app changes pages without reloading) | `page_type`: home, chat, deck, study |
| `chat_start` | A new chat is started from Home | `source`: new_topic, resume_state · `has_drawing` |
| `message_send` | You send a message in a chat | `message_number` (yours, in this chat) · `has_drawing` · `command`: none, show_progress, save_state, harder, easier, just_tell_me, resume_from |
| `tutor_reply` | The tutor's reply arrives | `message_number` · `latency_ms` (send to full reply) · `llm_mode`: hosted, own_key |
| `skill_progress` | The tutor's skill-map percentage changes | `progress_percent` · `previous_percent` · `first_map` (true when the diagnostic ends) |
| `llm_error` | A model call fails | `feature`: chat, flashcards, deck_ai_edit · `error_type`: http_<code>, timeout, network, empty_reply, not_configured, storage, other |
| `map_refresh` | The skill map panel's refresh button is clicked (sends "show progress") | none |
| `message_delete` | One of your chat messages (and the tutor's reply) is deleted | none |
| `deck_create` | A deck is made | `source`: from_chat, from_scratch · `card_count` · `llm_mode` (from_chat only) |
| `deck_ai_edit` | Modify with AI proposes, is applied, or is discarded | `outcome`: proposed, applied, discarded · `cards_updated` · `cards_added` · `cards_deleted` · `llm_mode` (proposed only) |
| `card_change` | A card is added, edited or deleted by hand | `action`: add, edit, delete · `side`: front, back (edit only) |
| `study_start` | A study session opens | `due_count` |
| `card_review` | A card is rated while studying | `rating`: again, hard, good, easy · `card_state` (before): new, learning, review, relearning · `interval_days` (until next due) |
| `study_complete` | The due cards are all reviewed | `cards_reviewed` |
| `item_pin` | A topic or deck is pinned or unpinned | `item_type`: chat, deck · `pinned` |
| `item_delete` | A topic or deck is deleted | `item_type`: chat, deck |
| `item_restore` | Undo is clicked after deleting a topic, deck or message | none |
| `connection_test` | Test connection in Settings | `result`: success, error · `llm_provider` · `error_type` (error only) |
| `data_export` | The spreadsheet export downloads | none |
| `data_import` | A spreadsheet is imported in Settings | none |
| `tour_open` | The product tour is opened from the "?" button | none |
| `message_vote` | A thumb above the chat box rates the tutor's latest reply | `vote`: up, down, removed (clicking the chosen thumb again) · `message_number` (which tutor reply in the chat) |
| `deck_reminder` | A deck's review reminder is saved or turned off on its deck page | `frequency`: off, daily, weekly, monthly, custom |
| `checklist_item` | A "Get started" checklist item is completed for the first time | `item`: tour, chat, deck, study · `items_done` (how many of the four are done) |

## Setting up GTM and GA4

1. **Variables.** In GTM, add a Data Layer Variable (version 2) for each parameter, named after it,
   with the key `event_params.<parameter>` (for example `event_params.message_number`).
2. **Google tag.** Add a Google tag with your GA4 measurement ID, firing on *Initialization - All Pages*.
   Set `send_page_view` to `false`, because the app sends its own page views.
3. **Page views.** Add a GA4 Event tag named `page_view`, triggered by the custom event
   `virtual_page_view`, with the parameter `page_type`.
4. **Product events.** Add one GA4 Event tag with the event name `{{Event}}`, triggered by a custom event
   that matches this regex (everything above except page views):
   `^(chat_start|message_send|tutor_reply|skill_progress|llm_error|map_refresh|message_delete|deck_create|deck_ai_edit|card_change|study_start|card_review|study_complete|item_pin|item_delete|item_restore|connection_test|data_export|data_import|tour_open|message_vote|deck_reminder|checklist_item)$`
   Add every parameter as an event parameter, using the variables from step 1.
5. **GA4 definitions.** In GA4 Admin, register the text parameters as event-scoped custom dimensions
   and the numbers as custom metrics:
   - **Dimensions:** `page_type`, `source`, `command`, `llm_mode`, `feature`, `error_type`, `outcome`,
     `action`, `side`, `rating`, `card_state`, `item`, `item_type`, `result`, `llm_provider`, `has_drawing`,
     `first_map`, `pinned`, `vote`, `frequency`.
   - **Metrics:** `message_number`, `latency_ms`, `progress_percent`, `previous_percent`, `card_count`,
     `cards_updated`, `cards_added`, `cards_deleted`, `due_count`, `interval_days`, `cards_reviewed`, `items_done`.
6. **Key events.** Mark `chat_start`, `deck_create` and `card_review` as key events.
7. **Check.** Use GTM Preview and GA4 DebugView before publishing the container.

## Questions this answers

- **Activation:** chat_start, then message_send (message 3 or later), then skill_progress with
  first_map, then deck_create, study_start and card_review.
- **Learning:** skill_progress over time; card_review ratings by card_state; study_complete rate.
- **Quality and cost:** tutor_reply latency; llm_error by feature and type; hosted against own_key use.
- **Features:** drawings, tutor commands, Modify with AI outcomes, pins, exports.
