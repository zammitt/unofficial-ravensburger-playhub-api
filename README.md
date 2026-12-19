# unofficial-ravensburger-playhub-api

Unofficial TypeScript client for the Ravensburger PlayHub API. Provides access to Disney Lorcana events, stores, standings, decklists, cards, and leaderboards.

> **Disclaimer:** This library depends on undocumented Ravensburger PlayHub API endpoints that may change or break without notice. It is not affiliated with or endorsed by Ravensburger.

## Install

```bash
npm install unofficial-ravensburger-playhub-api
```

## Entry points

- `unofficial-ravensburger-playhub-api`: Full API surface (events, stores, standings, decklists, filters, leaderboards, search helpers, formatting)

## Usage

```typescript
import {
  searchEvents,
  searchStores,
  getEventStandings,
} from "unofficial-ravensburger-playhub-api";

// Search for upcoming Lorcana events near a location
const events = await searchEvents({
  latitude: 41.8781,
  longitude: -87.6298,
  radiusKm: 50,
});

// Find stores that run Lorcana events
const stores = await searchStores({
  latitude: 41.8781,
  longitude: -87.6298,
  radiusKm: 25,
});

// Get standings for a specific event
const standings = await getEventStandings("event-id-here");
```

## Upstream availability

Play Hub changes without notice. As of December 2026 it denies anonymous reads of
`gameplay-formats/` (401) and `deckbuilder/cards/{id}/` (404), so `fetchGameplayFormats`,
and `fetchCardById` throw, and `loadFilterOptions` loads categories only; card data is still available
from the card searches and inside decklists. `fetchGames` accepts both the paginated and
the older array response.

## Decklists

Organizers can publish the decklists of a tournament. An event reports this as
`settings.decklist_status === "PUBLISHED"`; each registration then carries the
`deck_id` of the list that player submitted.

```typescript
import {
  areDecklistsPublished,
  fetchEventDetails,
  fetchEventDecklistEntries,
  getPlayerDecklist,
  formatDecklistText,
} from "unofficial-ravensburger-playhub-api";

const event = await fetchEventDetails(1323660);
if (areDecklistsPublished(event)) {
  // Every player with a list: { playerId, deckId, playerName, registrationStatus }
  const entries = await fetchEventDecklistEntries(event.id);

  const result = await getPlayerDecklist(event.id, entries[0].playerId);
  console.log(formatDecklistText(result!.decklist)); // "4 Card - Version" per line
}
```

| Function | Purpose |
| --- | --- |
| `areDecklistsPublished(event)` | Whether the event's lists are public. |
| `fetchEventDecklistEntries(eventId)` | Players with a list. Walks the roster 250 rows per request, sequentially; empty when unpublished. Cached for an hour; concurrent calls share one walk. |
| `searchEventDecklistEntries(eventId, name, pageSize?)` | The same for a name search, in one uncached request. Reads the first `pageSize` matches (default 25, at most 250). |
| `getPlayerDecklist(eventId, playerId)` | One player's normalized list, or `null`. |
| `fetchDeck(deckId, { locked })` / `fetchDecklist(deckId, { locked })` | Raw or normalized deck by ID. Cached for an hour, or 7 days with `locked: true`: only a deck reached through an event with published lists is locked by its organizer. |
| `normalizeDeck(rawDeck)` | Pure conversion to `{ format, inks, count, sections[].cards[] }` for callers with their own HTTP layer or cache. |
| `formatDecklistText(decklist)` | Plain-text export. |

`playerId` is the `player.id` used in standings and matches. Guests have no Play Hub
account: their `playerId` is the negative registration ID (the `user_event_status.id`
that standings and matches report for them).

Results are private copies. Organizers often publish lists after an event ends, so an
unpublished answer is rechecked against Play Hub at most once every 10 minutes per event
(`fetchEventDetails(eventId, { fresh: true })` bypasses the event cache yourself).
A large roster takes several requests; reuse the result instead of polling.

## Build

```bash
npm run build
```

## Tests

```bash
npm run test:unit         # offline, mocked fetch
npm run test:integration  # live Play Hub requests
```
