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
const DECK_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DECK_INDEX_CACHE_TTL_MS = 60 * 60 * 1000;
// Play Hub caps roster pages at 250 rows whatever the requested size.
const DECK_INDEX_PAGE_SIZE = 250;
const DECK_INDEX_MAX_PAGES = 40;

const deckCache = createTtlCache<PlayhubDeck>({ maxSize: 500 });
const deckIndexCache = createTtlCache<EventDecklistEntry[]>({ maxSize: 50 });

/** True when the organizer has made this event's decklists public. */
export function areDecklistsPublished(event: Pick<Event, "settings"> | null | undefined): boolean {
  return event?.settings?.decklist_status === DECKLIST_STATUS_PUBLISHED;
}

/** Deck IDs are UUIDs. Validate before placing one in a request path. */
export function isDeckId(value: unknown): value is string {
  return typeof value === "string" && DECK_ID_RE.test(value);
}

/**
 * Stable player ID for a registration: the Play Hub user ID, or the negative
 * registration ID for a guest (guests have no account and exist only in one event).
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

/** Fetch one raw deck by ID. Cached for 7 days: published tournament lists are locked. */
export async function fetchDeck(deckId: string): Promise<PlayhubDeck> {
  if (!isDeckId(deckId)) throw new Error(`Invalid deck ID: ${String(deckId)}`);
  const key = deckId.toLowerCase();
  const cached = deckCache.get(key);
  if (cached) return cached;

  const url = `${API_BASE}/deckbuilder/decks/${encodeURIComponent(key)}/`;
  const response = await fetchWithRetry(url, { method: "GET", headers });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to fetch deck: ${response.status} ${response.statusText} - ${body}`);
  }
  const deck = await response.json() as PlayhubDeck;
  deckCache.set(key, deck, DECK_CACHE_TTL_MS);
  return deck;
}

/** Fetch one deck by ID and normalize it. */
export async function fetchDecklist(deckId: string): Promise<Decklist> {
  return normalizeDeck(await fetchDeck(deckId));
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
 * List every player in an event who has a published decklist. Returns an empty list when
 * the organizer has not published decklists. Requests are sequential, one page at a time.
 */
export async function fetchEventDecklistEntries(eventId: number): Promise<EventDecklistEntry[]> {
  const key = String(eventId);
  const cached = deckIndexCache.get(key);
  if (cached) return cached;

  const event = await fetchEventDetails(eventId);
  if (!areDecklistsPublished(event)) return [];

  const entries: EventDecklistEntry[] = [];
  let page: number | null = 1;
  for (let i = 0; page != null && i < DECK_INDEX_MAX_PAGES; i++) {
    const response: RegistrationsResponse = await fetchRegistrationsPage(eventId, page, DECK_INDEX_PAGE_SIZE);
    entries.push(...decklistEntriesFromRegistrations(response.results ?? []));
    page = response.next_page_number ?? null;
  }
  deckIndexCache.set(key, entries, DECK_INDEX_CACHE_TTL_MS);
  return entries;
}

/**
 * Find players with a published decklist by (partial) name using Play Hub's own roster
 * search: one request instead of walking the whole roster.
 */
export async function searchEventDecklistEntries(eventId: number, name: string): Promise<EventDecklistEntry[]> {
  const event = await fetchEventDetails(eventId);
  if (!areDecklistsPublished(event)) return [];
  const response = await fetchRegistrationsPage(eventId, 1, 25, name.trim());
  return decklistEntriesFromRegistrations(response.results ?? []);
}

/**
 * Get one player's published decklist for an event. `playerId` is the Play Hub user ID
 * (the `player.id` in standings and matches), or the negative registration ID for a guest.
 * Returns null when decklists are not published or the player has none.
 */
export async function getPlayerDecklist(
  eventId: number,
  playerId: number
): Promise<{ entry: EventDecklistEntry; decklist: Decklist } | null> {
  const entries = await fetchEventDecklistEntries(eventId);
  const entry = entries.find((candidate) => candidate.playerId === playerId);
  if (!entry) return null;
  return { entry, decklist: await fetchDecklist(entry.deckId) };
}
