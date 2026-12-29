/* machine.js: a small state machine for the app's UI state. No dependencies.

   var m = Machine.create({
     initial: 'idle',
     data: function () { return { ... }; },           // the values kept alongside the state
     states: {
       idle: { on: { SEND: { to: 'sending', run: function (data, payload) { ... } } } },
       ...
     },
     onChange: function (m, event, from) { ... }      // draw the page from m.state and m.data
   });

   m.state            the current state name
   m.data             the values for that state (changed only by a transition's run())
   m.is(name)         true if the current state is name
   m.send(event, p)   runs the transition for event from the current state, if it has one.
                      Returns true if it ran; an event the state does not handle is ignored
                      (logged as a warning, so a bug shows up in the console).
   `to` is a state name, or a function(data) that returns one (for states that depend on data).
   `run(data, payload)` changes data before the state changes.
   onChange runs after every transition that happens.

   Exposes window.Machine. */
(function (global) {
  'use strict';

  function create(spec) {
    var m = {
      state: spec.initial,
      data: spec.data ? spec.data() : {},
      is: function (name) { return m.state === name; },
      send: function (event, payload) {
        var from = m.state;
        var row = spec.states[from] && spec.states[from].on && spec.states[from].on[event];
        if (!row) {
          if (global.console) console.warn('[machine] ignored ' + event + ' in ' + from);
          return false;
        }
        if (row.run) row.run(m.data, payload);
        m.state = typeof row.to === 'function' ? row.to(m.data) : row.to;
        if (spec.onChange) spec.onChange(m, event, from);
        return true;
      }
    };
    return m;
  }

  global.Machine = { create: create };
})(window);
