import assert from "node:assert";
import { afterEach, describe, it } from "node:test";
import {
  areDecklistsPublished,
  decklistEntriesFromRegistrations,
  fetchDeck,
  fetchEventDecklistEntries,
  fetchEventDetails,
  fetchGames,
  formatDecklistText,
  getPlayerDecklist,
  isDeckId,
  normalizeDeck,
  registrationPlayerId,
  searchEventDecklistEntries,
  type PlayhubDeck,
} from "../index.js";

// Synthetic fixtures only: no real players, events or decks.
const DECK_A = "11111111-1111-4111-8111-111111111111";
const DECK_B = "22222222-2222-4222-8222-222222222222";

function rawDeck(id: string): PlayhubDeck {
  return {
    id,
    name: "Fixture deck",
    format: "Core Constructed",
    sections: [
      {
        name: "Main Deck",
        section_type: "main",
        sort_order: 1,
        cards: [
          {
            quantity: 4,
            card: {
              name: "Fixture Song",
              type: "Action",
              attribute_values: {
                Name: "Fixture Song",
                Ink: [{ option: "steel", annotations: {} }],
                "Ink Cost": 3,
                Inkable: true,
                Rarity: { option: "rare", annotations: {} },
                Classifications: [{ option: "Song", annotations: {} }],
                "Card Image": "https://example.test/song.webp",
              },
            },
          },
          {
            quantity: 2,
            card: {
              name: "Fixture Hero",
              type: "Character",
              attribute_values: {
                Name: "Fixture Hero",
                Version: "Test Subject",
                Ink: [{ option: "amber" }, { option: "steel" }],
                "Ink Cost": 1,
                Inkable: false,
              },
            },
          },
          { quantity: 0, card: { name: "Ignored", attribute_values: {} } },
          { quantity: 3 },
        ],
      },
    ],
  };
}

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Route requests by path suffix and record each URL. */
function mockFetch(routes: Record<string, unknown>): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    calls.push(url.pathname + url.search);
    const key = Object.keys(routes).find((route) => (url.pathname + url.search).includes(route));
    if (!key) return new Response("{}", { status: 404, statusText: "Not Found" });
    return Response.json(routes[key]);
  }) as typeof fetch;
  return calls;
}

describe("decklist helpers", () => {
  it("detects publication only for the PUBLISHED status", () => {
    assert.equal(areDecklistsPublished({ settings: { decklist_status: "PUBLISHED" } }), true);
    assert.equal(areDecklistsPublished({ settings: { decklist_status: "SUBMISSIONS_OPEN" } }), false);
    assert.equal(areDecklistsPublished({ settings: {} }), false);
    assert.equal(areDecklistsPublished(null), false);
  });

  it("accepts only UUID deck IDs", () => {
    assert.equal(isDeckId(DECK_A), true);
    assert.equal(isDeckId("../events/1"), false);
    assert.equal(isDeckId(`${DECK_A}/export`), false);
    assert.equal(isDeckId(null), false);
  });

  it("identifies registered users and guests", () => {
    assert.equal(registrationPlayerId({ id: 9, user: { id: 42 } }), 42);
    assert.equal(registrationPlayerId({ id: 9, is_guest: true }), -9);
    assert.equal(registrationPlayerId({}), null);
  });

  it("keeps only registrations with a valid deck", () => {
    const entries = decklistEntriesFromRegistrations([
      { id: 1, user: { id: 42 }, best_identifier: "Player A", deck_id: DECK_A, registration_status: "COMPLETE" },
      { id: 2, user: { id: 43 }, best_identifier: "Player B", deck_id: null },
      { id: 3, best_identifier: "Guest C", deck_id: DECK_B },
      { id: 4, user: { id: 44 }, deck_id: "not-a-deck" },
    ]);
    assert.deepEqual(entries, [
      { playerId: 42, deckId: DECK_A, playerName: "Player A", registrationStatus: "COMPLETE" },
      { playerId: -3, deckId: DECK_B, playerName: "Guest C", registrationStatus: undefined },
    ]);
  });

  it("normalizes cards, totals and inks", () => {
    const decklist = normalizeDeck(rawDeck(DECK_A));
    assert.equal(decklist.count, 6);
    assert.equal(decklist.format, "Core Constructed");
    assert.deepEqual(decklist.inks, ["Amber", "Steel"]);
    assert.equal(decklist.sections.length, 1);
    const [hero, song] = decklist.sections[0].cards;
    assert.equal(hero.fullName, "Fixture Hero - Test Subject");
    assert.deepEqual(hero.inks, ["Amber", "Steel"]);
    assert.equal(hero.cost, 1);
    assert.equal(hero.inkable, false);
    assert.equal(song.fullName, "Fixture Song");
    assert.equal(song.version, undefined);
    assert.deepEqual(song.classifications, ["Song"]);
    assert.equal(song.rarity, "rare");
    assert.equal(song.imageUrl, "https://example.test/song.webp");
  });

  it("tolerates a deck without sections", () => {
    const decklist = normalizeDeck({ id: DECK_A });
    assert.equal(decklist.count, 0);
    assert.deepEqual(decklist.sections, []);
  });

  it("formats a plain-text list", () => {
    assert.equal(formatDecklistText(normalizeDeck(rawDeck(DECK_A))), "2 Fixture Hero - Test Subject\n4 Fixture Song");
  });
});

describe("decklist requests", () => {
  it("rejects a malformed deck ID without a request", async () => {
    const calls = mockFetch({});
    await assert.rejects(() => fetchDeck("../events/1"), /Invalid deck ID/);
    assert.equal(calls.length, 0);
  });

  it("fetches a deck once and reuses it", async () => {
    const id = "33333333-3333-4333-8333-333333333333";
    const calls = mockFetch({ [`/deckbuilder/decks/${id}/`]: rawDeck(id) });
    assert.equal((await fetchDeck(id)).id, id);
    assert.equal((await fetchDeck(id.toUpperCase())).id, id);
    assert.equal(calls.length, 1);
  });

  it("returns private copies and rejects malformed deck responses", async () => {
    const id = "44444444-4444-4444-8444-444444444444";
    const bad = "55555555-5555-4555-8555-555555555555";
    mockFetch({ [`/deckbuilder/decks/${id}/`]: rawDeck(id), [`/deckbuilder/decks/${bad}/`]: null });
    const first = await fetchDeck(id);
    first.sections = [];
    assert.equal((await fetchDeck(id)).sections?.length, 1);
    await assert.rejects(() => fetchDeck(bad), /Unexpected deck response shape/);
  });

  it("shares one request between concurrent callers", async () => {
    const id = "66666666-6666-4666-8666-666666666666";
    const calls = mockFetch({ [`/deckbuilder/decks/${id}/`]: rawDeck(id) });
    const decks = await Promise.all([fetchDeck(id), fetchDeck(id), fetchDeck(id)]);
    assert.ok(decks.every((deck) => deck.id === id));
    assert.equal(calls.length, 1);
  });

  it("rejects malformed event IDs without a request", async () => {
    const calls = mockFetch({});
    for (const eventId of [0, -1, 1.5, Number.NaN, "1/../../x" as unknown as number]) {
      await assert.rejects(() => fetchEventDecklistEntries(eventId), /Invalid event ID/);
      await assert.rejects(() => searchEventDecklistEntries(eventId, "a"), /Invalid event ID/);
      await assert.rejects(() => getPlayerDecklist(eventId, 1), /Invalid event ID/);
    }
    assert.equal(calls.length, 0);
  });

  it("does not read the roster when decklists are unpublished", async () => {
    const calls = mockFetch({
      "/events/900001/": { id: 900001, name: "Hidden", start_datetime: "2026-01-01T00:00:00Z", settings: { decklist_status: "SUBMISSIONS_CLOSED" } },
    });
    assert.deepEqual(await fetchEventDecklistEntries(900001), []);
    assert.equal(await getPlayerDecklist(900001, 42), null);
    assert.deepEqual(await searchEventDecklistEntries(900001, "Player"), []);
    assert.ok(calls.every((call) => !call.includes("registrations")));
    // One cached read plus one confirmation; later calls reuse the unpublished marker.
    assert.equal(calls.length, 2);
  });

  it("notices lists published after a completed event was cached", async () => {
    const event = (status: string) => ({
      id: 900004,
      name: "Late",
      display_status: "past",
      start_datetime: "2026-01-01T00:00:00Z",
      settings: { decklist_status: status },
    });
    mockFetch({ "/events/900004/": event("SUBMISSIONS_CLOSED") });
    assert.equal((await fetchEventDetails(900004)).settings?.decklist_status, "SUBMISSIONS_CLOSED");

    // The 7-day event cache still says unpublished; the index confirms with a fresh read.
    const calls = mockFetch({
      "/events/900004/registrations/": {
        next_page_number: null,
        results: [{ id: 1, user: { id: 42 }, best_identifier: "Player A", deck_id: DECK_A }],
      },
      "/events/900004/": event("PUBLISHED"),
    });
    const entries = await fetchEventDecklistEntries(900004);
    assert.deepEqual(entries.map((entry) => entry.playerId), [42]);
    assert.equal(calls.length, 2);
  });

  it("stops on a cursor that does not advance and coalesces concurrent walks", async () => {
    const calls = mockFetch({
      "/events/900005/registrations/": {
        next_page_number: 1,
        results: [{ id: 1, user: { id: 42 }, best_identifier: "Player A", deck_id: DECK_A }],
      },
      "/events/900005/": { id: 900005, name: "Loop", start_datetime: "2026-01-01T00:00:00Z", settings: { decklist_status: "PUBLISHED" } },
    });
    const [first, second] = await Promise.all([fetchEventDecklistEntries(900005), fetchEventDecklistEntries(900005)]);
    assert.equal(first.length, 1);
    assert.notEqual(first, second);
    first[0].playerName = "changed";
    assert.equal((await fetchEventDecklistEntries(900005))[0].playerName, "Player A");
    assert.equal(calls.filter((call) => call.includes("registrations")).length, 1);
  });

  it("refuses to cache a roster that exceeds the page cap", async () => {
    let page = 0;
    const calls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      calls.push(url.pathname);
      if (!url.pathname.includes("registrations")) {
        return Response.json({ id: 900006, name: "Huge", start_datetime: "2026-01-01T00:00:00Z", settings: { decklist_status: "PUBLISHED" } });
      }
      page += 1;
      return Response.json({ next_page_number: page + 1, results: [] });
    }) as typeof fetch;
    await assert.rejects(() => fetchEventDecklistEntries(900006), /exceeds 40 pages/);
    assert.equal(calls.filter((path) => path.includes("registrations")).length, 40);
  });

  it("walks the roster and returns one player's decklist", async () => {
    const calls = mockFetch({
      "/events/900002/registrations/?page=1&": {
        next_page_number: 2,
        results: [{ id: 1, user: { id: 42 }, best_identifier: "Player A", deck_id: DECK_A }],
      },
      "/events/900002/registrations/?page=2&": {
        next_page_number: null,
        results: [{ id: 2, best_identifier: "Guest B", deck_id: DECK_B }],
      },
      "/events/900002/": { id: 900002, name: "Open", start_datetime: "2026-01-01T00:00:00Z", settings: { decklist_status: "PUBLISHED" } },
      [`/deckbuilder/decks/${DECK_B}/`]: rawDeck(DECK_B),
    });
    const entries = await fetchEventDecklistEntries(900002);
    assert.deepEqual(entries.map((entry) => entry.playerId), [42, -2]);

    const guest = await getPlayerDecklist(900002, -2);
    assert.equal(guest?.entry.playerName, "Guest B");
    assert.equal(guest?.decklist.count, 6);
    assert.equal(await getPlayerDecklist(900002, 777), null);
    // Event, two roster pages and one deck: the roster index is reused.
    assert.equal(calls.length, 4);
  });

  it("searches the roster by name in one request", async () => {
    const calls = mockFetch({
      "/events/900003/registrations/": {
        next_page_number: null,
        results: [
          { id: 1, user: { id: 42 }, best_identifier: "Player A", deck_id: DECK_A },
          { id: 2, user: { id: 43 }, best_identifier: "Player AB", deck_id: null },
        ],
      },
      "/events/900003/": { id: 900003, name: "Open", start_datetime: "2026-01-01T00:00:00Z", settings: { decklist_status: "PUBLISHED" } },
    });
    const entries = await searchEventDecklistEntries(900003, " Player ");
    assert.deepEqual(entries.map((entry) => entry.playerId), [42]);
    assert.ok(calls.some((call) => call.includes("name=Player")));
    assert.ok(calls.some((call) => call.includes("page_size=25")));
    const before = calls.length;
    assert.deepEqual(await searchEventDecklistEntries(900003, "   "), []);
    assert.equal(calls.length, before);
  });
});

describe("games list", () => {
  it("accepts the paginated and the bare-array response", async () => {
    const game = { id: 1, name: "Fixture Game", slug: "fixture" };
    mockFetch({ "/games/": { results: [game], next_page_number: null } });
    assert.deepEqual(await fetchGames(), [game]);
    mockFetch({ "/games/": [game] });
    assert.deepEqual(await fetchGames(), [game]);
    mockFetch({ "/games/": { detail: "unexpected" } });
    await assert.rejects(() => fetchGames(), /Unexpected games response shape/);
  });
});
