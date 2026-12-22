/* examples.js: when there are no chats and no decks, adds one example chat and one example flashcard
   deck, so the app is never empty. They are ordinary items: delete them like any other, and they
   come back only once everything is gone again. Exposes window.Examples. */
(function (global) {
  'use strict';

  function seed() {
    if (Store.getSessions().length || Store.getDecks().length) return;

    var now = new Date();
    var t = now.toISOString();

    // A real run of the tutor (the first diagnostic), with the student's answers as they were typed.
    var TRANSCRIPT = [
      ['user', 'Teach me how plants make food.'],
      ['assistant', `I'll teach this by asking you questions rather than lecturing. Here are the subskills we'll work through:

1. Inputs and outputs of photosynthesis
2. Where it happens (organs, cells, organelles)
3. Light and pigments (what chlorophyll does)
4. The light-dependent reactions
5. The Calvin cycle (building sugar)
6. Limiting factors (what speeds it up or slows it down)
7. What the plant does with the sugar afterward
8. The bigger picture (energy flow and the carbon cycle)

First, a short diagnostic of 3-5 questions, one at a time, to see what you already know. Nothing is graded, and "I don't know" is a useful answer.

**Question 1:** When people say a plant "makes its own food," what do you think the plant takes in, and what does it produce?`],
      ['user', 'Sunlight, water and soil, I guess. And it makes sugar, maybe oxygen too?'],
      ['assistant', `Thanks, that gives me a starting point. I won't confirm or correct anything yet, since the diagnostic comes first.

**Question 2:** Imagine a tiny seed grows into a tree weighing several tons. Where do you think most of that added material comes from?`],
      ['user', 'From the soil, I think. The roots soak up the food and it gets bigger?'],
      ['assistant', `Noted. I'm still not confirming or correcting anything until the diagnostic is done.

**Question 3:** Most leaves are green. Do you think that color has anything to do with how a plant makes its food? If so, what?`],
      ['user', 'Green probably means it has the stuff that catches light? I am not sure what it does with it.'],
      ['assistant', `Okay, noted. You're unsure what happens to the light after the leaf catches it, and that's useful to know.

**Question 4:** Suppose you put a healthy potted plant in a dark closet for two weeks, but you water it regularly. What do you predict happens to the plant, and why?`],
      ['user', 'It would get weak and yellow, I think, because it has no light to make food with.'],
      ['assistant', `That's a clear prediction with a reason attached. I'm still holding off on feedback until the diagnostic is done.

**Question 5 (the last one):** You said the plant might make oxygen. If it does, what do you think the oxygen originally comes from, and what makes you think so? A guess is fine.`],
      ['user', 'Probably from the water? It gets split apart, and the oxygen is left over. I think I saw that somewhere.'],
      ['assistant', `The diagnostic is done. Here is where I'd place you, based only on what you said:

\`\`\`
Topic: How plants make food                 overall: █░░░░░░░░░ 13%
-----------------------------------------------------------------
1 Inputs and outputs              [██░░░░░░░░]  1/5
2 Where it happens                [██░░░░░░░░]  1/5
3 Light and pigments              [██░░░░░░░░]  1/5
4 Light-dependent reactions       [██░░░░░░░░]  1/5
5 The Calvin cycle                [░░░░░░░░░░]  0/5
6 Limiting factors                [██░░░░░░░░]  1/5
7 What the plant does with sugar  [░░░░░░░░░░]  0/5
8 Bigger picture                  [░░░░░░░░░░]  0/5
-----------------------------------------------------------------
\`\`\`

- **Level 1 across the board:** you have real fragments (light is needed, green relates to catching light, water gets split, sugar is a product), but they are partial, and for the water-splitting idea you said you "saw it somewhere" rather than explained it.
- **Two ideas to test:** your answers on what a plant takes in and where a tree's mass comes from don't fully line up with each other. We'll test both before moving on.
- **Nothing is above 1:** levels are earned through repeated checks, including recall without prompting.

I suggest starting with **subskill 1 (inputs and outputs)**, because the rest builds on it. You can override this and pick any other subskill.

Do you want to start with subskill 1, or would you rather begin somewhere else?`],
      ['user', 'Yes, let us start with inputs and outputs.'],
      ['assistant', `Let's begin with your idea that a tree's mass comes from the soil.

Imagine an experiment. You dry some soil and weigh it: 90 kg. You plant a small willow sapling (2 kg) in it, and for five years you give the tree nothing but water. After five years, you remove the tree and weigh it: about 77 kg. Then you dry the soil again and weigh it.

**What do you predict the soil weighs now, and why?**`]
    ];

    var session = {
      id: Store.uid(),
      topic: 'Example: Teach me how plants make food.',
      createdAt: t,
      updatedAt: t,
      savedState: null,
      messages: TRANSCRIPT.map(function (m) { return { role: m[0], content: m[1], at: t }; })
    };

    var deck = {
      id: Store.uid(),
      name: 'Example: Teach me how plants make food.',
      createdAt: t,
      updatedAt: t,
      cards: [
        { front: 'What does a plant take in for photosynthesis?', back: 'Carbon dioxide and water, with light energy.' },
        { front: 'What does photosynthesis produce?', back: 'Glucose (sugar) and oxygen.' },
        { front: 'What is the balanced equation for photosynthesis?', back: '$6CO_2 + 6H_2O \\rightarrow C_6H_{12}O_6 + 6O_2$, with light energy driving it.' },
        { front: 'Where does most of a tree\'s mass come from?', back: 'Carbon dioxide from the air, built into sugars and then wood. Very little comes from the soil.' },
        { front: 'Where in a plant cell does photosynthesis happen?', back: 'In the chloroplasts, mostly in the mesophyll cells of the leaf.' },
        { front: 'Why are most leaves green?', back: 'Chlorophyll absorbs mostly red and blue light and reflects green.' },
        { front: 'Where does the oxygen released by photosynthesis come from?', back: 'From water, which is split in the light-dependent reactions.' },
        { front: 'What do the light-dependent reactions make for the Calvin cycle?', back: 'ATP and NADPH, the energy and electrons used to build sugar.' },
        { front: 'What does the Calvin cycle do?', back: 'It uses ATP and NADPH to fix carbon dioxide into sugar, helped by the enzyme RuBisCO.' },
        { front: 'Name three factors that limit the rate of photosynthesis.', back: 'Light intensity, carbon dioxide concentration and temperature.' },
        { front: 'What does a plant do with the glucose it makes?', back: 'Uses it for energy in respiration, stores it as starch, and builds cellulose for cell walls.' }
      ].map(function (c) {
        return { id: Store.uid(), front: c.front, back: c.back, createdAt: t, fsrs: Flashcards.newCard(now) };
      })
    };

    Store.putSession(session);
    Store.putDeck(deck);
  }

  global.Examples = { seed: seed };
})(window);
