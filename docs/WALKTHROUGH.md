# Walkthrough

Screenshots come from the seeded Boston trip with live Open-Meteo weather and three demo users. Regenerate them with `./scripts/screenshots.sh`, which runs `frontend/e2e/screenshots.spec.ts` against a throwaway instance.

## 1. Trips
![Trips](screenshots/01-trips.png)

Create a trip (any city, dates or timezone), import a trip JSON, or duplicate a trip with its dates shifted. Members, invites, votes and comments are never copied.

## 2. Planning board
![Board](screenshots/02-board.png)

- **Left:** the ideas library, with search, tag filters, sorting, votes and hours warnings.
- **Centre:** one column per day. Each day shows holiday and rule chips such as *Local only*, *Prefer indoor* or *Finish-by time not set*. Time slots show their planning weather. Items show placeholder times (≈), locks, and a **Check** or **Blocked** badge when something needs attention.
- **Right:** trip overview, weather, things that need attention, and must-dos not yet scheduled.

To schedule, drag an idea onto a slot. The calendar-plus button opens the keyboard-friendly scheduler instead.

## 3. Scratchpad (shared drafts)
![Scratchpad](screenshots/03-scratchpad.png)

![Scratchpad in action](screenshots/scratchpad.gif)

The **Scratchpad** tab is a free-form calendar for sketching plans without touching the itinerary:
- **Create:** drag across empty time in a day to add a block from an idea or as a quick note, or drop an idea from the library onto a time.
- **Move and resize:** drag a block to move it, including to another day, or drag its top or bottom edge to resize it, on a 15-minute grid.
- **Overlap:** blocks may overlap and sit side by side. The strip at the right edge of each day always stays free for dragging out another block.
- **Context:** the real itinerary shows faintly behind the blocks.
- **Shared:** everyone in the trip sees drafts live, and the usual revision checks prevent lost edits.
- **Details:** select a block to see how it would fit (hours, weather, rules), edit it, duplicate or delete it (with undo), or **Move to itinerary**. That runs the normal checks, so hard-rule conflicts need an override reason. A note becomes a new idea when moved.
- **Keyboard:** focus a block, then ↑/↓ to move, Shift+↑/↓ to resize, ←/→ to change day, Delete to remove.

## 4. Suggestions for a slot
![Suggestions](screenshots/04-slot-suggestions.png)

Click a slot to see ranked suggestions, each with *why* and *why not* reasons and a score breakdown. Sunday morning shows the group's **Cloudy** planning assumption next to the actual forecast; changing either one never changes the other. Blocked options can be added only through **Override…**, which requires a reason.

## 5. Activity details
![Activity](screenshots/05-activity-detail.png)

Opening hours show their verification state (the MFA's Thanksgiving closure is *Needs verification*). Also here: group votes and favourites, comments, a Google Maps link, and **Where it fits**, which ranks every slot for this activity side by side.

## 6. Map
![Map](screenshots/06-map.png)

Shows all activities, or one day's plan as numbered pins with a straight-line path. It uses OpenStreetMap tiles with attribution. Pins are approximate.

## 7. Day view
![Day](screenshots/07-day.png)

A calendar timeline for one day. Slots appear as bands and items at their times; overlapping items sit side by side.

## 8. Rules
![Rules](screenshots/08-rules.png)

Hard rules and soft preferences, scoped to the trip, a day, a slot or an activity, each with its provenance (assumption, verified or manual). You can add, edit, disable or delete them.

## 9. Phone
![Phone](screenshots/09-mobile.png)

A compact, read-first itinerary with today highlighted, plus Ideas, Map, and Rules & history tabs. Tapping an item opens its details full-screen.

## 10. Print
![Print](screenshots/10-print.png)

The trip menu's **Print** opens a clean day-by-day itinerary for paper or PDF, with weather plans and open warnings.

## Collaboration
![Live sync between two browsers](screenshots/live-sync.gif)

- **Live sync:** changes appear in other browsers within about a second. The header shows who's online, and the bell lists recent changes from others.
- **Conflicts:** editing something another person just changed opens a conflict dialog showing the latest saved version, with **Reapply my change** or **Keep theirs**.
- **Reconnecting:** if the connection drops, the header shows *Reconnecting…*. Once back online, the app reloads the latest state.
- **History** lists every change with its author. Moves and edits can be undone if nobody changed the item since.
- **Print** (trip menu) gives a clean day-by-day itinerary for paper or PDF. **Export** downloads the trip as JSON or the activities as CSV.
