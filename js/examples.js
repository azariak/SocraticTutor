/* examples.js: when there are no chats and no decks, adds an example chat with its flashcard deck
   (the deck is linked to the chat), so the app is never empty. They are ordinary items: delete them
   like any other, and they come back only once everything is gone again. Exposes window.Examples. */
(function (global) {
  'use strict';

  function seed() {
    if (Store.getSessions().length || Store.getDecks().length) return;

    var now = new Date();
    var t = now.toISOString();

    // A real run of the tutor on binomial coefficients, with the student's answers as they were typed.
    var TRANSCRIPT = [
      ['user', 'teach me how the binomial coefficient works'],
      ['assistant', `I'll treat this as a proper tutoring session. Here are the subskills we'll work through:

1. Factorials and basic counting
2. What C(n, k) means (counting subsets)
3. The formula n! / (k!(n-k)!) and why it works
4. Symmetry: C(n, k) = C(n, n-k)
5. Pascal's rule and Pascal's triangle
6. The binomial theorem (expanding (x+y)ⁿ)
7. Identities and combinatorial proofs (e.g. why the row sums are 2ⁿ)
8. Applications (probability, counting problems)

I'll start with 3-5 questions, one at a time, to see what you already know. I won't teach anything until that's done, so if you're unsure, just say what you think or say "no idea."

**Question 1:** In your own words, what does the notation C(n, k), also written "n choose k", mean? If you can, give a small concrete example.`],
      ['user', 'not sure'],
      ['assistant', `That's fine, it tells me where to start.

**Question 2:** Suppose you have 3 friends (Ann, Ben, Cy) and you want to pick 2 of them to join you at dinner. How many different pairs could you pick, and how would you figure it out?`],
      ['user', 'uhh i uess 3'],
      ['assistant', `3 is the right count. But "I guess" tells me I don't yet know whether you counted or just guessed, so I'll check.

**Question 3:** List the 3 pairs you had in mind. Then tell me how many pairs you'd get if you picked 2 from 4 friends (Ann, Ben, Cy, Dee), and how you got that number.`],
      ['user', '4 + 3+ 2+1?'],
      ['assistant', `That sum comes to 10, and 10 isn't the number of pairs. I can't tell yet what each term in your sum was supposed to stand for, so let's make it concrete.

**Question 4:** Write out every pair you can make from Ann, Ben, Cy, and Dee, one by one (for example, "Ann-Ben" is one). How many distinct pairs do you end up with?`],
      ['user', 'Ab ac ad bc bd cd'],
      ['assistant', `Your list is complete with no repeats, so that's 6 pairs. You also went through it in an orderly way: all the A pairs, then B, then C.

**Question 5:** Now suppose you have 5 friends and want to pick 2. Without writing out every pair, how many would there be, and what method did you use to get that number?`],
      ['user', 'ab, ac, ad, bc, bd, ae, be, cd ce de idk how else'],
      ['assistant', `Your list of 10 is complete with no repeats, so 10 is the right count. Listing is a valid method, but it gets slow quickly, and the diagnostic is done, so here is where you stand.

\`\`\`
Topic: Binomial coefficients            overall: ░░░░░░░░░░  5%
-----------------------------------------------------------------
1 Factorials & counting      [██░░░░░░░░]  1/5  <- current focus
2 Meaning of C(n,k)          [██░░░░░░░░]  1/5
3 Formula n!/(k!(n-k)!)      [░░░░░░░░░░]  0/5
4 Symmetry                   [░░░░░░░░░░]  0/5
5 Pascal's rule/triangle     [░░░░░░░░░░]  0/5
6 Binomial theorem           [░░░░░░░░░░]  0/5
7 Identities & proofs        [░░░░░░░░░░]  0/5
8 Applications               [░░░░░░░░░░]  0/5
-----------------------------------------------------------------
\`\`\`

You can reliably count pairs by listing them systematically, which is the core of what C(n, 2) means. You didn't know the notation or any shortcut, and I haven't tested factorials yet. So I suggest starting with subskills 1 and 2, building a shortcut from the lists you've already made. If you'd rather start somewhere else, tell me.

**Question 6:** Look at your list for 4 friends: ab, ac, ad, bc, bd, cd. How many pairs start with a, how many with b, and how many with c? What do you notice about those numbers?`]
    ];

    var session = {
      id: Store.uid(),
      topic: 'Example: teach me how the binomial coefficient works.',
      createdAt: t,
      updatedAt: t,
      savedState: null,
      messages: TRANSCRIPT.map(function (m) { return { role: m[0], content: m[1], at: t }; })
    };

    var deck = {
      id: Store.uid(),
      name: 'Example: teach me how the binomial coefficient works.',
      createdAt: t,
      updatedAt: t,
      sourceSessionId: session.id, // linked to the chat above, like a deck made from it
      cards: [
        { front: 'What does C(n, k), "n choose k", mean?', back: 'The number of ways to choose k items from n when the order does not matter. For example, C(4, 2) = 6: there are 6 ways to pick 2 of 4 friends.' },
        { front: 'How many pairs can you pick from 3 friends (Ann, Ben, Cy)?', back: '3: Ann-Ben, Ann-Cy and Ben-Cy. So C(3, 2) = 3.' },
        { front: 'How many pairs can you pick from 4 friends (Ann, Ben, Cy, Dee)?', back: '6: Ann-Ben, Ann-Cy, Ann-Dee, Ben-Cy, Ben-Dee and Cy-Dee. So C(4, 2) = 6.' },
        { front: 'How many pairs can you pick from 5 friends?', back: '10. So C(5, 2) = 10.' },
        { front: 'How do you list every pair without repeats or gaps?', back: 'Take the first person and pair them with each person after them. Then do the same for the next person, and so on. Going in this order also makes the list easy to count.' },
        { front: 'For 5 friends (a to e), how many pairs start with a, b, c and d?', back: 'a: 4 (ab, ac, ad, ae). b: 3 (bc, bd, be). c: 2 (cd, ce). d: 1 (de). Total: 4 + 3 + 2 + 1 = 10.' },
        { front: 'What formula gives the number of pairs from n items, using the 4 + 3 + 2 + 1 pattern?', back: '(n - 1) + (n - 2) + ... + 1 = n(n - 1) / 2. For n = 5: 5 x 4 / 2 = 10. So C(n, 2) = n(n - 1) / 2.' },
        { front: 'In C(n, k), does the order of the chosen items matter?', back: 'No. Ann-Ben and Ben-Ann are the same pair, so each pair appears once in the list.' },
        { front: 'What is the difference between listing pairs and counting them?', back: 'Listing names every pair, which is clear but slow for large n. Counting gives the total directly, for example with the formula n(n - 1) / 2.' }
      ].map(function (c) {
        return { id: Store.uid(), front: c.front, back: c.back, createdAt: t, fsrs: Flashcards.newCard(now) };
      })
    };

    Store.putSession(session);
    Store.putDeck(deck);
  }

  global.Examples = { seed: seed };
})(window);
