/**
 * Tournament decklists: publication status, registration deck IDs, deck retrieval and normalization.
 *
 * Play Hub exposes a deck through three public reads:
 *   1. `events/{id}/` reports `settings.decklist_status` ("PUBLISHED" once lists are public).
 *   2. `events/{id}/registrations/` carries a `deck_id` for each player who submitted a list.
 *   3. `deckbuilder/decks/{deck_id}/` returns the full list.
 *
 * Published lists are locked by the organizer, so deck payloads are cached for a long time.
 */

import type {
  Decklist,
  DecklistCard,
  DecklistSection,
  Event,
  EventDecklistEntry,
  PlayhubDeck,
  PlayhubDeckCardEntry,
  RegistrationEntry,
  RegistrationsResponse,
} from "./types.js";
import { API_BASE, fetchEventDetails, headers } from "./api.js";
import { fetchWithRetry } from "./http.js";
import { createTtlCache } from "./ttlCache.js";

export const DECKLIST_STATUS_PUBLISHED = "PUBLISHED";

const DECK_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECK_LOCKED_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DECK_CACHE_TTL_MS = 60 * 60 * 1000;
const DECK_INDEX_CACHE_TTL_MS = 60 * 60 * 1000;
const UNPUBLISHED_RECHECK_MS = 10 * 60 * 1000;
const SEARCH_PAGE_SIZE = 25;
// Play Hub caps roster pages at 250 rows whatever the requested size.
const DECK_INDEX_PAGE_SIZE = 250;
const DECK_INDEX_MAX_PAGES = 40;

const deckCache = createTtlCache<PlayhubDeck>({ maxSize: 500 });
const deckIndexCache = createTtlCache<EventDecklistEntry[]>({ maxSize: 50 });
const unpublishedCache = createTtlCache<true>({ maxSize: 500 });
// Concurrent callers share one request (or one roster walk) instead of repeating it.
const deckRequests = new Map<string, Promise<PlayhubDeck>>();
const deckIndexRequests = new Map<string, Promise<EventDecklistEntry[]>>();

function assertEventId(eventId: number): void {
  if (!Number.isSafeInteger(eventId) || eventId <= 0) {
    throw new Error(`Invalid event ID: ${String(eventId)}`);
  }
}

/** True when the organizer has made this event's decklists public. */
export function areDecklistsPublished(event: Pick<Event, "settings"> | null | undefined): boolean {
  return event?.settings?.decklist_status === DECKLIST_STATUS_PUBLISHED;
}

/** Deck IDs are UUIDs. Validate before placing one in a request path. */
export function isDeckId(value: unknown): value is string {
  return typeof value === "string" && DECK_ID_RE.test(value);
}

/**
 * Stable player ID for a registration: the Play Hub user ID (the `player.id` in standings
 * and matches), or the negative registration ID for a guest. Guests have no account; their
 * registration ID is the `user_event_status.id` that standings and matches report for them.
 */
export function registrationPlayerId(entry: RegistrationEntry): number | null {
  const userId = entry.user?.id;
  if (typeof userId === "number" && userId > 0) return userId;
  return typeof entry.id === "number" && entry.id > 0 ? -entry.id : null;
}

/** Reduce one registrations page to the players who have a deck attached. */
export function decklistEntriesFromRegistrations(entries: RegistrationEntry[]): EventDecklistEntry[] {
  const result: EventDecklistEntry[] = [];
  for (const entry of entries) {
    const playerId = registrationPlayerId(entry);
    if (playerId == null || !isDeckId(entry.deck_id)) continue;
    result.push({
      playerId,
      deckId: entry.deck_id,
      playerName: entry.best_identifier ?? entry.user?.best_identifier ?? "Unknown",
      registrationStatus: entry.registration_status ?? undefined,
    });
  }
  return result;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Attribute values are either plain values or `{ option }` records (alone or in arrays). */
function options(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value == null ? [] : [value];
  const result: string[] = [];
  for (const item of list) {
    const option = typeof item === "string" ? item : (item as { option?: unknown } | null)?.option;
    const label = text(option);
    if (label) result.push(label);
  }
  return result;
}

function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

function normalizeCard(entry: PlayhubDeckCardEntry): DecklistCard | null {
  const card = entry.card;
  const quantity = count(entry.quantity);
  if (!card || quantity == null || quantity <= 0) return null;
  const attrs = (card.attribute_values ?? {}) as Record<string, unknown>;
  const name = text(attrs["Name"]) ?? text(card.name) ?? "Unknown card";
  const version = text(attrs["Version"]);
  return {
    quantity,
    name,
    ...(version ? { version } : {}),
    fullName: version ? `${name} - ${version}` : name,
    inks: options(attrs["Ink"]).map(titleCase),
    cost: count(attrs["Ink Cost"]),
    type: text(card.type) ?? null,
    inkable: typeof attrs["Inkable"] === "boolean" ? (attrs["Inkable"] as boolean) : null,
    classifications: options(attrs["Classifications"]),
    rarity: options(attrs["Rarity"])[0] ?? null,
    imageUrl: text(attrs["Card Image"]) ?? text(card.image_url) ?? null,
  };
}

/**
 * Convert a raw Play Hub deck into a compact decklist. Pure: no network access, so
 * callers with their own HTTP layer or cache can normalize the payload themselves.
 */
export function normalizeDeck(deck: PlayhubDeck): Decklist {
  const sections: DecklistSection[] = [];
  const inks = new Set<string>();
  const ordered = [...(deck.sections ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  for (const section of ordered) {
    const cards: DecklistCard[] = [];
    for (const entry of section.cards ?? []) {
      const card = normalizeCard(entry);
      if (!card) continue;
      cards.push(card);
      for (const ink of card.inks) inks.add(ink);
    }
    if (!cards.length) continue;
    cards.sort((a, b) => (a.cost ?? 99) - (b.cost ?? 99) || a.fullName.localeCompare(b.fullName));
    sections.push({
      name: text(section.name) ?? "Deck",
      type: text(section.section_type) ?? "main",
      count: cards.reduce((sum, card) => sum + card.quantity, 0),
      cards,
    });
  }
  return {
    id: deck.id,
    name: text(deck.name) ?? null,
    format: text(deck.format) ?? null,
    inks: [...inks].sort(),
    count: sections.reduce((sum, section) => sum + section.count, 0),
    sections,
  };
}

/** Plain-text list ("4 Card - Version" per line) accepted by most Lorcana deck builders. */
export function formatDecklistText(decklist: Decklist): string {
  const multiple = decklist.sections.length > 1;
  return decklist.sections
    .map((section) => {
      const lines = section.cards.map((card) => `${card.quantity} ${card.fullName}`);
      return (multiple ? [`${section.name} (${section.count})`, ...lines] : lines).join("\n");
    })
    .join("\n\n");
}

/**
 * Fetch one raw deck by ID. Returns a private copy. Cached for an hour, or for 7 days with
 * `{ locked: true }`: use that only for a deck reached through an event with published
 * decklists, which the organizer has locked.
 */
export async function fetchDeck(deckId: string, options?: { locked?: boolean }): Promise<PlayhubDeck> {
  if (!isDeckId(deckId)) throw new Error(`Invalid deck ID: ${String(deckId)}`);
  const key = deckId.toLowerCase();
  const cached = deckCache.get(key);
  if (cached) return structuredClone(cached);

  let request = deckRequests.get(key);
  if (!request) {
    request = (async () => {
      const url = `${API_BASE}/deckbuilder/decks/${encodeURIComponent(key)}/`;
      const response = await fetchWithRetry(url, { method: "GET", headers });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`Failed to fetch deck: ${response.status} ${response.statusText} - ${body}`);
      }
      const deck = await response.json() as PlayhubDeck | null;
      if (!deck || typeof deck !== "object" || typeof deck.id !== "string") {
        throw new Error("Unexpected deck response shape");
      }
      deckCache.set(key, deck, options?.locked ? DECK_LOCKED_CACHE_TTL_MS : DECK_CACHE_TTL_MS);
      return deck;
    })().finally(() => deckRequests.delete(key));
    deckRequests.set(key, request);
  }
  return structuredClone(await request);
}

/** Fetch one deck by ID and normalize it. See fetchDeck for `locked`. */
export async function fetchDecklist(deckId: string, options?: { locked?: boolean }): Promise<Decklist> {
  return normalizeDeck(await fetchDeck(deckId, options));
}

async function fetchRegistrationsPage(
  eventId: number,
  page: number,
  pageSize: number,
  name?: string
): Promise<RegistrationsResponse> {
  const url = new URL(`${API_BASE}/events/${eventId}/registrations/`);
  url.searchParams.set("page", String(page));
  url.searchParams.set("page_size", String(pageSize));
  if (name) url.searchParams.set("name", name);
  const response = await fetchWithRetry(url.toString(), { method: "GET", headers });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`API request failed: ${response.status} ${response.statusText} - ${body}`);
  }
  return response.json();
}

/**
 * Whether the event's decklists are public right now. Organizers often publish after the
 * event ends, when its details are already cached for days, so an unpublished answer from
 * the cache is confirmed with a fresh read at most once every 10 minutes per event.
 */
async function decklistsPublished(eventId: number): Promise<boolean> {
  assertEventId(eventId);
  if (areDecklistsPublished(await fetchEventDetails(eventId))) return true;
  const key = String(eventId);
  if (unpublishedCache.get(key)) return false;
  const published = areDecklistsPublished(await fetchEventDetails(eventId, { fresh: true }));
  if (!published) unpublishedCache.set(key, true, UNPUBLISHED_RECHECK_MS);
  return published;
}

async function walkEventDecklistEntries(eventId: number): Promise<EventDecklistEntry[]> {
  if (!(await decklistsPublished(eventId))) return [];

  const entries: EventDecklistEntry[] = [];
  let page: number | null = 1;
  for (let i = 0; page != null; i++) {
    if (i >= DECK_INDEX_MAX_PAGES) {
      throw new Error(`Event ${eventId} roster exceeds ${DECK_INDEX_MAX_PAGES} pages; decklist index not built.`);
    }
    const response: RegistrationsResponse = await fetchRegistrationsPage(eventId, page, DECK_INDEX_PAGE_SIZE);
    entries.push(...decklistEntriesFromRegistrations(response.results ?? []));
    const next: number | null | undefined = response.next_page_number;
    // Stop on anything but a strictly later page, so a bad cursor cannot loop.
    page = typeof next === "number" && next > page ? next : null;
  }
  deckIndexCache.set(String(eventId), entries, DECK_INDEX_CACHE_TTL_MS);
  return entries;
}

/**
 * List every player in an event who has a published decklist. Returns an empty list when
 * the organizer has not published decklists. Requests are sequential, one page at a time;
 * concurrent calls for the same event share one walk. Returns a private copy.
 */
export async function fetchEventDecklistEntries(eventId: number): Promise<EventDecklistEntry[]> {
  assertEventId(eventId);
  const key = String(eventId);
  let entries = deckIndexCache.get(key);
  if (!entries) {
    let request = deckIndexRequests.get(key);
    if (!request) {
      request = walkEventDecklistEntries(eventId).finally(() => deckIndexRequests.delete(key));
      deckIndexRequests.set(key, request);
    }
    entries = await request;
  }
  return entries.map((entry) => ({ ...entry }));
}

/**
 * Find players with a published decklist by (partial) name using Play Hub's own roster
 * search: one uncached request instead of walking the whole roster. Reads only the first
 * `pageSize` matches (default 25, at most 250). A blank name returns no results.
 */
export async function searchEventDecklistEntries(
  eventId: number,
  name: string,
  pageSize: number = SEARCH_PAGE_SIZE
): Promise<EventDecklistEntry[]> {
  assertEventId(eventId);
  const query = String(name ?? "").trim();
  if (!query) return [];
  if (!(await decklistsPublished(eventId))) return [];
  const size = Math.max(1, Math.min(Math.trunc(pageSize) || SEARCH_PAGE_SIZE, DECK_INDEX_PAGE_SIZE));
  const response = await fetchRegistrationsPage(eventId, 1, size, query);
  return decklistEntriesFromRegistrations(response.results ?? []);
}

/**
 * Get one player's published decklist for an event. `playerId` comes from
 * fetchEventDecklistEntries (see registrationPlayerId for guests).
 * Returns null when decklists are not published or the player has none.
 */
export async function getPlayerDecklist(
  eventId: number,
  playerId: number
): Promise<{ entry: EventDecklistEntry; decklist: Decklist } | null> {
  const entries = await fetchEventDecklistEntries(eventId);
  const entry = entries.find((candidate) => candidate.playerId === playerId);
  if (!entry) return null;
  return { entry, decklist: await fetchDecklist(entry.deckId, { locked: true }) };
}
