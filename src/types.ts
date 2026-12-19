/**
 * Shared types for the Ravensburger PlayHub API (response models and domain types).
 */

export interface GameplayFormat {
  id: string;
  name: string;
  description?: string;
}

export interface EventCategory {
  id: string;
  name: string;
}

export interface EventQuickFilterConfig {
  numMiles?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  eventConfigurationTemplateId?: string | null;
  displayStatuses?: string[];
  search?: string | null;
  location?: string | null;
  placeId?: string | null;
  [key: string]: unknown;
}

export interface EventQuickFilter {
  id: number;
  name: string;
  description?: string;
  filter_config: EventQuickFilterConfig;
  [key: string]: unknown;
}

export interface Store {
  id: number;
  name: string;
  full_address?: string;
  city?: string | null;
  state?: string | null;
  country?: string;
  latitude?: number;
  longitude?: number;
  website?: string;
  email?: string;
  phone_number?: string;
  street_address?: string;
  zipcode?: string;
  bio?: string | null;
  discord_url?: string;
  facebook_url?: string;
  twitter_handle?: string;
  instagram_handle?: string;
  distance_in_miles?: number;
}

export interface GameStore {
  id: string;
  store: Store;
  store_types?: string[];
  store_types_pretty?: string[];
  distance_in_miles?: number;
}

export interface StoresResponse {
  count: number;
  total: number;
  page_size: number;
  current_page_number: number;
  next_page_number: number | null;
  previous_page_number: number | null;
  results: GameStore[];
}

export interface GeocodeAddress {
  address1?: string;
  address2?: string;
  formattedAddress: string;
  city?: string;
  region?: string;
  postalCode?: string;
  country?: string;
  lat: number;
  lng: number;
}

export interface GeocodeResult {
  address: GeocodeAddress;
  placeId?: string;
  bounds?: {
    northeast?: { lat: number; lng: number };
    southwest?: { lat: number; lng: number };
  };
  types?: string[];
}

export interface PlaceAutocompleteSuggestion {
  kind?: string;
  placePrediction?: {
    placeId?: string;
    place?: string;
    text?: { text?: string };
    structuredFormat?: {
      mainText?: { text?: string };
      secondaryText?: { text?: string };
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface PlaceAutocompleteResponse {
  suggestions: PlaceAutocompleteSuggestion[];
}

/** A single tournament round (from event details). */
export interface TournamentRound {
  id: number;
  round_number: number;
  status?: string;
  standings_status?: string;
  [key: string]: unknown;
}

/** A tournament phase containing rounds (e.g. Swiss, Top Cut). */
export interface TournamentPhase {
  id: number;
  phase_name?: string;
  status?: string;
  rounds: TournamentRound[];
  [key: string]: unknown;
}

export interface Event {
  id: number;
  name: string;
  description?: string;
  start_datetime: string;
  end_datetime?: string | null;
  full_address?: string;
  latitude?: number;
  longitude?: number;
  gameplay_format?: GameplayFormat | null;
  event_configuration_template?: string;
  event_format?: string;
  event_type?: string;
  cost_in_cents?: number;
  currency?: string;
  capacity?: number;
  registered_user_count?: number;
  starting_player_count?: number;
  display_status?: string;
  is_headlining_event?: boolean;
  event_is_online?: boolean;
  distance_in_miles?: number;
  store?: Store;
  url?: string | null;
  settings?: {
    event_lifecycle_status?: string;
    /** "PUBLISHED" once the organizer has made decklists public. See areDecklistsPublished. */
    decklist_status?: string | null;
    [key: string]: unknown;
  };
  /** Tournament phases and rounds (when event has rounds). Use round IDs with get_tournament_round_standings. */
  tournament_phases?: TournamentPhase[];
}

export interface EventsResponse {
  count: number;
  total: number;
  page_size: number;
  current_page_number: number;
  next_page_number: number | null;
  previous_page_number: number | null;
  results: Event[];
}

/** Tournament round standings (paginated). */
export interface StandingEntry {
  rank?: number;
  placement?: number;
  /** API often returns name under player.best_identifier */
  player?: { best_identifier?: string; id?: number; [key: string]: unknown };
  player_name?: string;
  username?: string;
  display_name?: string;
  wins?: number;
  losses?: number;
  /** API returns e.g. "3-0-1" */
  record?: string;
  match_record?: string;
  match_points?: number;
  opponent_match_win_pct?: number;
  opponent_match_win_percentage?: number;
  game_win_pct?: number;
  game_win_percentage?: number;
  /** Display name/username when available; prefer over player.best_identifier */
  user_event_status?: {
    best_identifier?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface StandingsResponse {
  count: number;
  total: number;
  page_size: number;
  current_page_number: number;
  next_page_number: number | null;
  previous_page_number: number | null;
  results: StandingEntry[];
}

/** A player in a match (from round matches API). */
export interface PlayerMatchRelationship {
  id?: number;
  player_order?: number;
  player?: { id?: number; best_identifier?: string; [key: string]: unknown };
  /** Display name/username when available; prefer over player.best_identifier */
  user_event_status?: {
    best_identifier?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** A single match in a tournament round (pairing + result). */
export interface RoundMatchEntry {
  id?: number;
  status?: string;
  table_number?: number;
  winning_player?: number | null;
  games_won_by_winner?: number;
  games_won_by_loser?: number;
  match_is_bye?: boolean;
  match_is_intentional_draw?: boolean;
  match_is_unintentional_draw?: boolean;
  player_match_relationships?: PlayerMatchRelationship[];
  players?: number[];
  [key: string]: unknown;
}

export interface MatchesResponse {
  count: number;
  total: number;
  page_size: number;
  current_page_number: number;
  next_page_number: number | null;
  previous_page_number: number | null;
  results: RoundMatchEntry[];
}

export interface DeckbuilderCard {
  id: string;
  name: string;
  display_name?: string;
  image_url?: string;
  set_name?: string;
  set_code?: string;
  collector_number?: string;
  type_line?: string;
  rarity?: string;
  ink_type?: string | null;
  ink_cost?: number | null;
  strength?: number | null;
  willpower?: number | null;
  lore_value?: number | null;
  rules_text?: string;
  flavor_text?: string;
  [key: string]: unknown;
}

export interface CardQuickSearchResponse {
  count: number;
  results: DeckbuilderCard[];
}

export interface CardSearchWithFiltersResponse {
  cards: DeckbuilderCard[];
  total: number;
  has_more: boolean;
  limit: number;
  offset: number;
}

export interface GameSummary {
  id: number;
  name: string;
  slug: string;
  [key: string]: unknown;
}

/** Event registrations (paginated). */
export interface RegistrationEntry {
  id?: number;
  /** API uses best_identifier for display name (e.g. "Corey J", "Corex"). */
  best_identifier?: string;
  user?: {
    id?: number;
    username?: string;
    display_name?: string;
    first_name?: string;
    last_name?: string;
    best_identifier?: string;
    [key: string]: unknown;
  };
  display_name?: string;
  username?: string;
  status?: string;
  registration_status?: string;
  registered_at?: string;
  registration_completed_datetime?: string;
  is_guest?: boolean;
  /** Deck submitted for this event (UUID), when the player has one. Fetch it with fetchDeck. */
  deck_id?: string | null;
  [key: string]: unknown;
}

export interface RegistrationsResponse {
  count: number;
  total: number;
  page_size: number;
  current_page_number: number;
  next_page_number: number | null;
  previous_page_number: number | null;
  results: RegistrationEntry[];
}

/** A card as embedded in a deck (raw Play Hub shape). Lorcana data lives in attribute_values. */
export interface PlayhubDeckCard {
  id?: string;
  name?: string;
  display_name?: string;
  type?: string | null;
  image_url?: string | null;
  /** e.g. Name, Version, Ink, "Ink Cost", Inkable, Classifications, Rarity, "Card Image". */
  attribute_values?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface PlayhubDeckCardEntry {
  id?: string;
  quantity?: number;
  foil?: boolean;
  sort_order?: number;
  card?: PlayhubDeckCard;
  [key: string]: unknown;
}

export interface PlayhubDeckSection {
  id?: string;
  name?: string;
  section_type?: string;
  sort_order?: number;
  card_count?: number;
  cards?: PlayhubDeckCardEntry[];
  [key: string]: unknown;
}

/** Raw deck from deckbuilder/decks/{id}/. */
export interface PlayhubDeck {
  id: string;
  name?: string;
  format?: string | null;
  card_count?: number;
  user?: { id?: number; best_identifier?: string; [key: string]: unknown } | null;
  sections?: PlayhubDeckSection[];
  [key: string]: unknown;
}

/** One card line in a normalized decklist. */
export interface DecklistCard {
  quantity: number;
  name: string;
  /** Lorcana subtitle, e.g. "Snow Artist". Absent for actions, items and locations without one. */
  version?: string;
  /** "Name - Version", or the name alone. */
  fullName: string;
  /** Capitalized ink names; two entries for dual-ink cards. */
  inks: string[];
  cost: number | null;
  /** Character, Action, Item or Location. */
  type: string | null;
  inkable: boolean | null;
  classifications: string[];
  rarity: string | null;
  imageUrl: string | null;
}

export interface DecklistSection {
  name: string;
  type: string;
  count: number;
  cards: DecklistCard[];
}

/** Normalized deck (see normalizeDeck). */
export interface Decklist {
  id: string;
  name: string | null;
  format: string | null;
  /** Distinct inks across all cards, sorted. */
  inks: string[];
  count: number;
  sections: DecklistSection[];
}

/** A player with a published decklist in one event. */
export interface EventDecklistEntry {
  /** Play Hub user ID, or the negative registration ID for a guest. */
  playerId: number;
  deckId: string;
  playerName: string;
  registrationStatus?: string;
}

/** Aggregated stats for one player across multiple events (leaderboard). */
export interface PlayerStats {
  playerName: string;
  totalWins: number;
  totalLosses: number;
  eventsPlayed: number;
  bestPlacement: number;
  /** Number of events where the player finished 1st. */
  firstPlaceFinishes: number;
  placements: number[];
}

/** Result of get_player_leaderboard aggregation. */
export interface LeaderboardResult {
  players: PlayerStats[];
  eventsAnalyzed: number;
  eventsIncluded: Array<{ id: number; name: string; startDate: string }>;
  dateRange: { start: string; end: string };
  filters?: { city?: string; store?: string; categories?: string[]; formats?: string[]; minRounds?: number };
}
