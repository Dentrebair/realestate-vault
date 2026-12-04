# Lead board design

The direction for the admin board in `src/admin/public`. Change the board inside these lines, or change this file first.

## What the board is for

Sales staff open it to see which leads want a call now, read one lead in full, and answer what the assistant passed to them. The leads ready for a site visit come first; everything else supports that.

Dial: ENERGY 1 / RHYTHM 1 / MOTION 1. A calm working tool used all day: uniform panels on purpose, and motion only on hover and press.

## Decisions, each with its reason

- **Look: a modern app look** (white panels, rounded corners, a dense list). The owner chose it on 2026-12-04 over an editorial ledger.
- **Type: Geist only**, weights 400 to 700, served from `fonts/`. The owner chose it. It has tabular figures for counts and budgets, and the ₹ sign, so prices never fall back to another font.
- **Colour: cool greys plus one blue accent.** The blue marks focus, links and follow-ups that are on, nothing else. Red is for errors and overdue requests only.
- **One colour per stage**, six muted hues at one lightness. The owner asked for a colour per stage that avoids contrasting colours. They encode data (stage), so they go beyond the usual cap of 2 to 3 core colours. Each has a plain tone for bars, a light wash, and a deep ink for text on the wash.
- **Stage strip:** seven tiles (all leads, then one per stage in pipeline order), each with a count and a bar showing that stage's share. A tile also filters the list (`?stage=`). The tiles replaced the old column headings, which showed the same names and counts.
- **List:** one panel per stage, ordered by what wants attention first (ready for a site visit, negotiating, interested, initiated, closed, not interested). Every panel, tile and card uses one container style on purpose.
- **Tabs:** a segmented control. The current tab is a chip on a grey track; the only filled dark button is the main action, so the two never look alike.
- **Tags:** sentence case ("Test", not "TEST"). No capitals or letter-spacing on labels.
- **Dark mode:** a "Dark mode" button in the top bar. With nothing saved, the board follows the system setting. Every colour is one `light-dark()` token in `tokens.css` or at the top of `board.css`, so both themes stay in step.

## Rules that hold in both themes

- Text at least 4.5:1 against its background; control edges, focus rings and stage bars at least 3:1. Check a new colour pair before using it.
- Every control at least 44px tall on a phone (its box, or its hit area through `::after`).
- Every list shows "Loading…" until its first answer, says why it is empty when it is, and on a failed first load shows the error with a "Try again" button.
- A visible focus ring on every control. Never `outline: none`.
- Customer text goes in with `textContent`, never as HTML (a test enforces it).

## Bot messages (Telegram)

Buttons are in sentence case ("Book site visit", "Remind me later"). An emoji stays only where it marks a field or a kind of thing: 📍 location, 💰 price, 🏠 home details, 📞 phone, 🗓 date, 📷 photo count, 📅 site visits, ⭐ the shortlist, ❓ an unanswered question, ⚠️ a failure someone must act on, and the property-type buttons. None that only repeat the word next to them.
