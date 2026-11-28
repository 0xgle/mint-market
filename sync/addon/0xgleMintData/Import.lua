-- (c) 2026 0xgle. All rights reserved. See LICENSE.txt.
-- Hands Mint what the Mint Collector app read through the Blizzard API while
-- the game was closed: the order book as of the last reading, and one usual
-- price a day for the days Mint did not see itself. Mint's own scans always
-- win when they are newer.
local F = {}
_G.OxgleMintData = F

local PL = GetLocale and GetLocale() == "plPL"
local function say(en, pl)
  local text = "|cff3ddc97Mint|r " .. (PL and pl or en)
  if DEFAULT_CHAT_FRAME then DEFAULT_CHAT_FRAME:AddMessage(text) else print(text) end
end

-- which ruleset this realm plays by, from its name
function F.Rules(realm)
  local r = " " .. (realm or ""):lower():gsub("[^%a]", " ") .. " "
  local rp, pvp = r:find(" rp ", 1, true), r:find(" pvp ", 1, true)
  if r:find(" rppvp ", 1, true) or (rp and pvp) then return "RP PvP" end
  if r:find(" hardcore ", 1, true) or r:find(" hc ", 1, true) then return "Hardcore" end
  if rp then return "RP" end
  if pvp then return "PvP" end
  return "Normal"
end

-- the house this character trades in; second value says how sure
function F.Pick(feed, faction, realm)
  if type(feed) ~= "table" or type(feed.houses) ~= "table" then return nil end
  if feed.force and feed.houses[feed.force] then return feed.houses[feed.force], "forced", feed.force end
  local rules, same, count, sameId = F.Rules(realm), nil, 0, nil
  for id, h in pairs(feed.houses) do
    if h.faction == faction then
      if h.rules == rules then return h, "match", id end
      same, sameId, count = h, id, count + 1
    end
  end
  -- one house for this faction and no ruleset in the realm name: take it
  if count == 1 then return same, "faction", sameId end
  return nil
end

local function pairsOf(text)
  local out = {}
  for a, b in text:gmatch("(%d+):(%d+)") do
    out[#out + 1] = tonumber(a)
    out[#out + 1] = tonumber(b)
  end
  return out
end

-- "low:qty|price:qty,...|day:price,...[|gone a day]" -> low, qty, book, history, gone a day
function F.Parse(s)
  local head, book, hist = s:match("^([^|]*)|([^|]*)|([^|]*)")
  if not head then return nil end
  local low, qty = head:match("^(%d+):(%d+)$")
  local gone = tonumber(s:match("^[^|]*|[^|]*|[^|]*|([%d%.]+)$") or "")
  return tonumber(low), tonumber(qty), pairsOf(book), pairsOf(hist), gone
end

-- returns items with a fresher book, items with new history days
function F.Merge(M, house)
  local prices = M.realm.prices
  local P = M.Prices
  local maxLevels = ((P and P.MAX_LEVELS) or 24) * 2
  local maxDays = ((P and P.MAX_DAYS) or 14) * 2
  local fresh, older = 0, 0
  for id, s in pairs(house.items) do
    local low, qty, book, hist, gone = F.Parse(s)
    if low or (hist and #hist > 0) then
      local e = prices[id]
      if not e then
        e = {}
        prices[id] = e
      end
      -- history: only the days Mint has no price for
      if hist and #hist > 0 then
        local have, days, added = {}, {}, false
        local h = e.h or {}
        for i = 1, #h, 2 do have[h[i]] = h[i + 1] end
        for i = 1, #hist, 2 do
          if have[hist[i]] == nil then
            have[hist[i]] = hist[i + 1]
            added = true
          end
        end
        if added then
          for day in pairs(have) do days[#days + 1] = day end
          table.sort(days)
          local nh = {}
          for i = math.max(1, #days - maxDays / 2 + 1), #days do
            nh[#nh + 1] = days[i]
            nh[#nh + 1] = have[days[i]]
          end
          e.h = nh
          older = older + 1
        end
      end
      -- what really sells: the app's hourly comparisons, always the newest
      if gone then e.v = gone end
      -- the book: only when the app saw the market after the game did
      if low and #book > 0 and house.ts > (e.t or 0) then
        while #book > maxLevels do table.remove(book) end
        e.b, e.m, e.q, e.t, e.s = book, book[1], qty, house.ts, nil
        fresh = fresh + 1
      end
    end
  end
  return fresh, older
end

local function age(seconds)
  if seconds < 5400 then return math.floor(seconds / 60) .. " min" end
  return math.floor(seconds / 3600 + 0.5) .. " h"
end

function F.Run(quiet)
  local M, feed = _G.OxgleMint, _G.OxgleMintFeed
  if not (M and M.realm and M.realm.prices) then return false end
  if type(feed) ~= "table" or (feed.made or 0) == 0 then
    if not quiet then say("Collector: no data yet. Run the app once.", "Collector: jeszcze nie ma danych. Uruchom aplikację raz.") end
    return false
  end
  local faction = UnitFactionGroup and UnitFactionGroup("player") or ""
  local realm = GetRealmName and GetRealmName() or ""
  local house, how, id = F.Pick(feed, faction, realm)
  if not house or type(house.items) ~= "table" then
    if not quiet then
      say("Collector: the app has no auction house for " .. faction .. " on this realm.",
          "Collector: aplikacja nie zbiera domu aukcyjnego dla " .. faction .. " na tym realmie.")
    end
    return false
  end
  F.house, F.how, F.id = house, how, id
  if M.realm.feedAt == house.ts then return true end
  local ok, fresh, older = pcall(F.Merge, M, house)
  if not ok then
    say("Collector: could not read the data (" .. tostring(fresh) .. ").", "Collector: nie udało się wczytać danych (" .. tostring(fresh) .. ").")
    return false
  end
  M.realm.feedAt = house.ts
  if M.Fire then pcall(M.Fire, M, "PRICES_CHANGED") end
  local old = age(math.max(0, time() - house.ts))
  say(("Collector: %d prices from the Blizzard API, %s old; history added for %d items."):format(fresh, old, older),
      ("Collector: %d cen z API Blizzarda sprzed %s; historia dopisana dla %d przedmiotów."):format(fresh, old, older))
  return true
end

local f = CreateFrame("Frame")
f:RegisterEvent("PLAYER_LOGIN")
f:SetScript("OnEvent", function()
  -- after Mint has set up its realm
  if C_Timer and C_Timer.After then C_Timer.After(2, function() F.Run(true) end) else F.Run(true) end
end)

SLASH_OXGLEMINTDATA1 = "/mintdata"
SlashCmdList = SlashCmdList or {}
SlashCmdList["OXGLEMINTDATA"] = function()
  local feed = _G.OxgleMintFeed
  if F.Run(false) and F.house then
    say(("Collector: house %s (%s %s), %d items, read %s ago."):format(tostring(F.id), F.house.faction or "", F.house.rules or "",
        F.house.n or 0, age(math.max(0, time() - F.house.ts))),
        ("Collector: dom %s (%s %s), %d przedmiotów, odczyt sprzed %s."):format(tostring(F.id), F.house.faction or "", F.house.rules or "",
        F.house.n or 0, age(math.max(0, time() - F.house.ts))))
  elseif type(feed) == "table" and feed.houses then
    for id, h in pairs(feed.houses) do say("  " .. id .. ": " .. (h.faction or "?") .. " " .. (h.rules or "?"), "  " .. id .. ": " .. (h.faction or "?") .. " " .. (h.rules or "?")) end
  end
end
