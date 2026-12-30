// The games are in games.json. Everything here is the same for all of them.
export const DAY = 864e5;

// Numbers per day are kept for ever: the sync adds new days to what is stored already. Only the first run asks for the whole past
// (Roblox keeps 4 years); later runs ask for the last RECENT_DAYS again, because Roblox still corrects them (30-day retention).
export const ROBLOX_DAYS = 1460;
export const RECENT_DAYS = 62;
export const PART_DAYS = 700; // more than two years at once are not answered per day
export const SPLIT_DAYS = 1460; // the numbers per country, device ... are the big ones: 4 years of them
export const PERF_DAYS = 28; // Roblox itself forgets these after 28 days, the store does not

// The quick ranges of the date filter. For these Roblox itself counts different people (nobody counted twice).
export const WINDOWS = [1, 7, 30, 90];

// Roblox allows 30 questions a minute per key owner (documented, and in the x-ratelimit-limit header).
export const QUERIES_PER_MIN = 27;

// Data store reads share one limit with the running game (300 + 40 x players online a minute, for the whole game).
// Staying well below it keeps the players' own saves safe.
export const STORE_READS_PER_MIN = 100;
export const MAX_PLAYER_READS = 1500; // per run; the rest follows in the next run
export const MAX_PLAYERS = 5000;      // the most recently active ones
export const STORE = 'Telemetry_v1';
export const SEEN = 'TelemetrySeen_v1';
export const CATALOG = 'Catalog'; // written by the script itself: the maps the game has

// Filters of the dashboard. key = the name Roblox uses.
export const DIMENSIONS = ['Platform', 'Country', 'IsNewUser', 'AgeGroupV2', 'Gender', 'OperatingSystem', 'UserSegmentationPayerStatus', 'FirstPlayAcquisitionSource'];

// These can be combined with each other ("phones in Vietnam"). Roblox decides how many it accepts at once, so the longest list that
// works is used. Only the last CUBE_DAYS, asked in parts: the answer has one line per combination.
export const CUBE = [['Platform', 'Country', 'AgeGroupV2', 'Gender', 'IsNewUser'], ['Platform', 'Country', 'AgeGroupV2', 'IsNewUser'], ['Platform', 'Country', 'IsNewUser'], ['Platform', 'Country']];
export const CUBE_DAYS = 90;

// Base numbers that can be added up. Every rate on the dashboard is worked out from these, so it stays right for any range.
export const BASE = ['DailyActiveUsers', 'TotalPlayTimeHours', 'Visits', 'DailyRevenue', 'PayingUsers'];
export const RETENTION = ['ForwardD1Retention', 'ForwardD7Retention', 'ForwardD30Retention'];
export const NO_ACQUISITION = new Set(['DailyRevenue', 'PayingUsers']); // Roblox does not split these by source

export const PLAIN = ['AverageSessionLengthMinutes', 'AveragePlayTimeMinutesPerDAU', 'MonthlyActiveUsers', 'DauMauStickiness',
  'AverageRevenuePerPayingUser', 'AverageRevenuePerUser', 'PayingUsersCVR',
  'UniqueUsersWithImpressions', 'UniqueUsersWithClicks', 'UniqueUsersWithPlaySessions', 'QualifiedUniqueUsersWithPlaySessions',
  'ImpressionCVR', 'ClickCVR', 'QualifiedEndToEndCVR', 'RFYDuration0To60', 'RFYDuration61To180', 'TotalAbuseReports'];

export const PERF = ['ClientCrashRate15m', 'ClientFpsAvg', 'ClientMemoryUsagePercentageAvg', 'ServerFrameRateAvg', 'ServerCrashCount', 'PeakConcurrentPlayers'];

export const BENCH = ['ForwardD1Retention', 'ForwardD7Retention', 'ForwardD30Retention', 'AverageSessionLengthMinutes', 'AveragePlayTimeMinutesPerDAU',
  'DauMauStickiness', 'PayingUsersCVR', 'AverageRevenuePerPayingUser', 'AverageRevenuePerUser', 'ClientCrashRate15m', 'ClientFpsAvg'];

export const CURRENCIES = ['Gold', 'Gems'];
