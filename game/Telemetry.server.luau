-- TELEMETRY: what one player does, for the private Eldoria dashboard. One Script in ServerScriptService, nothing else to change.
--
-- Roblox reports only totals (players, retention, revenue). This adds what it does not know: time per map, deaths, who quits where,
-- level pace, Gold / Gems flow, purchases per player. It only WATCHES (attributes, leaderstats, zones); it never changes the game.
--
-- Two outputs:
--   1. AnalyticsService (Roblox's own analytics, no user ids): economy, onboarding funnel, custom events MapTime / Death / Quit / LevelPace.
--   2. DataStore Telemetry_v1, key User_<id>, one compact record per player, and OrderedDataStore TelemetrySeen_v1 (last seen).
--      Fixed key pattern, so Roblox can erase a player by itself: Creator Hub > Data Stores Manager > RTBF Deletion, template
--      User_{UserId} (scope global) for BOTH stores. Do this before the game goes public.
--
-- HOW THEY GROW (2026-12-31, charts on the page "Người chơi"), in the same record, all of it counted from the play time of the account:
--   a  = {l, r, t}: level, rebirths and play time when this part began to watch. Only who began at level 1 is counted from the start.
--   rt = {{s, l}, ...}: play time and level of every rebirth.   hg[hour] = Gold received in that hour of play.
--   l1[level] = {g, y, s}: Gold, Mythic and Secret gear received at that level in the first life; l2 = the same in all later lives.
--   bo[boss] = {x deaths since the last victory, n victories, l level at the last of both, w = {l, x, s} the first victory: level, deaths
--              before it, play time, r = deaths between later victories, o = 1: beaten before this script watched, so w is unknown}.
--   Gear is reported by InventoryService.AddItem (events "Mythic gear" / "Secret gear"); bosses by BossFight.against and MobIndexSignals.
--
-- NEW CONTENT NEEDS NO CHANGE HERE:
--   * a new map: tag it "MapZone" with MapId / MapName as always. Its name and door level (MapAccess) go into the key Catalog by themselves
--     and the dashboard shows it after the next sync.
--   * a new currency: any number in leaderstats is watched.
--   * anything else worth counting (boss kills, crafts, events ...): one line in the script that knows about it, from the server:
--       local count = game.ServerStorage:FindFirstChild("TelemetryEvent")
--       if count then count:Fire(player, "Boss kill", "Ice Queen") end          -- optional 4th value: an amount, default 1
--     A new name appears on the dashboard page "Sự kiện trong game" by itself. Labels are kinds (a boss, an item), never player names.
--
-- Runs only in the games listed in GAMES, on real servers. In Studio, and in any other game this place is copied to, it does nothing.
-- Each game has its own data stores, so numbers of the Dev Server never mix with those of the public game.
-- Off switch: attribute Enabled = false on this script.
-- Exact Robux: by default a purchase is seen through Roblox's "prompt finished" signal and valued at the list price. For the price that was
-- really paid, set attribute ExactPurchases = true here and fire, once per receipt, in ProcessReceipt just before "return granted":
--   game.ServerStorage.TelemetryPurchase:Fire(receipt.PlayerId, receipt.CurrencySpent, receipt.ProductId, tostring(receipt.PurchaseId))

local GAMES = {[10793965798] = "public game", [10776624061] = "Dev Server", [10793966655] = "Testing Realm"}

local env = ... or {} -- a test passes its own services here; a real Script gets nothing
local function service(name) return env[name] or game:GetService(name) end
local Players, RunService = service("Players"), service("RunService")
local DataStoreService, Analytics = service("DataStoreService"), service("AnalyticsService")
local Marketplace, ServerStorage = service("MarketplaceService"), service("ServerStorage")
local ServerScriptService = service("ServerScriptService")
local clock, now = env.clock or os.clock, env.now or os.time

if not env.test and (not GAMES[game.GameId] or RunService:IsStudio() or script:GetAttribute("Enabled") == false) then return end

local TICK = 5            -- seconds between two looks at a player
local LOG_EVERY = 60      -- Gold / Gems are summed this long before one economy event is sent
local SAVE_EVERY = 300    -- autosave; leaving always saves
local IDLE_AFTER = 120    -- no step and no blow for this long = the time counts as idle
local IDLE_RADIUS = 6     -- studs
local QUIT_AFTER_DEATH = 90 -- leaving this soon after a death is counted as quitting because of it
local KEEP_DAYS, KEEP_SESSIONS, KEEP_BUYS = 1460, 60, 500 -- older days are not lost: they are added up in record.o
local EVENT_NAMES, EVENT_LABELS = 40, 60 -- different ones per player and day, so a mistake in another script cannot fill the store
local BUDGET_RESERVE = 20 -- autosaves wait while the game itself needs the data stores
local HALL = "Eldoria"
local KEEP_REBIRTHS, KEEP_HOURS = 200, 2000 -- Gold after the last hour is added to that hour
local RARE = {["Mythic gear"] = "y", ["Secret gear"] = "s"} -- events that also count towards the level (see l1)

local function module(name)
	if env.modules then return env.modules[name] end
	local found = ServerScriptService:WaitForChild(name, 30)
	if not found then warn("[Telemetry] " .. name .. " is missing") return nil end
	local ok, result = pcall(require, found)
	if not ok then warn("[Telemetry] " .. name .. ": " .. tostring(result)) return nil end
	return result
end
local MapZones, DeathCause, MapAccess = module("MapZones"), module("DeathCause"), module("MapAccess")
local DropTables, BossFight, IndexSignals, Profile = module("DropTables"), module("BossFight"), module("MobIndexSignals"), module("PlayerData")

local store = DataStoreService:GetDataStore("Telemetry_v1")
local seen = DataStoreService:GetOrderedDataStore("TelemetrySeen_v1")

-- ---------------------------------------------------------------- the record

-- Adds the numbers of `from` to `to`, table by table. Everything in a delta is a sum, so two servers can never overwrite each other.
local function add(to, from)
	for key, value in from do
		if type(value) == "table" then
			if type(to[key]) ~= "table" then to[key] = {} end
			add(to[key], value)
		else
			to[key] = (tonumber(to[key]) or 0) + value
		end
	end
	return to
end

local function newDelta()
	return {days = {}, buys = {}, levels = {}, maps = {}, rebirths = {}, bosses = {}, hours = {}, l1 = {}, l2 = {}}
end

local function keepLast(list, most)
	while #list > most do table.remove(list, 1) end
	return list
end

-- old record (or nil) + what happened since the last save -> new record. Pure: UpdateAsync may call it several times.
local function merge(old, delta, state, at)
	local record = if type(old) == "table" then old else {v = 1, f = state.joined}
	record.f = math.min(record.f or state.joined, state.joined)
	record.l = math.max(record.l or 0, at)
	record.d = add(record.d or {}, delta.days)
	for key, value in state.now do record[key] = value end -- level, rebirths, Gold ...: the newest value
	record.b = record.b or {}
	for _, buy in delta.buys do
		local known = false
		for _, row in record.b do if buy.i and row.i == buy.i then known = true break end end
		if not known then table.insert(record.b, buy) end
	end
	keepLast(record.b, KEEP_BUYS)
	-- first times count from the whole play time of the account, so they need the total of before this session
	local before = record.o and record.o.t or 0
	for _, day in record.d do before += day.t or 0 end
	before -= delta.seconds or 0
	record.up, record.mp = record.up or {}, record.mp or {}
	for level, seconds in delta.levels do if not record.up[level] then record.up[level] = math.floor(before + seconds) end end
	for map, seconds in delta.maps do if not record.mp[map] then record.mp[map] = math.floor(before + seconds) end end
	before = math.max(0, before)
	if state.start and not record.a then record.a = {l = state.start.l, r = state.start.r, t = math.floor(before)} end
	for _, row in delta.rebirths do
		record.rt = record.rt or {}
		table.insert(record.rt, {s = math.floor(before + row.at), l = row.l})
		keepLast(record.rt, KEEP_REBIRTHS)
	end
	for minute, gold in delta.hours do
		record.hg = record.hg or {}
		local hour = tostring(math.min(KEEP_HOURS, math.floor((before + minute * 60) / 3600)))
		record.hg[hour] = (record.hg[hour] or 0) + gold
	end
	for _, life in {"l1", "l2"} do
		if next(delta[life]) then record[life] = add(record[life] or {}, delta[life]) end
	end
	for _, event in delta.bosses do -- in the order they happened
		record.bo = record.bo or {}
		local boss = record.bo[event.b]
		if not boss then
			boss = {x = 0, n = 0}
			record.bo[event.b] = boss
		end
		if event.old and not boss.w then boss.o = 1 end
		boss.l = event.l
		if event.win then
			if boss.w or boss.o then boss.r = (boss.r or 0) + boss.x
			else boss.w = {l = event.l, x = boss.x, s = math.floor(before + event.at)} end
			boss.n += 1
			boss.x = 0
		else
			boss.x += 1
		end
	end
	if delta.session then
		record.s = record.s or {}
		table.insert(record.s, delta.session)
		keepLast(record.s, KEEP_SESSIONS)
	end
	local oldest = math.floor(at / 86400) - KEEP_DAYS
	for key, day in table.clone(record.d) do
		if (tonumber(key) or 0) < oldest then
			-- for ever, but only as sums: time, activity, sessions, deaths, days, and the time per map
			record.o = record.o or {}
			local sum = {t = day.t or 0, a = day.a or 0, n = day.n or 0, x = day.x or 0, days = 1, m = {}}
			for map, row in day.m or {} do sum.m[map] = row.t or 0 end
			add(record.o, sum)
			record.d[key] = nil
		end
	end
	return record
end

-- ---------------------------------------------------------------- watching

local states = {} -- [player] = state
local closing = false
local leaving = 0 -- players who are gone but not written yet: the server must not close before that

local function value(player, folder, name)
	local holder = player:FindFirstChild(folder)
	local object = holder and holder:FindFirstChild(name)
	return object and object.Value or nil
end

local function today(state)
	local key = tostring(math.floor(now() / 86400))
	local day = state.delta.days[key]
	if not day then
		day = {}
		state.delta.days[key] = day
	end
	return day
end

local function bump(holder, key, amount) holder[key] = (holder[key] or 0) + amount end
local function branch(holder, key)
	if not holder[key] then holder[key] = {} end
	return holder[key]
end

-- what they receive at the level they stand on, first life and later lives apart
local function climb(state)
	local later = (state.player:GetAttribute("RebirthCount") or 0) > 0
	return branch(if later then state.delta.l2 else state.delta.l1, tostring(state.level))
end

local function bossEvent(state, id, win)
	table.insert(state.delta.bosses, {b = id, l = state.level, at = state.delta.seconds or 0, win = win, old = state.beaten[id]})
end

local function band(level)
	level = level or 1
	local from = math.floor((level - 1) / 10) * 10 + 1
	return ("Level - %02d-%02d"):format(from, from + 9)
end

local function fields(first, second, third)
	return {CustomField01 = first, CustomField02 = second, CustomField03 = third}
end
local function log(method, ...)
	local ok, message = pcall(Analytics[method], Analytics, ...)
	if not ok then warn("[Telemetry] " .. method .. ": " .. tostring(message)) end
end

-- What a killer is called. `mob` may be a name or the model.
local function killerName(cause)
	if type(cause) ~= "table" then return "Reset / unknown" end
	if cause.player then return "Another player" end
	local mob = cause.mob
	if typeof(mob) == "Instance" then mob = mob:GetAttribute("DisplayName") or mob.Name end
	if type(mob) == "string" and mob ~= "" then return mob end
	if type(cause.element) == "string" then return cause.element end
	return "Reset / unknown"
end

-- The onboarding funnel. Levels, not maps: a step number must keep its meaning for ever, and new maps come in between.
local STEPS = {
	{"Joined", function() return true end},
	{"Left the hall", function(state) return state.map ~= nil and state.map ~= HALL end},
}
for _, level in {2, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100} do
	table.insert(STEPS, {"Level " .. level, function(state) return state.level >= level end})
end
local function funnel(state)
	if not state.newcomer then return end
	while state.step < #STEPS and STEPS[state.step + 1][2](state) do
		state.step += 1
		log("LogOnboardingFunnelStepEvent", state.player, state.step, STEPS[state.step][1])
	end
end

local function snapshot(state)
	local player = state.player
	local current = state.now
	if not state.ready then return end
	current.lv = value(player, "Stats", "Level") or current.lv
	current.g = value(player, "leaderstats", "Coins") or current.g
	current.gm = value(player, "leaderstats", "Gems") or current.gm
	current.pw = value(player, "leaderstats", "Power") or current.pw
	current.rb = player:GetAttribute("RebirthCount") or current.rb
	if player:GetAttribute("CanUseAdminTest") == true then current.ad = 1 end -- the team: the dashboard can hide it
end

-- One economy event per currency and direction, not one per kill (the limit is 120 + 20 x players a minute for all events).
local function sendMoney(state)
	local player = state.player
	local rebirths = player:GetAttribute("RebirthCount") or 0
	local reborn = rebirths ~= (state.rebirths or rebirths)
	state.rebirths = rebirths
	for name, flow in state.money do
		if flow.gain > 0 then
			log("LogEconomyEvent", player, Enum.AnalyticsEconomyFlowType.Source, name, flow.gain, flow.balance + flow.loss,
				if state.bought then "IAP" else "Gameplay", state.map or "Unknown", fields("Map - " .. (state.map or "Unknown"), band(state.level)))
		end
		if flow.loss > 0 then
			log("LogEconomyEvent", player, Enum.AnalyticsEconomyFlowType.Sink, name, flow.loss, flow.balance,
				if reborn then "Rebirth" else "Gameplay", state.map or "Unknown", fields("Map - " .. (state.map or "Unknown"), band(state.level)))
		end
	end
	table.clear(state.money)
	state.bought = nil
end

local function sendMapTime(state)
	for map, seconds in state.mapTime do
		if seconds >= 1 then log("LogCustomEvent", state.player, "MapTime", seconds / 60, fields("Map - " .. map, band(state.level))) end
	end
	table.clear(state.mapTime)
end

local function look(state, step)
	local player = state.player
	if player:GetAttribute("WaitingScreen") == true then return end -- waiting for a closed game is no play time
	local character = player.Character
	local root = character and character:FindFirstChild("HumanoidRootPart")
	local at = clock()
	if root then
		local zone = MapZones and MapZones.at(root.Position)
		-- a stage high above the maps (boss scenes) belongs to the map it was entered from
		if zone then state.map = zone.id end
		if not state.anchor or (root.Position - state.anchor).Magnitude > IDLE_RADIUS then
			state.anchor, state.movedAt = root.Position, at
		end
	end
	local blow = player:GetAttribute("WeaponActionUntil")
	if blow ~= state.blow then state.blow, state.movedAt = blow, at end
	local active = at - state.movedAt < IDLE_AFTER
	state.level = value(player, "Stats", "Level") or state.level

	local day = today(state)
	bump(day, "t", step)
	bump(branch(day, "h"), tostring(math.floor(now() % 86400 / 3600)), step)
	state.seconds += step
	state.delta.seconds = (state.delta.seconds or 0) + step
	if active then
		bump(day, "a", step)
		state.active += step
	end
	if state.map then
		local map = branch(branch(day, "m"), state.map)
		bump(map, "t", step)
		if active then
			bump(map, "a", step)
			bump(state.mapTime, state.map, step)
		end
		if not state.maps[state.map] then
			state.maps[state.map] = true
			if not state.delta.maps[state.map] then state.delta.maps[state.map] = state.delta.seconds end
		end
	end
	funnel(state)
end

local function levelled(state, level)
	if level > state.top then
		for reached = state.top + 1, level do
			state.delta.levels[tostring(reached)] = state.delta.seconds or 0
		end
		-- minutes for this level, only when it was reached step by step inside this session
		if level == state.top + 1 and state.levelAt then
			log("LogCustomEvent", state.player, "LevelPace", (state.active - state.levelAt) / 60, fields(("Level - %02d"):format(level)))
		end
		state.top, state.levelAt = level, state.active
	elseif level < state.level then
		state.levelAt = nil -- a rebirth: the climb starts again and is another kind of climb
	end
	state.level = level
end

local function died(state, humanoid)
	-- now, not after the wait below: a boss whose last attacker fell forgets the fight within a moment
	local boss = state.ready and BossFight and BossFight.against and BossFight.against(state.player)
	if boss and DropTables then
		local id, _, isBoss = DropTables.classify(boss)
		if isBoss then bossEvent(state, id) end
	end
	local day = today(state)
	local map = state.map or "Unknown"
	bump(day, "x", 1)
	bump(branch(branch(day, "m"), map), "d", 1)
	state.deaths += 1
	state.diedAt = clock()
	task.wait(.2) -- CombatDamage writes the cause right after the blow
	local killer = killerName(DeathCause and DeathCause.peek and DeathCause.peek(humanoid)):sub(1, 40)
	bump(branch(day, "k"), killer, 1)
	if state.player.Parent then log("LogCustomEvent", state.player, "Death", 1, fields("Map - " .. map, "Killer - " .. killer, band(state.level))) end
end

local function watchMoney(state, object, name, gain, loss)
	if not object then return end
	local last = object.Value
	-- Changed brings the value of that moment: with deferred signals object.Value would already be the last one of the frame
	table.insert(state.connections, object.Changed:Connect(function(new)
		local change = new - last
		last = new
		if change == 0 then return end
		local day = today(state)
		local flow = state.money[name]
		if not flow then
			flow = {gain = 0, loss = 0}
			state.money[name] = flow
		end
		flow.balance = last
		local row, inKey, outKey = day, gain, loss
		if not gain then row, inKey, outKey = branch(branch(day, "c"), name), "i", "o" end -- any currency beyond Gold and Gems
		if change > 0 then
			flow.gain += change
			bump(row, inKey, change)
			if name == "Gold" then
				bump(state.delta.hours, math.floor((state.delta.seconds or 0) / 60), change)
				bump(climb(state), "g", change)
			end
		else
			flow.loss -= change
			bump(row, outKey, -change)
		end
	end))
end

-- ---------------------------------------------------------------- saving

local function hasBudget()
	local ok, left = pcall(DataStoreService.GetRequestBudgetForRequestType, DataStoreService, Enum.DataStoreRequestType.UpdateAsync)
	return not ok or left > BUDGET_RESERVE
end

local function save(state, leaving)
	while state.saving do task.wait() end
	if leaving and state.left then return end
	state.left = leaving
	state.saving = true
	snapshot(state)
	local delta, at = state.delta, now()
	state.delta = newDelta()
	local userId = state.player.UserId
	local saved = false
	for try = 1, if leaving then 4 else 1 do
		local ok, message = pcall(store.UpdateAsync, store, "User_" .. userId, function(old)
			return merge(old, delta, state, at), {userId}
		end)
		if ok then saved = true break end
		if leaving then task.wait(try) else warn("[Telemetry] " .. tostring(message)) end
	end
	if saved then
		-- same stamp as record.l: the dashboard reads a record again only when this number has changed
		-- No userIds here: an OrderedDataStore refuses them, and then the dashboard never learns that this player exists.
		local listed, problem = pcall(seen.SetAsync, seen, "User_" .. userId, at)
		if not listed then warn("[Telemetry] last seen: " .. tostring(problem)) end
	else
		-- keep what could not be written and try again with the next save
		local later = state.delta
		add(delta.days, later.days)
		for _, buy in later.buys do table.insert(delta.buys, buy) end
		for level, seconds in later.levels do delta.levels[level] = delta.levels[level] or (delta.seconds or 0) + seconds end
		for map, seconds in later.maps do delta.maps[map] = delta.maps[map] or (delta.seconds or 0) + seconds end
		local shift = delta.seconds or 0
		for _, list in {"rebirths", "bosses"} do
			for _, row in later[list] do
				row.at += shift
				table.insert(delta[list], row)
			end
		end
		for minute, gold in later.hours do bump(delta.hours, minute + math.floor(shift / 60), gold) end
		add(delta.l1, later.l1)
		add(delta.l2, later.l2)
		delta.seconds = shift + (later.seconds or 0)
		state.delta = delta
	end
	state.savedAt = clock()
	state.saving = false
end

local function leave(player)
	local state = states[player]
	if not state then return end
	states[player] = nil
	leaving += 1
	for _, connection in state.connections do connection:Disconnect() end
	local step = clock() - state.lookedAt
	if step > 0 and step < TICK * 2 then look(state, step) end
	local afterDeath = state.diedAt ~= nil and clock() - state.diedAt < QUIT_AFTER_DEATH
	local map = state.map or "Unknown"
	if not closing then -- a server that shuts down is not a decision of the player
		bump(branch(branch(today(state), "m"), map), "q", 1)
		if afterDeath then bump(today(state), "qd", 1) end
		log("LogCustomEvent", player, "Quit", 1, fields("Map - " .. map, band(state.level), if afterDeath then "After a death" else "Other"))
	end
	sendMoney(state)
	sendMapTime(state)
	state.delta.session = {t = state.joined, e = math.floor(state.seconds), a = math.floor(state.active), m = map, l0 = state.from, l1 = state.level,
		d = state.deaths, x = if closing then "server" elseif afterDeath then "death" else nil}
	save(state, true)
	leaving -= 1
end

local function join(player)
	if states[player] then return end
	local at = clock()
	local state = {player = player, joined = now(), lookedAt = at, movedAt = at, savedAt = at, loggedAt = at, seconds = 0, active = 0, deaths = 0,
		level = 1, top = math.huge, step = 0, newcomer = false, ready = false, beaten = {}, money = {}, mapTime = {}, maps = {}, now = {}, connections = {}, delta = newDelta()}
	states[player] = state
	bump(today(state), "n", 1)

	local function character(model)
		local humanoid = model:WaitForChild("Humanoid", 30)
		if humanoid and states[player] == state then
			state.anchor = nil
			humanoid.Died:Once(function() died(state, humanoid) end)
		end
	end
	table.insert(state.connections, player.CharacterAdded:Connect(character))
	if player.Character then task.spawn(character, player.Character) end

	-- the save has to be in place first: the values it restores are no income
	local waited = 0
	while player:GetAttribute("PlayerDataReady") ~= true and waited < 90 do
		local step = task.wait(.5)
		if player:GetAttribute("WaitingScreen") ~= true then waited += step end -- closed game (WaitingGate): they may wait for hours
		if states[player] ~= state then return end
	end
	if player:GetAttribute("PlayerDataReady") ~= true then return end
	task.wait(1)
	if states[player] ~= state then return end
	local level = player:FindFirstChild("Stats") and player.Stats:FindFirstChild("Level")
	local stats = player:FindFirstChild("leaderstats")
	state.ready = true
	state.level = level and level.Value or 1
	state.from, state.top, state.levelAt = state.level, math.max(state.level, player:GetAttribute("RecordLevel") or 1), state.active
	state.rebirths = player:GetAttribute("RebirthCount") or 0
	state.newcomer = state.top <= 1 and state.rebirths == 0
	state.start, state.lives = {l = state.top, r = state.rebirths}, state.rebirths
	local index = Profile and Profile.mobIndex and Profile.mobIndex(player)
	for id in DropTables and DropTables.bosses or {} do if index and index.beaten[id] then state.beaten[id] = true end end
	table.insert(state.connections, player:GetAttributeChangedSignal("RebirthCount"):Connect(function()
		local lives = player:GetAttribute("RebirthCount") or 0
		if lives > state.lives then
			table.insert(state.delta.rebirths, {at = state.delta.seconds or 0, l = player:GetAttribute("LastRebirthLevel") or state.level})
		end
		state.lives = lives
	end))
	if level then table.insert(state.connections, level:GetPropertyChangedSignal("Value"):Connect(function() levelled(state, level.Value) end)) end
	if stats then
		for _, object in stats:GetChildren() do
			if not object:IsA("ValueBase") or type(object.Value) ~= "number" or object.Name == "Power" then continue end
			if object.Name == "Coins" then watchMoney(state, object, "Gold", "gi", "go")
			elseif object.Name == "Gems" then watchMoney(state, object, "Gems", "mi", "mo")
			else watchMoney(state, object, object.Name:sub(1, 30)) end
		end
	end
	funnel(state)
end

-- ---------------------------------------------------------------- purchases

local prices = {}
local function info(id, kind)
	if prices[id] then return prices[id] end
	local ok, result = pcall(Marketplace.GetProductInfoAsync, Marketplace, id, kind)
	if not ok then return nil end
	prices[id] = {robux = result.PriceInRobux or 0, name = result.Name or tostring(id)}
	return prices[id]
end

local function bought(userId, robux, id, name, receipt)
	if type(robux) ~= "number" or robux <= 0 then return end
	local buy = {t = now(), r = robux, k = tostring(id), n = name, i = receipt}
	local player = Players:GetPlayerByUserId(userId)
	local state = player and states[player]
	if state then
		if receipt then -- a receipt can come twice
			for _, row in state.delta.buys do if row.i == receipt then return end end
		end
		table.insert(state.delta.buys, buy)
		state.bought = true
	else -- left while the window was open
		pcall(store.UpdateAsync, store, "User_" .. userId, function(old)
			if type(old) ~= "table" then return nil end
			local delta = newDelta()
			delta.buys = {buy}
			return merge(old, delta, {joined = old.f or now(), now = {}}, old.l or now()), {userId}
		end)
	end
end

if not env.test and script:GetAttribute("ExactPurchases") == true then
	local event = Instance.new("BindableEvent")
	event.Name = "TelemetryPurchase"
	event.Event:Connect(function(userId, robux, id, receipt)
		local product = info(id, Enum.InfoType.Product)
		bought(userId, robux, id, product and product.name, receipt)
	end)
	event.Parent = ServerStorage
else
	Marketplace.PromptProductPurchaseFinished:Connect(function(userId, id, purchased)
		local product = purchased and info(id, Enum.InfoType.Product)
		if product then bought(userId, product.robux, id, product.name) end
	end)
end
Marketplace.PromptGamePassPurchaseFinished:Connect(function(player, id, purchased)
	local pass = purchased and info(id, Enum.InfoType.GamePass)
	if pass then bought(player.UserId, pass.robux, id, pass.name, "pass_" .. id) end
end)

-- ---------------------------------------------------------------- anything else the game wants to have counted

local function count(player, name, label, amount)
	local state = player and states[player]
	if not state or type(name) ~= "string" or name == "" then return end
	name, label = name:sub(1, 40), tostring(label or "-"):sub(1, 40)
	amount = if type(amount) == "number" and amount == amount and math.abs(amount) < 1e12 then amount else 1
	if RARE[name] and state.ready then bump(climb(state), RARE[name], amount) end
	local events = branch(today(state), "e")
	if not events[name] then
		local names = 0
		for _ in events do names += 1 end
		if names >= EVENT_NAMES then return end
		events[name] = {}
	end
	if not events[name][label] then
		local labels = 0
		for _ in events[name] do labels += 1 end
		if labels >= EVENT_LABELS then label = "Other" end
	end
	bump(events[name], label, amount)
	log("LogCustomEvent", player, name, amount, fields(label, "Map - " .. (state.map or "Unknown"), band(state.level)))
end

-- What the game is made of right now, so that the dashboard learns about new maps by itself. Written only when something changed.
local function catalog()
	local maps = {}
	for _, zone in MapZones and MapZones.list and MapZones.list() or {} do
		local gate = MapAccess and MapAccess.requirements and MapAccess.requirements[zone.id]
		maps[zone.id] = {n = zone.name, l = gate and gate.level or 1}
	end
	if next(maps) == nil then return end
	local bosses = {}
	for id, boss in DropTables and DropTables.bosses or {} do bosses[id] = {n = boss.name, m = boss.map} end
	local ok, message = pcall(store.UpdateAsync, store, "Catalog", function(old)
		local known = type(old) == "table" and type(old.maps) == "table" and old.maps or {}
		local changed = false
		for id, map in maps do
			local was = known[id]
			if not was or was.n ~= map.n or was.l ~= map.l or was.gone then
				known[id] = {n = map.n, l = map.l, at = was and was.at or now()}
				changed = true
			end
		end
		for id, was in known do
			if not maps[id] and not was.gone then was.gone = now() changed = true end -- a removed map keeps its name for the old numbers
		end
		local knownBosses = type(old) == "table" and type(old.bosses) == "table" and old.bosses or {}
		for id, boss in bosses do
			local was = knownBosses[id]
			if not was or was.n ~= boss.n or was.m ~= boss.m then knownBosses[id] = boss changed = true end
		end
		if not changed then return nil end
		return {v = 1, maps = known, bosses = knownBosses, at = now()}
	end)
	if not ok then warn("[Telemetry] catalog: " .. tostring(message)) end
end

-- ---------------------------------------------------------------- running

if env.test then
	return {merge = merge, add = add, newDelta = newDelta, join = join, leave = leave, look = look, save = save, bought = bought, states = states,
		levelled = levelled, sendMoney = sendMoney, band = band, killerName = killerName, count = count, catalog = catalog, died = died, bossEvent = bossEvent}
end

local counted = Instance.new("BindableEvent")
counted.Name = "TelemetryEvent"
counted.Event:Connect(count)
counted.Parent = ServerStorage
task.delay(20, catalog) -- the maps are in place by then
if IndexSignals and DropTables then
	IndexSignals.killed.Event:Connect(function(player, id) -- a boss: only with a real share of the damage (BossFight.MIN_SHARE)
		local state = states[player]
		if state and state.ready and DropTables.bosses[id] then bossEvent(state, id, true) end
	end)
end

Players.PlayerAdded:Connect(join)
Players.PlayerRemoving:Connect(leave)
for _, player in Players:GetPlayers() do task.spawn(join, player) end

game:BindToClose(function()
	closing = true
	for player in table.clone(states) do task.spawn(pcall, leave, player) end
	local until_ = os.clock() + 20
	while leaving > 0 and os.clock() < until_ do task.wait() end
end)

while true do
	task.wait(TICK)
	for player, state in table.clone(states) do
		local at = clock()
		local ok, message = pcall(look, state, at - state.lookedAt)
		state.lookedAt = at
		if not ok then warn("[Telemetry] " .. tostring(message)) end
		if at - state.loggedAt >= LOG_EVERY then
			state.loggedAt = at
			sendMoney(state)
		end
		if state.ready and at - state.savedAt >= SAVE_EVERY and not state.saving and hasBudget() then
			sendMapTime(state)
			task.spawn(save, state, false)
		end
	end
end
