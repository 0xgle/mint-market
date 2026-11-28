Mint Sync 1.0.0 by 0xgle
========================

Fresh auction prices for 0xgle Mint, every hour, without scanning and without
any keys of your own. The prices come from the Mint Market website, which
reads every auction house of WoW Forever through the Blizzard API.

Install
  1. Unzip this folder anywhere you like (Documents is fine). Keep it there.
  2. Run SETUP.bat. It finds your game, asks for your region and your auction
     houses, puts the small 0xgleMintData addon next to Mint and fetches the
     prices. From then on it fetches them every hour while you are logged in.
  3. In the game, /reload reads the newest prices. /mintdata shows their age.

Other files
  SYNC-NOW.bat   fetch the prices now
  REMOVE.bat     stop the hourly fetch (the prices already fetched stay)
  MintSync.log   what happened, newest at the bottom

Nothing is sent anywhere: Mint Sync only downloads one file per auction house
from https://0xgle.github.io/mint-market and writes it into
Interface\AddOns\0xgleMintData\Data.lua.

---------------------------------------------------------------------------

Mint Sync 1.0.0 od 0xgle (PL)

Świeże ceny z aukcji dla 0xgle Mint co godzinę, bez skanowania i bez własnych
kluczy. Ceny pochodzą ze strony Mint Market, która czyta wszystkie domy
aukcyjne WoW Forever przez API Blizzarda.

  1. Rozpakuj ten folder gdziekolwiek (np. w Dokumentach) i tam go zostaw.
  2. Uruchom SETUP.bat. Sam znajdzie grę, zapyta o region i Twoje domy,
     doda mały addon 0xgleMintData obok Minta i pobierze ceny. Od tej pory
     pobiera je co godzinę, gdy jesteś zalogowany w Windows.
  3. W grze /reload wczytuje najnowsze ceny, /mintdata pokazuje ich wiek.

  SYNC-NOW.bat - pobierz teraz, REMOVE.bat - wyłącz pobieranie co godzinę.

(c) 2026 0xgle. All rights reserved.
